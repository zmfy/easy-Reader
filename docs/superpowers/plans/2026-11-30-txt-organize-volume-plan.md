# TXT 目录整理：全书统一定卷 + 只看章节 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 逐批判断章节后增加一次全书 AI 定卷（程序编号、统一样式，失败保底），并让读者按书切换「只看章节」且多设备同步。

**Architecture:** 新增 `outline.ts`（全书提纲）与 `volume-plan.ts`（AI 定卷 + 校验 + 重问一次），`job.ts` 在 judging 与 buildStructure 之间调用；`buildStructure` 接收可选 plan，有 plan 时分组完全由 plan 决定，无 plan 时沿用 `inferGroups` 并统一卷标题样式。读者端新表 `reader_book_prefs` + reader 路由 GET/PUT，前端目录抽屉加切换。

**Tech Stack:** Node.js + Express + TypeScript + better-sqlite3 + jest（后端）；Vue 3 + TypeScript + vitest（前端）。

**Spec:** `docs/superpowers/specs/2026-11-30-txt-organize-volume-plan-design.md`

## Global Constraints

- 分支 `feat/organize-volume-plan`（基于 `feat/prompt-manager`）；后端测试用 `yarn test`（带 `--experimental-vm-modules`），前端 `yarn test` + `yarn typecheck`。
- 整理版正文与原文逐字一致：只改分组 / 标题 / dropLines，不改字节区间计算与 `verifyVerbatim`、position-map。
- 卷标题格式：`第{中文数字}卷` + （卷名非空时）一个半角空格 + 卷名；有部时每部内卷号从一重新数，无部时全书连续。
- 卷名必须是原文连续片段（去空白比较），去掉首尾书名号与标点；AI 不给编号。
- 提纲上限 1500 行；起点前允许的无卷章节数上限 3；校验不合格重问 AI 1 次。
- 定卷提示词登记为锁定项，key `txt_organize_volumes`，名称「TXT 目录整理 · 全书定卷」，audience `all`。
- 颜色只用主题变量；图标用 Tabler；接口走 `frontend/src/api/`；响应格式 `{ success, code, message, data }`。
- 注释、文案用中文，风格跟随所在文件。

## Review Focus

- 提纲里同一前缀的章节段被折叠后，AI 回答的 startId 指向被折叠掉的章节 id → 必须判不合格（不能静默接受），见 Task 2 `rejects startId not in outline`。
- 逐批把章节误标为 volume（如「第一卷 黄皮子坟」后紧跟章节），plan 不采用它时该行回到正文且不丢字 → Task 3 `unused volume line returns to body` 用 `verifyVerbatim` 断言。
- 全书无任何卷的书（逐批也无卷）AI 回空 → 有效 plan，结构与现在一致 → Task 3 `empty plan keeps flat structure`。
- 「只看章节」打开后倒序、当前章高亮仍正确，分组行不出现 → Task 6 `flat rows skip groups and keep reverse order`。
- 非本人 / 不可读的书写 prefs → 404，且不同用户互不影响 → Task 5 `prefs are per user`、`unknown book 404`。

---

### Task 1: 全书提纲（outline.ts）

**Files:**
- Create: `backend/src/services/txt-organize/outline.ts`
- Test: `backend/tests/services/txt-organize/outline.test.ts`

**Interfaces:**
- Consumes: `Candidate`（candidates.ts，`id` 等于数组下标）、`Label`（judge.ts）。
- Produces:
  ```ts
  export const OUTLINE_MAX_LINES = 1500;
  export interface Outline { text: string; ids: Set<number>; lineCount: number }
  /** 超过上限（已尽量折叠）时返回 null */
  export function buildOutline(candidates: Candidate[], labels: Label[]): Outline | null;
  /** 章号之前的前缀（去空白），用于判断同一段；无章号返回 null */
  export function chapterPrefix(text: string): string | null;
  /** 4.2 第 2 类行：原文含「卷」或「部」，或以「《」开头（任何标签） */
  export function isMarkerLine(text: string): boolean;
  ```

纳入规则：逐批标为 part / volume / chapter 的行，以及 `isMarkerLine` 为真的任何候选行。行格式 `#${id}\t${label}\t${text}\tbodyChars=${n}`，label 为 `part|volume|chapter|noise|duplicate`，chapter 带 volumeTitle 时追加 `\tvolumeTitle=${v}`。折叠：连续的 chapter 行（无 volumeTitle、`chapterPrefix` 非 null 且相同）为一段，保留段首、段尾及紧挨非折叠行前后各 1 行，其余折成 `…（省略 K 章）`；`ids` 只含实际列出的 id。超过上限时改为每段只保留段首段尾再试，仍超过返回 null。

- [ ] **Step 1: 写失败测试**（用与 structure.test.ts 相同的 Candidate 构造方式，直接构造数组即可）
  - `includes structural and marker lines`：noise 标签的「第一卷（完）」「《仙木奇缘》」在 text 中；普通 noise「他走了」不在。
  - `chapterPrefix`：`'第一百七十五章 说'`→`''`；`'《鬼吹灯之龙岭迷窟》 第四十八章 香鞋'`→`'《鬼吹灯之龙岭迷窟》'`；`'第一卷 风起 第三章 x'`→`'第一卷风起'`；`'183 古格银眼'`→`''`；`'楔子'`→`null`。
  - `folds same-prefix runs`：20 个「第N章」连续 → 列出第 1、20 章及 `…（省略 18 章）`，`ids` 不含被省略的 id。
  - `prefix change starts new run`：10 章前缀《A》+10 章前缀《B》→ 第 10、11 章都列出。
  - `keeps neighbours of marker`：第 1～20 章中间第 10 章后有 noise「第一卷（完）」→ 第 10、11 章列出。
  - `returns null when too long`：2000 个不同前缀的章节（每章前缀唯一）→ `null`。
- [ ] **Step 2: 运行确认失败** `cd backend && yarn test tests/services/txt-organize/outline.test.ts` → FAIL（模块不存在）
- [ ] **Step 3: 实现 outline.ts**（章号识别复用 structure.ts 已有的 `NUM_CHARS` 口径：`第\s*[数字]+\s*[章节回集]`，或行首 1–4 位阿拉伯 / 全角数字；必要时把 `NUM_CHARS` 从 structure.ts export 出来复用）
- [ ] **Step 4: 运行通过**
- [ ] **Step 5: Commit** `feat(organize): 全书定卷用的目录提纲`

### Task 2: AI 定卷（volume-plan.ts）+ 提示词登记

**Files:**
- Create: `backend/src/services/txt-organize/volume-plan.ts`
- Modify: `backend/src/services/txt-organize/judge.ts`（`export` 出 `chatWithRetry`，不改行为）
- Modify: `backend/src/ai/prompts/registry.ts`（`PromptKey` 加 `'txt_organize_volumes'`，PROMPT_DEFS 在 `txt_organize` 之后加一项，locked、audience `all`、defaultRules=`VOLUME_PLAN_INSTRUCTIONS`、description「整理目录时通览全书，统一划分部和卷。」）
- Test: `backend/tests/services/txt-organize/volume-plan.test.ts`；更新 `backend/tests/ai/prompts/registry.test.ts`、`frontend/src/views/PromptManager.test.ts`（如有按 key 列表断言）

**Interfaces:**
- Consumes: `buildOutline`、`isMarkerLine`（Task 1）；`chatWithRetry(prompt, db)`（judge.ts）；`headingParts` 口径（如需，从 structure.ts export）。
- Produces:
  ```ts
  export interface PlanGroup { type: 'part' | 'volume'; startId: number; name: string }
  export const VOLUME_PLAN_INSTRUCTIONS: string;
  /** 纯函数：解析 + 校验；不合格返回 { error }（中文原因） */
  export function validatePlan(raw: string, candidates: Candidate[], labels: Label[], outline: Outline):
    { groups: PlanGroup[] } | { error: string };
  /** 生成提纲 → 问 AI → 校验 → 不合格带原因重问一次；返回 null 表示走保底，notes 写明原因 */
  export async function planVolumes(candidates: Candidate[], labels: Label[],
    book: { title: string; author?: string | null }, db: Database.Database): Promise<{ plan: PlanGroup[] | null; notes: string[] }>;
  ```

提示词须含规格 4.3 的要点（卷末标记不是新卷开始、作者笔误卷号以前后文为准、正文书名不是卷、卷名原样摘取不含编号 / 书名号 / 「前言」、不编号、无卷返回空数组）和返回格式 `{"groups":[{"type":"volume","startId":3,"name":"精绝古城"}],"notes":[]}`。prompt = 指令 + 书名作者 + 提纲。

validatePlan 规则（规格 4.3）：
1. JSON 可解析，`groups` 为数组，每项 type ∈ part/volume、startId 为整数、name 为字符串（缺省视为空）。
2. startId ∈ `outline.ids`；part、volume 各自严格递增；所指行标签为 part/volume/chapter 或 `isMarkerLine`。
3. 所指行原文含「完」且为 marker 行 → startId 顺延到其后第一个标签为 chapter 的候选（无则不合格）。
4. 逐批有 part/volume 标签或 volumeTitle，而 groups 中无 volume → 不合格。
5. 有 volume 时，第一个 group 起点之前标签为 chapter 的候选 > 3 → 不合格。
6. 卷名：去空白后须是起点行或该卷起点起前 3 个 chapter 行之一原文（去空白）的连续子串，否则清空；保留的卷名去首尾书名号与标点。不合格项不影响整体。

- [ ] **Step 1: 写失败测试**
  - validatePlan：`accepts valid plan`；`rejects unparsable`；`rejects startId not in outline`（指向被折叠的 id）；`rejects non-increasing`；`shifts end marker start to next chapter`（startId 指「第一卷（完）」→ 结果 startId 为下一章 id）；`rejects dropping all volumes when batch had volumes`；`accepts empty when batch had no volumes`；`rejects more than 3 chapters before first volume` 与 `allows 3 chapters before first volume`；`clears name not in source`（name「第三卷」不在任何行 → `''`）；`strips book-title marks`（name「《精绝古城》」→「精绝古城」）。
  - planVolumes（`jest.spyOn(aiManager, 'chat')`，`judgeRetry.delaysMs = []`）：`asks again with reason then succeeds`（第一次返回不合格，第二次合格 → plan 非 null，第二次 prompt 含第一次的原因）；`falls back after second failure`（plan null，notes 含「全书定卷未采用」与原因）；`falls back when outline too long`（note 含「提纲过长」，不调 AI）；`falls back when AI call fails`（chat 抛错 → plan null，不抛出）；成功时 notes 含「全书定卷：AI 定出 N 部 M 卷」。
  - registry 测试：key 列表、锁定列表、读者可见列表加入 `txt_organize_volumes`。
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现 volume-plan.ts、export chatWithRetry、登记 registry**
- [ ] **Step 4: 运行通过**（含 `tests/ai/prompts`、`tests/services/user-prompts.test.ts`、前端 `yarn test PromptManager`）
- [ ] **Step 5: Commit** `feat(organize): AI 全书定卷与校验`

### Task 3: 结构应用定卷结果 + 保底样式统一（structure.ts）

**Files:**
- Modify: `backend/src/services/txt-organize/structure.ts`
- Test: `backend/tests/services/txt-organize/structure.test.ts`

**Interfaces:**
- Consumes: `PlanGroup`（Task 2，`import type`）。
- Produces:
  ```ts
  export function buildStructure(candidates: Candidate[], labels: Label[], fileSize: number, plan?: PlanGroup[] | null): OrgStructure;
  export function chineseNumeral(n: number): string;          // 1→一 10→十 12→十二 20→二十 105→一百零五
  export function formatVolumeTitle(n: number, name: string): string; // (3,'云南虫谷')→'第三卷 云南虫谷'；(2,'')→'第二卷'
  ```

有 plan 时（规格 4.4）：
- 先复制 labels 并重写：plan 起点行按规格分类（chapter 标签 → 章节行；part/volume 标签、或 marker noise 且 `headingParts(text).unit !== 'chapter'` → 独立标题行，标签改为对应 part/volume；marker noise 带章号 → 改标 chapter）；不是 plan 起点的 part/volume 标签 → `noise`/`text`，note「第 X 行不作为分卷标题，已保留为正文：…」。之后 dropLines 照原逻辑由重写后的 labels 计算。
- 用新函数 `planGroups(...)` 代替 `inferGroups` 生成 `GroupEntry[]`：起点为章节行的部 / 卷 → `synthetic: true` 条目在该章前；独立标题行 → 非 synthetic 条目。卷标题 `formatVolumeTitle`（部内计数，遇 part 归零）；部标题：行匹配 `PART_PREFIX_RE` 时取前缀去空白（「第一部」），否则独立部行用 `displayTitle(text, {})`，合成部用 `第${chineseNumeral(k)}部`。章节标题仍用 `displayTitle`，partPrefix / volumePrefix 按该行 `PART_PREFIX_RE` / `VOLUME_PREFIX_RE` 命中时传入（去掉前缀）。
- `placeVolumePrefaces` 照旧在其后执行。

无 plan 时：`inferGroups` 后统一卷条目标题：解析编号（`VOLUME_START_RE`，无则同部上一卷编号 + 1，首卷为 1；遇 part 重置）、卷名（`headingParts(title).name`，合成卷取 title 去书名号与标点），标题改为 `formatVolumeTitle`。

- [ ] **Step 1: 写失败测试**（用现有 `prepare` 帮手）
  - `chineseNumeral` / `formatVolumeTitle` 取值如上。
  - `plan creates numbered synthetic volumes`：无卷行，三段章节，plan 三个 volume（名「」「」「」）→ sections 中卷标题「第一卷」「第二卷」「第三卷」，各章层级在卷下。
  - `unused volume line returns to body`：逐批把「第一卷（完）」标为 volume，plan 不用它 → 该行不在 dropLines，`verifyVerbatim` 通过，notes 含「不作为分卷标题」。
  - `numbering restarts per part`：两部各两卷 → 「第一卷…第二卷」「第一卷…第二卷」，部标题「第一部」「第二部」（第一部来自合并行「第一部第一卷《精绝古城》」）。
  - `chapter-start volume with name`：起点为「《鬼吹灯之云南虫谷》 第一百章 人皮地图」、name「云南虫谷」、为第一部第三个卷 → 标题「第三卷 云南虫谷」，该章显示「第一百章 人皮地图」。
  - `noise marker start without chapter number becomes heading`：起点指 noise「第三卷」→ 该行进 dropLines，成为卷标题行。
  - `empty plan keeps flat structure`：plan `[]`、逐批无卷 → sections 与不传 plan 时一致。
  - `fallback unifies titles`：不传 plan，逐批卷行「第一卷《精绝古城》」+ volumeTitle「云南虫谷」合成卷 → 标题「第一卷 精绝古城」「第二卷 云南虫谷」。
  - 现有 structure 测试全部仍通过（必要时只更新卷标题期望值为统一格式，并在提交说明里列出）。
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 运行通过** `yarn test tests/services/txt-organize/`（含 writer / position-map）
- [ ] **Step 5: Commit** `feat(organize): 按定卷结果分组并统一卷标题`

### Task 4: 接入整理任务（job.ts）

**Files:**
- Modify: `backend/src/services/txt-organize/job.ts`（`OrganizePhase` 加 `'volumes'`；judging 后 `setPhase.run('volumes')` → `planVolumes` → `buildStructure(..., plan)`；notes 合并顺序 judged → plan → structure）
- Modify: `frontend/src/types/index.ts:203`（phase 联合类型加 `'volumes'`）
- Test: `backend/tests/services/txt-organize/job.test.ts`

**Interfaces:**
- Consumes: `planVolumes`（Task 2）、`buildStructure(..., plan)`（Task 3）。

- [ ] **Step 1: 写失败测试**：沿用 job.test.ts 的 AI mock，按 prompt 内容区分（含「全书目录提纲」类标识的为定卷请求）：`runs volume plan and records note`（任务 review，notes 含「全书定卷」）；`volume plan failure falls back without failing job`（定卷请求抛错 → 任务仍 review，notes 含「全书定卷未采用」）。
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 运行通过**（后端全量 `yarn test`；前端 `yarn typecheck`）
- [ ] **Step 5: Commit** `feat(organize): 整理任务加入全书定卷`

### Task 5: 读者「只看章节」后端（表、接口、清理、迁移）

**Files:**
- Modify: `backend/src/db.ts`（`CREATE TABLE IF NOT EXISTS reader_book_prefs (user_id TEXT NOT NULL, book_id TEXT NOT NULL, toc_chapters_only INTEGER NOT NULL DEFAULT 0, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (user_id, book_id))`）
- Modify: `backend/src/routes/reader.ts`（`GET/PUT /:bookId/prefs`，用 `findReadableBook` 判权限；PUT 用 zod `{ tocChaptersOnly: z.boolean() }`，upsert）
- Modify: `backend/src/services/relation-cleanup.ts`（两个表列表都加 `reader_book_prefs`）
- Modify: `backend/src/services/txt-organize/apply.ts`（`migrateReaderData` 加一段：原书记录迁到整理版，整理版已有该用户记录时删原书记录保留整理版；`ApplySummary.migrated` 不加计数）
- Test: `backend/tests/routes/reader-prefs.test.ts`（照 `organize.test.ts` 的临时目录 + mock auth 写法）、`backend/tests/services/txt-organize/apply.test.ts`、relation-cleanup 相关现有测试

**Interfaces:**
- Produces: `GET /api/reader/:bookId/prefs` → `data: { tocChaptersOnly: boolean }`；`PUT` 同 body，返回同结构。

- [ ] **Step 1: 写失败测试**：`default false`；`put then get true`；`prefs are per user`（u1 开、u2 读为 false）；`unknown book 404`；`invalid body 422`；删书 / 删用户后记录消失；apply：原书有记录 → 迁到整理版；双方都有 → 保留整理版值。
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 运行通过**（后端全量）
- [ ] **Step 5: Commit** `feat(reader): 目录只看章节设置（按书保存）`

### Task 6: 读者「只看章节」前端

**Files:**
- Modify: `frontend/src/utils/toc-tree.ts`（新增 `flatTocRows(tree: TocTree, reversed: boolean): TocRow[]`：去掉 `index < 0` 行，其余按阅读顺序、depth 0、`hasChildren: false`）
- Modify: `frontend/src/api/reader.ts`（`getPrefs(bookId)`、`savePrefs(bookId, prefs: { tocChaptersOnly: boolean })`）
- Modify: `frontend/src/types/index.ts`（`ReaderBookPrefs { tocChaptersOnly: boolean }`）
- Modify: `frontend/src/views/Reader.vue`（`tocChaptersOnly` ref；加载书时取 prefs（失败当 false）；`tocRows` 在开启时用 `flatTocRows`，`nested` 样式与缩进只在未开启时生效；`toc-sub` 行在 `tocTree.hasNesting` 时显示按钮，图标 `IconListDetails`/`IconList`，文案开启时「按卷」、关闭时「只看章节」，样式同倒序按钮 `toc-action`；点击先切换再保存，失败回滚并 `ElMessage.error('保存失败')`）
- Test: `frontend/src/utils/toc-tree.test.ts`

- [ ] **Step 1: 写失败测试** `flat rows skip groups and keep reverse order`：含两个分组行的树 → 行全为 `index >= 0`、depth 0；reversed 时顺序倒过来。
- [ ] **Step 2: 运行确认失败** `cd frontend && yarn test toc-tree`
- [ ] **Step 3: 实现**
- [ ] **Step 4: 运行通过** `yarn test && yarn typecheck`
- [ ] **Step 5: Commit** `feat(reader): 目录抽屉只看章节切换`

### Task 7: 真书验收 + 文档（控制器执行）

- [ ] 临时容器（同前几轮 er-e2e 做法，本地 AI 设置）对《鬼吹灯》1-8、《道诡异仙》、《凡人修仙传》各跑一次完全 AI 整理，按规格第 2 节验收（凡人对比 `.superpowers/sdd/2026-11-27-txt-ai-organize/fanren-full-ai-toc-20261128.txt`）；未达标允许调一轮 `VOLUME_PLAN_INSTRUCTIONS`，仍不达标如实记录。
- [ ] 浏览器确认「只看章节」切换、刷新后保持、另一浏览器同步。
- [ ] 更新日志（main 用的 changelog 文件，照 1.9.0 条目写法）、`docs/api.md` 加 prefs 接口；删除临时容器 / 镜像。
- [ ] Commit `docs: 全书定卷与只看章节`
