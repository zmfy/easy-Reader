# 整理版「恢复原书」Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 管理员在整理版详情页一键恢复隐藏的原 TXT：读者数据反向迁回原书，整理版删除。

**Architecture:** `PositionMapper` 加整理版 → 原书方向的换算；新服务 `restore.ts` 判断可否恢复并执行（换算在事务外、数据库改动在一个事务里、文件删除在提交后）；library 路由加 GET/POST；`BookDetail.vue` 加按钮。

**Tech Stack:** Node.js + Express + TypeScript + better-sqlite3 + jest；Vue 3 + Element Plus + vitest。

**Spec:** `docs/superpowers/specs/2026-11-30-organize-restore-original-design.md`

## Global Constraints

- 只有当初选「保留整理版、隐藏原书」的书可恢复：原书记录 `id = organized_from`、`status = 'duplicate'`、`duplicate_of = 整理版 id`，且原文件在书库内存在。
- 原 TXT 文件绝不改动或删除。
- 数据库改动在一个事务里；整理版 EPUB 与封面副本在事务提交后删除。
- 同一用户两边都有记录时以较新的为准（与 `apply.ts` `migrateReaderData` 相同口径）；`reader_book_prefs` 原书已有则保留原书的。
- 整理任务状态新增 `'restored'`；凡是把 `'done'` 当「已结束」处理的地方同样对待 `'restored'`。
- 审计 action：`organize_restore`。接口仅管理员（`authMiddleware` + `adminMiddleware`）。
- 文案中文；前端颜色只用主题变量、图标用 Tabler、接口走 `frontend/src/api/`。

## Review Focus

- 读者进度停在整理版「只有标题的卷页」上 → 迁回原书时落到该卷第一章所在原书章节开头，不报错 → Task 1 `maps title-only volume page to following text`。
- 原文件在整理后被改过（大小或 mtime 与任务记录不符）→ 按章节比例换算，不抛错 → Task 2 `restores with proportional mapping when source changed`。
- 恢复后这本书能再次发起整理（`getActiveOrganizeJob` 不把 `'restored'` 当进行中）→ Task 2 `restored job does not block new organize`。
- 其他重复书原本指向整理版 → 改为指向原书，不变成孤儿 → Task 2 `repoints other duplicates to original`。
- 整理版已被删 / 原书记录不存在 / 原文件不存在 → GET 返回 `available:false` 和原因，POST 返回 409，不改任何数据 → Task 2/3。

---

### Task 1: 位置反向换算（position-map.ts）

**Files:**
- Modify: `backend/src/services/txt-organize/position-map.ts`
- Test: `backend/tests/services/txt-organize/position-map.test.ts`

**Interfaces:**
- Produces（`PositionMapper` 新方法，沿用同一实例与缓存）：
  ```ts
  /** 整理版第 c 章第 p 段 → 原书位置；找不到时取其后最近的原文段，都没有取原书章首；原文件不可用 / forceProportional 时按章节比例 */
  async mapProgressBack(pos: ReadingPos): Promise<ReadingPos>;
  /** 整理版章节序号 → 原书章节序号（书签用） */
  mapChapterBack(chapterIndex: number): number;
  ```

做法：整理版第 c 章用对照表的 `src_start/src_end` 与已有的整理版段落索引（`OrganizedIndex`，byte → block）找到第 p 段的原文字节位置；用 `originalStarts` 找原书章节；在该章原文行里定位段落序号（复用正向用到的原书章节索引）。只有标题的卷页（区间长度 0）取 `src_start` 所在原书章节、段落 0。

- [ ] **Step 1: 写失败测试**（沿用 position-map.test.ts 现有构造整理版的方式）
  - `maps progress back to same paragraph`：正向 `mapProgress(x)` 得到 y，`mapProgressBack(y)` 回到 x 的章节和段落（取 3 个不同位置）。
  - `maps title-only volume page to following text`：整理版的卷标题页（groupOnly 章）→ 原书中该卷第一章所在章节、段落 0。
  - `mapChapterBack`：整理版章节序号 → 正确原书章节；越界夹紧。
  - `falls back to proportional when forceProportional`：结果章节 = 比例换算，段落 0。
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 运行通过**（含现有 position-map 测试）
- [ ] **Step 5: Commit** `feat(organize): 整理版到原书的位置反向换算`

### Task 2: 恢复服务（restore.ts）+ 任务状态 restored

**Files:**
- Create: `backend/src/services/txt-organize/restore.ts`
- Modify: `backend/src/services/txt-organize/job.ts`（`OrganizeJobStatus` 加 `'restored'`；`getActiveOrganizeJob` 对 `'restored'` 同 `'done'` 返回 null；其他按 `'done'` 判断已结束的地方同步）
- Modify: `frontend/src/types/index.ts:207`（联合类型加 `'restored'`）
- Test: `backend/tests/services/txt-organize/restore.test.ts`

**Interfaces:**
- Consumes: `PositionMapper.create(originalPath, organizedBookId, db, { forceProportional })`、`mapProgressBack`、`mapChapterBack`（Task 1）；`deleteBookRelations`（relation-cleanup.ts）；`writeAudit`；`organizedDir()`；整理版文件 / 封面删除复用 `file-deleter.ts` 处理 `organized_ids` 的逻辑（提交后、只删文件，例如 `deleteBookCascade(req, { skipDbOps: true })`，以实际函数行为为准）。
- Produces:
  ```ts
  export interface RestoreStatus { available: boolean; reason?: string; originalId?: string; originalTitle?: string }
  export interface RestoreSummary { originalId: string; migrated: { progress: number; bookmarks: number; shelf: number; history: number; prefs: number }; warnings: string[] }
  export class RestoreError extends Error {}   // 不可恢复 / 状态已变，message 为中文原因
  export function getRestoreStatus(db: Database.Database, organizedId: string): RestoreStatus;
  export async function restoreOriginal(db: Database.Database, organizedId: string, adminUserId: string): Promise<RestoreSummary>;
  ```

不可恢复原因文案：不是整理版「这本书不是整理版」；原书记录不在或不是隐藏状态「原书记录已不存在（审核时选择了删除原书记录或文件）」；原文件不在「原书文件已不存在」。

执行顺序：判断可否（不可 → `RestoreError`）→ 事务外建 mapper 并换算所有进度（原文件大小 / mtime 与 `txt_organize_jobs.src_size/src_mtime` 不符 → `forceProportional`）→ 事务内重新确认状态未变、迁移进度 / 书签（`mapChapterBack`，scroll_top 置 0）/ 书架 / 历史 / prefs、原书 `status='normal', duplicate_of=NULL`、`UPDATE books SET duplicate_of = 原书 WHERE duplicate_of = 整理版`、`deleteBookRelations([整理版])`、删整理版 books 记录与对照表、任务 `status='restored'`、审计 → 提交后删整理版 EPUB 与封面副本（失败记入 warnings，不抛）。

- [ ] **Step 1: 写失败测试**（照 apply.test.ts 的建库 / 生成整理版方式，先走一遍 keep_new_hide_old 采纳再恢复）
  - `status available for hidden original`；`status unavailable when original record deleted`（reason 含「原书记录已不存在」）；`status unavailable when original file missing`；`status unavailable for non-organized book`。
  - `restores original and deletes organized`：原书 status normal、duplicate_of null；整理版记录、对照表不存在；EPUB 文件已删；原 TXT 文件内容未变（读字节比较）；任务 status `restored`；有 `organize_restore` 审计。
  - `migrates progress back to same paragraph`：采纳前原书进度 X → 采纳 → 恢复 → 原书进度章节与段落等于 X。
  - `migrates bookmarks shelf history prefs`：计数正确；两边都有时较新的胜；prefs 原书已有则保留原书。
  - `repoints other duplicates to original`。
  - `restores with proportional mapping when source changed`：恢复前改原文件 mtime → 成功，进度为比例换算结果。
  - `restored job does not block new organize`：恢复后 `getActiveOrganizeJob` 为 null，`requestOrganize` 成功。
  - `throws RestoreError and changes nothing when unavailable`。
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 运行通过**（txt-organize 目录 + 后端全量一次）
- [ ] **Step 5: Commit** `feat(organize): 恢复原书服务`

### Task 3: 接口（library 路由）+ 文档

**Files:**
- Modify: `backend/src/routes/library.ts`（`GET /:id/restore-original`、`POST /:id/restore-original`，`authMiddleware, adminMiddleware`；`RestoreError` → 409 `BUSINESS_CONFLICT`；书不存在 → 404）
- Modify: `docs/api.md`（library 节加两个接口）
- Test: `backend/tests/routes/restore-original.test.ts`（照 `organize.test.ts` 的临时目录 + mock auth）

**Interfaces:**
- Consumes: `getRestoreStatus`、`restoreOriginal`、`RestoreError`（Task 2）。
- Produces: `GET /api/library/:id/restore-original` → `data: RestoreStatus`；`POST` → `data: RestoreSummary`，message「已恢复原书」。

- [ ] **Step 1: 写失败测试**：`GET returns status`；`POST restores`（返回 originalId 与计数）；`POST 409 when unavailable`；`404 unknown book`；`403 for non-admin`（GET、POST 都是）。
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现 + api.md**
- [ ] **Step 4: 运行通过**
- [ ] **Step 5: Commit** `feat(library): 恢复原书接口`

### Task 4: 书籍详情页按钮 + 更新日志

**Files:**
- Modify: `frontend/src/api/library.ts`（`getRestoreStatus(id)`、`restoreOriginal(id)`）
- Modify: `frontend/src/types/index.ts`（`RestoreStatus`、`RestoreSummary`，字段同 Task 2）
- Modify: `frontend/src/views/BookDetail.vue`（管理员操作区，书有 `organized_from` 时加载状态并显示「恢复原书」按钮，图标 `IconRestore`；不可恢复时 disabled，`title` 显示 reason；点击 `ElMessageBox.confirm`：「恢复原书《{originalTitle}》？\n\n整理版将被删除，读者的阅读进度、书签、书架和阅读历史迁回原书，原文件不变。」确认后调用，成功 `ElMessage.success('已恢复原书：迁回进度 N、书签 N…')` 并 `router.replace('/books/' + originalId)`（以实际详情页路由为准）；失败显示后端 message）
- Modify: `CHANGELOG.md`（`[Unreleased]` 新增一条 **书库 · 恢复原书**）
- Test: 若 BookDetail 无组件测试，至少 `yarn typecheck` / `npx vue-tsc --noEmit` 与 vitest 全量通过

**Interfaces:**
- Consumes: Task 3 接口；书详情接口返回的 `organized_from`（若前端 Book 类型没有该字段则补上，后端 `GET /library/:id` 已 `SELECT *`——以实际为准）。

- [ ] **Step 1: 实现**
- [ ] **Step 2: 运行 `npx vitest run` 与 `npx vue-tsc --noEmit`，通过**
- [ ] **Step 3: Commit** `feat(library): 书籍详情页恢复原书按钮`

### Task 5: 实测（控制器）

- [ ] 临时容器：导入鬼吹灯 → 整理 → 审核选「保留整理版、隐藏原书」→ 在整理版上读到某章中间、加书签、开「只看章节」→ 详情页「恢复原书」→ 原书出现在书库、进度回到同一段、书签在、整理版消失、`data/organized` 下 EPUB 已删 → 再次发起整理成功。
