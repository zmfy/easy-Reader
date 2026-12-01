# 用 AI 对本书的了解补分卷（防瞎编）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 定卷时允许 AI 返回凭记忆给出的分卷表 knownVolumes，逐卷用原文章名核对，全部通过才采用；并去掉原文无依据的无名推断卷。

**Architecture:** 全部改动在 `backend/src/services/txt-organize/volume-plan.ts`：新增纯函数 `dropBaselessVolumes`、`validateKnownVolumes`，`planVolumes` 在 groups 校验通过后核对 knownVolumes 并决定采用哪套。`structure.ts` 的 `applyPlanLabels` / `planGroups` 已接受任意候选 id 作起点，无需改。

**Tech Stack:** TypeScript、Jest（`cd backend && npm test -- <path>`）

**Spec:** `docs/superpowers/specs/2026-11-30-volume-plan-known-volumes-design.md`

## Global Constraints
- 一卷对不上，整套 knownVolumes 作废（不部分采用）。
- knownVolumes 校验失败不触发重问；groups 不合格时原有的「重问一次」不变。
- 章名比较：两边去掉空白、标点、符号（`/[\p{P}\p{S}\s]/gu`）后完全相等。
- 备注文案：采用时「全书定卷：采用 AI 对本书的了解定出 N 卷（各卷起始章名均与原文核对一致）」；未采用时「AI 提供的本书分卷未采用：<原因>」；未提供时不写。

## Review Focus
- 番外章号从 1 重新编：knownVolume「第 1 章 少年游」必须定位到番外那一行，而不是正文第 1 章 → Task 2 测试 `locates restarted numbering after previous volume`。
- 同号重复章（原文「第349章」出现两次）：定位取上一卷起点之后第一个同号且章名一致的章 → 由「向后找第一个」保证，Task 2 测试覆盖重置场景即可。
- AI 返回非数组 / 字段类型不对的 knownVolumes：视为未通过并给原因，不抛异常 → Task 2 测试 `rejects malformed entries`。
- 锚点是独立卷标题行（如「第一卷 笼中雀」行在第 1 章之前）：采用后起点沿用标题行 id，目录里不出现重复卷 → Task 2 测试 `keeps anchor heading line as start`。
- 道诡异仙式无名卷（前一章与之间有卷末标记）不能被 Task 1 误删 → Task 1 测试 `keeps unnamed volume after end marker`。

---

### Task 1: 去掉原文无依据的无名卷

**Files:**
- Modify: `backend/src/services/txt-organize/volume-plan.ts`
- Test: `backend/tests/services/txt-organize/volume-plan.test.ts`

**Interfaces:**
- Produces: `export function dropBaselessVolumes(groups: PlanGroup[], candidates: Candidate[], labels: Label[]): PlanGroup[]`；`validatePlan` 返回前对 groups 调用它。

- [ ] **Step 1: 写失败测试**（`describe('dropBaselessVolumes')`）
  - `drops unnamed volume starting mid-run`：行 `['第一卷 甲','volume'],['第1章 a','chapter'],['第2章 b','chapter'],['第3章 c','chapter']`，groups `[{volume,0,'甲'},{volume,2,''}]` → 结果只剩 `{volume,0,'甲'}`。
  - `keeps unnamed volume after end marker`：`['第1章 a','chapter'],['第一卷（完）','noise'],['第2章 b','chapter']`，groups `[{volume,0,''},{volume,2,''}]` → 两条都保留。
  - `keeps unnamed volume on prefix change`：`['甲之一 第1章 a','chapter'],['乙之二 第1章 b','chapter']`，groups `[{volume,0,''},{volume,1,''}]` → 都保留。
  - `keeps unnamed volume on heading line`：起点行标签为 volume（如 `['第三卷','volume']`）→ 保留。
  - validatePlan 层：`twoVolumes` 现有用例结果不变。
- [ ] **Step 2:** `cd backend && npm test -- tests/services/txt-organize/volume-plan.test.ts`，新用例 FAIL。
- [ ] **Step 3: 实现** 规则：type=volume、`name===''`、起点标签为 chapter，且存在前一章节行 p，`chapterPrefix(text(p)) === chapterPrefix(text(start))`（均非 null），p 与 start 之间无 `isMarkerLine` 行 → 丢弃。首卷之前没有章节行时保留。part 不动。
- [ ] **Step 4:** 跑整个 txt-organize 测试目录 `npm test -- tests/services/txt-organize`，全部 PASS。
- [ ] **Step 5:** commit `fix(organize): 定卷不再建原文无依据的无名卷`

### Task 2: 核对 knownVolumes

**Files:**
- Modify: `backend/src/services/txt-organize/volume-plan.ts`
- Test: 同上

**Interfaces:**
- Consumes: `PlanGroup`、`headingParts`（structure.ts）
- Produces:
  ```ts
  export interface KnownVolume { name: string; startChapterNo: number; startChapterTitle: string }
  export function validateKnownVolumes(raw: unknown, groups: PlanGroup[], candidates: Candidate[], labels: Label[]):
    { volumes: PlanGroup[] } | { error: string }
  ```
  返回的 `volumes` 是 type='volume' 的 PlanGroup（name 用 AI 给的、去首尾空白），不含 part。

- [ ] **Step 1: 写失败测试**（`describe('validateKnownVolumes')`），基础书：`['第一卷 笼中雀','volume'],['第一卷 笼中雀 第一章 惊蛰','chapter'],['第一卷 笼中雀 第二章 开门','chapter'],['第二卷 山水郎','volume'],['第三章 大考','chapter'],['第四章 草灰','chapter'],['第五章 去也','chapter'],['第六章 重逢','chapter'],['第1章 少年游','chapter'],['第2章 鱼龙变','chapter']`；groups = `[{volume,0,'笼中雀'},{volume,3,'山水郎'}]`。
  - `accepts all matching`：known `[{笼中雀,1,惊蛰},{山水郎,3,大考},{金错刀,5,去也},{番外,1,少年游}]` → volumes `[{volume,0,笼中雀},{volume,3,山水郎},{volume,6,金错刀},{volume,8,番外}]`（含 `keeps anchor heading line as start`：0 和 3 沿用标题行）。
  - `locates restarted numbering after previous volume`：同上断言第 4 卷起点为 8 而非 1。
  - `rejects one title mismatch`：金错刀章名写「去了」→ error 含「金错刀」和「去也」。
  - `rejects missing chapter number`：startChapterNo 99 → error 含「找不到」。
  - `rejects anchor disagreement`：山水郎 startChapterNo 4 / 章名「草灰」→ error 含「山水郎」。
  - `rejects anchor missing`：表里没有山水郎 → error。
  - `rejects malformed entries`：raw 为 `'x'`、`[{name:1}]`、只 1 卷 → 都返回 error。
  - `title compare ignores spaces and punctuation`：原文 `第五章  去也！` 对「去也」通过。
- [ ] **Step 2:** 跑测试，FAIL。
- [ ] **Step 3: 实现** 按 spec 4.2：逐卷从上一卷定位行 +1（首卷从 0）向后找第一个标签 chapter、`headingParts(text).num === startChapterNo`、章名 key 相等的行；章名取 `headingParts(text).name`。锚点 = groups 中 volume 且 name 非空者，锚点首章 = 起点行若为 chapter 即自身，否则其后第一个 chapter 行；每个锚点须有一卷定位到同一行且 `namesMatch`（卷名 key 互相包含）——匹配的卷起点改用锚点 startId。错误文案例：`第3卷《金错刀》：原文第 5 章章名是「去也」，与 AI 说的「去了」不符`、`第3卷《金错刀》：原文找不到第 99 章`、`原文的《山水郎》从「第三章 大考」开始，AI 的表里没有对应的卷`。
- [ ] **Step 4:** 测试 PASS。
- [ ] **Step 5:** commit `feat(organize): 核对 AI 凭记忆给出的分卷表`

### Task 3: 提示词与 planVolumes 接线

**Files:**
- Modify: `backend/src/services/txt-organize/volume-plan.ts`（`VOLUME_PLAN_INSTRUCTIONS`、`validatePlan` 透出 raw knownVolumes、`planVolumes`）
- Test: 同上 `describe('planVolumes')`

**Interfaces:**
- Consumes: `validateKnownVolumes`、`dropBaselessVolumes`
- `validatePlan` 返回类型加可选 `knownVolumes?: unknown`（原样透出解析出的字段），其余不变。

- [ ] **Step 1: 写失败测试**（沿用该文件现有 mock `chatWithRetry`/aiManager 的写法）
  - `prompt mentions knownVolumes`：`VOLUME_PLAN_INSTRUCTIONS` 含 `knownVolumes`、`startChapterTitle`、`作废`。
  - `adopts known volumes`：AI 返回合格 groups + 合格 knownVolumes → plan 为 parts + known volumes，notes 含「采用 AI 对本书的了解定出」。
  - `ignores bad known volumes without re-asking`：knownVolumes 一卷不符 → plan = groups，notes 含「AI 提供的本书分卷未采用」，AI 只被调用 1 次。
  - `no note when knownVolumes absent`：notes 不含「AI 提供的本书分卷」。
- [ ] **Step 2:** FAIL。
- [ ] **Step 3: 实现** 提示词按 spec 4.1 增加 knownVolumes 说明、JSON 示例和「原文没有依据不要建卷」一条；planVolumes：groups 合格后若 knownVolumes 是非空数组则 `validateKnownVolumes`，通过则 `plan = groups 中 part + volumes`（按 startId 排序，part 在同 id 的 volume 前），否则保留 groups 并加未采用备注。
- [ ] **Step 4:** `cd backend && npm test`（全量）PASS；`npx tsc --noEmit` 无错。
- [ ] **Step 5:** commit `feat(organize): 定卷可采用经原文核对的 AI 分卷表`

### Task 4: 真书验证
- [ ] 本地用当前分支重建容器 novel-reader（先看 `docker-compose*.yml` / 现有启动方式，数据卷不动；改前备份 `data/novel-reader.db`）。
- [ ] 管理员对《剑来》做完全 AI 整理，记录任务备注与目录（卷名 / 起点）。对照用户表：第三卷 金错刀 起于第 179 章 … 番外起于「第1章 少年游」。
- [ ] 记录结果写入 spec 末尾「验收记录」，commit `docs: 剑来定卷验收记录`。

---

## 追加：联网查分卷（spec 第 6 节）

### Task 5: 核对规则扩展（锚点含全部原文卷界 + 可不要章名）
**Files:** `backend/src/services/txt-organize/volume-plan.ts`；测试同文件
**Interfaces:** `validateKnownVolumes(raw, groups, candidates, labels, opts?: { requireTitle?: boolean })`，默认 `requireTitle: true`；requireTitle=false 时条目可无 startChapterTitle，定位取上一卷之后第一个同章号章节行。
- [ ] 测试 `anchors include unnamed evidence volumes`：groups 含无名卷（起点 #6）时，表里没有从 #6 开始的卷 → error。
- [ ] 测试 `number-only mode accepts without titles` / `number-only mode rejects off-by-one`（模拟百度表第六卷 361 对 360 锚点）/ `number-only mode rejects missing number`。
- [ ] 实现；跑 volume-plan 测试；commit `feat(organize): 分卷表核对锚点含全部原文卷界，支持只按章号核对`

### Task 6: AI 插件联网问答
**Files:** `backend/src/types/index.ts`、`backend/src/ai/minmax.ts`、`backend/src/ai/ai-manager.ts`；测试 `backend/tests/ai/minmax-search.test.ts`（mock fetch）
**Interfaces:** `aiManager.supportsWebSearch(db): boolean`、`aiManager.searchChat(prompt, db): Promise<string>`；`minmaxPlugin.searchChat(prompt, config)`。
- [ ] 测试：请求 URL `https://api.minimax.cn/anthropic/v1/messages`、头 `x-api-key`/`anthropic-version: 2023-06-01`、tools 含 `web_search_20250305`；`pause_turn` 续问时把助手内容合并为一条 assistant 消息；第 2 次 pause_turn 后追加 user「不要再搜索了，直接根据已经查到的结果只返回 JSON。」再请求一次；仍 pause_turn → 抛错；返回 text 块拼接；HTTP 错误抛错。
- [ ] 实现；commit `feat(ai): MiniMax 联网问答（服务端 web_search）`

### Task 7: 定卷接入联网 + 任务开关 + 接口
**Files:** `volume-plan.ts`、`job.ts`、`db.ts`、`routes/reader.ts`；测试 volume-plan / job / routes/organize
- [ ] planVolumes 第 5 参 `opts?: { webSearch?: boolean }`；测试：webSearch 时 searchChat 返回合格表 → 采用 + 备注含「联网查到」；不合格 → groups + 备注「联网查到的分卷未采用」；searchChat 抛错 → 备注「联网查询分卷失败」；webSearch=false 不调用；凭记忆表已采用时不联网。
- [ ] 迁移 `web_search` 列；requestOrganize opts 落库；runJob 传参。
- [ ] 路由：GET 带 `webSearchAvailable`；POST `{ webSearch: true }` 管理员落库 1、普通用户落 0。
- [ ] 全量测试 + tsc；commit `feat(organize): 发起整理可选联网查询分卷`

### Task 8: 前端勾选框 + 真书验证
- [ ] `Reader.vue` 确认框：`organize.webSearchAvailable` 时加勾选框（ElMessageBox + h(ElCheckbox)），提交 `requestOrganize(bookId, { webSearch })`；类型与 api 更新；vue-tsc + 前端测试。
- [ ] 本地容器重建，管理员勾选联网整理《剑来》，记录备注与卷结构写入 spec「验收记录」。
