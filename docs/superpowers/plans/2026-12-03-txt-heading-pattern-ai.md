# TXT 目录 AI 整理：AI 先认标题写法 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI 整理开始时先让 AI 从全书短行统计中归纳本书的标题写法，程序验收后补出规则漏掉的标题行；另加「目录可能没切好」的自动发现与提醒。

**Architecture:** 新增 `backend/src/services/txt-organize/patterns/`（摘要 → AI 归纳 → 验收 / 重认），产出合格写法；`collectCandidates` 接收写法并入候选行（hint `ai_pattern`、`patternVol`）；卷名经现有 `Label.volumeTitle` 链路进 `buildStructure`。独立的后台目录检查写 `books.toc_suspect`，问题书籍页和书详情页展示。

**Tech Stack:** Node + TypeScript + Express + better-sqlite3 + jest（后端，npm）；Vue 3 + TS + Element Plus + vitest（前端，npm，`CI=1`）。

**Spec:** `docs/superpowers/specs/2026-12-03-txt-heading-pattern-ai-design.md`

## Global Constraints

- 后端测试：`cd backend && npm test -- <path>`（脚本带 `--experimental-vm-modules`）；全量 `npm test`。前端：`cd frontend && CI=1 npx vitest run`、`npx vue-tsc --noEmit`。项目用 npm，不用 yarn。
- 只统计、只匹配去首尾空白后 ≤ 60 字的行（`MAX_CANDIDATE_CHARS`）。
- 摘要上限约 15000 字；AI 归纳最多 3 轮（含第一轮）。
- 写法只**增加**候选行，不删、不改原有候选的文字和顺序语义；原规则 hint 为 heading / volume 时保留。
- AI 调用走 `chatWithRetry`（judge.ts）；内容审核拦截（new_sensitive）沿用 judge.ts 的识别方式。
- 认写法失败不影响整理任务：退回现有流程，notes 写明原因。notes 只追加到现有数组。
- 前端不改现有页面布局：复用 `.note` / `el-tag` 等现有样式；问题书籍页、书详情页只增加内容。
- 发给 AI 的只有书中短行样例和统计数字，不含正文段落。
- 真实 AI 调用（真书验证）须先征得用户同意；测试中一律 mock `aiManager`。
- 临时测试容器设 `USAGE_STATS=off`，用数据快照，不碰常驻 `novel-reader` 容器和主仓库 `./data`。
- 提交信息结尾：`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。不 push。

## Review Focus

1. 规则已正确的书（凡人 / 鬼吹灯式）：AI 返回一条宽泛写法（如 `^第`）→ 必须被「占比 ≤ 5%」或章长检查拦下，候选不爆炸。（Task 2 测试）
2. AI 返回会灾难性回溯的正则（`(a+)+$`）或不能编译的正则 → 拒绝且不卡住。（Task 2 测试）
3. 编号在卷变化时重新从 1 开始（「上卷 第一回…第四十九回」「下卷 第一回」）不算乱序；同一卷内跳回才算。（Task 2 测试）
4. 现有 job.test 的 AI mock 会收到新的认写法提示：认写法失败必须无害退回，已有断言（调用次数等）要随 mock 更新而保持正确。（Task 5）
5. 整理版自身、已有整理版的原书不出现在「目录可能没切好」里；非管理员接口不返回 `toc_suspect`。（Task 6 测试）

---

### Task 1: 短行索引与统计摘要

**Files:**
- Create: `backend/src/services/txt-organize/patterns/summary.ts`
- Test: `backend/tests/services/txt-organize/patterns/summary.test.ts`

**Interfaces:**
- Consumes: `readTxtLines(filePath)`（lines.ts，产出 `{ lineNo, byteStart, byteEnd, text }`）；`TxtParser`（getChapters / getHeadingStarts）。
- Produces:
  - `interface ShortLine { lineNo: number; text: string /* trim 后 */ }`
  - `interface LineIndex { shortLines: ShortLine[]; nonEmptyLines: number; totalLines: number; charsBefore: (lineNo: number) => number /* 该行之前所有非空行的累计字数 */ }`
  - `buildLineIndex(filePath: string): Promise<LineIndex>`
  - `lineShape(text: string): string` — 数字（中文数字串、阿拉伯、全角）替换为 `#`；保留行首最多 6 个非数字字符、编号前后紧邻的字和分隔符种类（空格 / 全角空格 / 冒号 / 无），其后的章名部分统一为 `…`。
  - `buildPatternSummary(index: LineIndex, parser: TxtParser, book: { title: string; author?: string | null; fileSize: number }): string`

- [ ] **Step 1: 写失败测试**

```ts
it('lineShape：同一写法同形状，数字归一', () => {
  expect(lineShape('上卷 第一回　灵根育孕源流出　心性修持大道生')).toBe(lineShape('下卷 第一百回　径回东土　五圣成真'))
  expect(lineShape('第十回：老龙王拙计犯天条')).toBe(lineShape('第12回：某某'))
  expect(lineShape('第１２回：某某')).toBe(lineShape('第12回：某某'))
  expect(lineShape('上卷 第一回　灵根')).not.toBe(lineShape('第一回　灵根'))
})
it('buildLineIndex：只收 ≤60 字的非空行，charsBefore 累计非空行字数', async () => { /* 写临时 GB18030 + UTF-8 文件各一 */ })
it('buildPatternSummary：出现 ≥3 次的形状按次数×均匀度排序，最多 40 类，每类 3～5 个样例（头 / 中 / 尾）', async () => {})
it('buildPatternSummary：附规则对照（规则章数、是否退回「第 N 段」、前几个规则标题）和书名 / 大小 / 总行数', async () => {})
it('buildPatternSummary：总长 ≤ 15000 字（大量形状时截断类数）', async () => {})
```

- [ ] **Step 2: 运行确认失败** — `cd backend && npm test -- tests/services/txt-organize/patterns/summary.test.ts`，FAIL（模块不存在）。
- [ ] **Step 3: 实现** — 摘要格式自定，但每类一段：形状、次数、首末位置（行号与全书百分比）、平均间隔（行 / 字）、均匀度（间隔变异系数的简单描述）、样例原文。「是否退回第 N 段」由 Task 6 的 parser 标志提供；本任务先用 `chapters.every(c => /^第 \d+ 段$/.test(c.title))` 判断，Task 6 改用标志。
- [ ] **Step 4: 运行确认通过**；再用 `docs/西游记.txt` 跑一次（测试里读真实文件可选，至少本地手跑一次打印摘要），确认「上卷 第#回」「下卷 第#回」两类排在前列。
- [ ] **Step 5: 提交** — `git commit -m "feat(organize): 全书短行统计摘要（AI 认标题写法的输入）"`

---

### Task 2: 写法验收

**Files:**
- Create: `backend/src/services/txt-organize/patterns/validate.ts`
- Test: `backend/tests/services/txt-organize/patterns/validate.test.ts`

**Interfaces:**
- Consumes: Task 1 `LineIndex`；`chapterNumberValue`（parser-txt.ts）。
- Produces:
  - `interface HeadingPattern { role: 'chapter' | 'volume' | 'part'; regex: string; examples: string[]; volumeGroup?: string }`
  - `interface PatternMatch { lineNo: number; text: string; num?: number; vol?: string }`
  - `interface PatternCheck { pattern: HeadingPattern; ok: boolean; problems: string[]; matches: PatternMatch[] }`
  - `validatePattern(p: HeadingPattern, index: LineIndex, existingLineNos: Set<number>): PatternCheck`
  - 常量（导出，便于调参）：`MAX_REGEX_LEN = 200`、`MIN_CHAPTER_MATCHES = 3`、`MAX_CHAPTER_RATIO = 0.05`、`MAX_DISORDER_RATIO = 0.1`、`MIN_MEDIAN_CHAPTER_CHARS = 300`、`MAX_EMPTY_CHAPTER_RATIO = 0.2`、`MIN_GROUP_MATCHES = 2`、`MAX_GROUP_RATIO = 0.01`。

规则（spec 5.4）：chapter 查 1～6；volume / part 查 1、2、6 + 匹配 ≥ 2 行、占非空行 ≤ 1%。`num` 分组：去「第」和单位字、全角转半角后 `chapterNumberValue`；解析失败不参与乱序统计；超过一半解析失败视为无 num。乱序：相邻两次匹配编号不增且 `vol` 未变即记一次（vol 变化处允许重新编号）。章长：相邻匹配行之间 `charsBefore` 差（减去标题行本身字数）。problems 用给 AI 看的具体中文句子，含行号和原文（例：「写法 1 编号在第 2037 行『第四十九回』后跳回『第一回』，但卷名没变」）。

- [ ] **Step 1: 写失败测试**

```ts
it('西游记式写法合格：上卷/下卷+第X回，vol 分组、编号连续', () => {})
it('vol 变化时编号重新从一开始不算乱序；同卷内跳回算乱序', () => {})
it('不能编译 / 超长 / 嵌套量词 (a+)+ 被拒绝，且执行不超时', () => {})
it('示例不在书中或不被正则匹配 → 不合格并指出是哪个示例', () => {})
it('宽泛写法 ^第 匹配超过 5% 非空行 → 不合格', () => {})
it('chapter 匹配少于 3 行 → 不合格；volume 写法 2 行合格', () => {})
it('章长中位数 < 300 或空章 > 20% → 不合格', () => {})
it('全部匹配行都已在现有候选里 → 不合格（无增量）', () => {})
it('num 超过一半解析不出 → 视为无 num，不做乱序检查', () => {})
```

- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现** — 嵌套量词启发式：拒绝 `\([^)]*[+*][^)]*\)[+*{]` 这类「量词组再被量词修饰」；配合只匹配 ≤ 60 字行。
- [ ] **Step 4: 运行确认通过**。
- [ ] **Step 5: 提交** — `git commit -m "feat(organize): AI 标题写法的程序验收"`

---

### Task 3: AI 归纳与反馈重认

**Files:**
- Create: `backend/src/services/txt-organize/patterns/learn.ts`
- Test: `backend/tests/services/txt-organize/patterns/learn.test.ts`

**Interfaces:**
- Consumes: Task 1 `buildLineIndex / buildPatternSummary`，Task 2 `validatePattern / HeadingPattern / PatternMatch`；`chatWithRetry`（judge.ts，按需导出 new_sensitive 判断函数）；`extractJsonObject`（ai/json-extract.ts）。
- Produces:
  - `interface LearnedPatterns { accepted: Array<{ pattern: HeadingPattern; matches: PatternMatch[] }>; notes: string[] }`
  - `learnHeadingPatterns(input: { index: LineIndex; summary: string; existingLineNos: Set<number>; book: { title: string; author?: string | null } }, db: Database.Database): Promise<LearnedPatterns>` — 永不抛错，失败时 `accepted: []` 且 notes 写原因。
  - 导出提示词常量 `PATTERN_INSTRUCTIONS`，必须包含固定标记文字「短行统计摘要」（job.test 的 mock 靠它识别）。

行为：第 1 轮 = 指令 + 摘要；之后每轮 = 指令 + 摘要 + 上一轮 JSON + 逐条问题 + 「以下写法已合格、固定保留：…，只需改正或补充其余」。合格写法跨轮累积（按 regex 去重）。AI 返回空数组且没有待修问题 → 结束。3 轮后仍有不合格的丢弃。返回的 JSON 格式错误算一轮不合格（问题为「返回的不是规定格式的 JSON」）。AI 调用失败（chatWithRetry 抛错）→ 结束，notes「未采用 AI 识别的标题写法：AI 调用失败（…）」。内容审核拦截 → 去掉摘要中被拦的样例行（无法定位时去掉全部样例只留统计）重试一次，仍拦 → 结束并写 notes。成功时 notes 写「AI 识别标题写法：采用 N 条（例：…），补出 M 行候选」（M 在 Task 4 并入后才知道，此处只写采用的写法与各自匹配行数）。

- [ ] **Step 1: 写失败测试**（mock `aiManager.chat`）

```ts
it('第一轮合格 → 采用，只调用 1 次', async () => {})
it('第一轮不合格 → 第二轮提示含具体问题和「已合格固定保留」→ 第二轮合格被采用', async () => {})
it('3 轮都不合格 → accepted 为空，notes 写明最后一轮的原因', async () => {})
it('返回非 JSON 算一轮不合格', async () => {})
it('AI 调用失败 → 不抛错，notes 写原因', async () => {})
it('AI 返回空数组 → accepted 为空且只调用 1 次', async () => {})
it('内容审核拦截 → 去样例重试一次', async () => {})
```

- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**。
- [ ] **Step 4: 运行确认通过**。
- [ ] **Step 5: 提交** — `git commit -m "feat(organize): AI 归纳标题写法，验收不合格时带问题重认（最多 3 轮）"`

---

### Task 4: 写法匹配行并入候选

**Files:**
- Modify: `backend/src/services/txt-organize/candidates.ts`（`Candidate.ruleHint` 加 `'ai_pattern'`，新可选字段 `patternVol?: string`；`collectCandidates` 第三个可选参数）
- Modify: `backend/src/services/txt-organize/judge.ts`（INSTRUCTIONS 中 hint 说明加「ai_pattern：本书标题写法匹配，仅供参考」）
- Test: `backend/tests/services/txt-organize/candidates.test.ts`（追加）

**Interfaces:**
- Consumes: Task 3 `LearnedPatterns['accepted']`。
- Produces: `collectCandidates(filePath, parser, learned?: Array<{ pattern: HeadingPattern; matches: PatternMatch[] }>): Promise<{ candidates: Candidate[]; totalLines: number; addedByPattern: number }>`

规则：匹配行（按 lineNo）不在原候选中 → 作为候选加入（bodyChars / prev / next 照常算，id 仍按出现顺序连续编号）；hint：原规则 hint 为 heading / volume 保留，否则 `ai_pattern`；带 vol 的匹配写 `patternVol`。`addedByPattern` = 新加入的行数。

- [ ] **Step 1: 写失败测试**

```ts
it('「上卷 第一回…」原本不是候选，写法匹配后加入，hint=ai_pattern、patternVol=上卷，bodyChars 正确', async () => {})
it('已是候选且规则 hint=heading 的行保留 heading；hint=none 的改为 ai_pattern', async () => {})
it('不传 learned 时结果与现在完全相同（addedByPattern=0）', async () => {})
```

- [ ] **Step 2～4:** 失败 → 实现 → 通过（并跑 `tests/services/txt-organize/` 全部）。
- [ ] **Step 5: 提交** — `git commit -m "feat(organize): AI 识别的标题写法匹配行并入候选（hint ai_pattern）"`

---

### Task 5: 卷名链路、标题显示与任务接入

**Files:**
- Modify: `backend/src/services/txt-organize/judge.ts` 或新函数于 `patterns/learn.ts`：`fillPatternVolumes(candidates: Candidate[], labels: Label[]): void` — chapter 标签无 volumeTitle 且候选有 patternVol → `volumeTitle = patternVol`。
- Modify: `backend/src/services/txt-organize/structure.ts` `inferGroups`：chapter 行有 `patternVol` 且与当前卷名一致（`namesMatch(volumeNameKey(patternVol), curVolumeName)`）时，`displayTitle(text, { partPrefix, volumePrefix: patternVol })`（`displayTitle` 的 `startsWith + trim` 已能处理有无空白两种写法，需测试确认）。
- Modify: `backend/src/services/txt-organize/job.ts` `runJob`：解析后 phase=`patterns` → `buildLineIndex` → `buildPatternSummary` → `learnHeadingPatterns`（existingLineNos 取不带 learned 跑一次规则候选的行号，或由 collectCandidates 先跑规则部分；实现者择一，避免读两遍大文件优先）→ `collectCandidates(..., accepted)` → `judgeCandidates` → `fillPatternVolumes` → 其余不变；notes 追加 learn 的 notes 和「补出 M 行候选」。
- Modify: `frontend/src/types/index.ts`（phase 类型加 `'patterns'`）及显示 phase 文字的位置（grep `'judging'` / `candidates`），加「AI 识别标题写法」。
- Modify: `backend/tests/services/txt-organize/job.test.ts` mock：识别「短行统计摘要」返回 `{"patterns":[]}`，不计入 `mockChatCalls`。
- Test: `structure.test.ts`、`job.test.ts`（追加）。

- [ ] **Step 1: 写失败测试**

```ts
it('fillPatternVolumes：chapter 无 volumeTitle → 补 patternVol；AI 已给 volumeTitle 不覆盖；非 chapter 不补', () => {})
it('buildStructure：带 patternVol 的章按「上卷」「下卷」分组，卷标题为原文卷名，章标题去掉卷名前缀（「上卷 第一回　灵根」「上卷第一回灵根」都显示「第一回 灵根」）', () => {})
it('runJob（西游记小样本：上卷三回 + 下卷两回，AI mock 返回 spec 5.3 示例写法、逐行判断判 chapter）→ 整理版目录为 上卷(3) / 下卷(2)', async () => {})
it('runJob：认写法 AI 返回非法内容 3 轮 → 任务照常完成，notes 含「未采用 AI 识别的标题写法」', async () => {})
```

- [ ] **Step 2～4:** 失败 → 实现 → 通过；后端全量 `npm test`；前端 `CI=1 npx vitest run` + `npx vue-tsc --noEmit`。
- [ ] **Step 5: 提交** — `git commit -m "feat(organize): 整理任务先让 AI 认标题写法；卷名前缀分组并从章节标题去掉"`

---

### Task 6: 后台目录检查（toc_suspect）与问题书籍接口

**Files:**
- Modify: `backend/src/plugins/parser-txt.ts`（只读 getter `usedSegmentFallback: boolean`，在 finalize 退回分段时置 true）；Task 1 的判断改用它。
- Modify: `backend/src/db.ts`（ALTER TABLE 加 `toc_suspect TEXT`、`toc_check_version INTEGER`，沿用现有迁移列表写法）
- Create: `backend/src/services/toc-check.ts`：
  - `TOC_CHECK_VERSION = 1`
  - `judgeTocSuspect(info: { usedSegmentFallback: boolean; fileSize: number; chapterSizes: number[] }): string | null` — 退回分段 →「整本没有识别出章节，按长度分成了 N 段」；`fileSize >= 300*1024 && chapters <= 3` →「文件较大但只识别出 N 章」；最长一章 > 50% →「有一章占全书 X%」；否则 null。
  - `runTocCheck(db?): Promise<{ checked: number; flagged: number }>` — 选 `file_format='txt' AND organized_from IS NULL AND (toc_check_version IS NULL OR toc_check_version != ?)` 且 status 正常可读的书，逐本 `TxtParser.load` → `judgeTocSuspect` → UPDATE 两列；单本失败跳过（记日志，不写版本以便下次重试）；同一时间只跑一个（模块级标志）。
  - `kickTocCheck(): void` — 异步启动，不 await。
- Modify: 服务启动处（`backend/src/index.ts`）和扫描批次应用完成处（batch-applier / 扫描任务完成回调，实现者定位）调用 `kickTocCheck()`。
- Modify: `backend/src/routes/library.ts`：`status=problems` 条件加 `OR (toc_suspect IS NOT NULL AND NOT EXISTS (SELECT 1 FROM books o WHERE o.organized_from = books.id))`（注意与原条件的括号）；新增 `status=toc_suspect` 单独过滤（同条件）；`toc_suspect` 字段只对管理员返回（列表与书详情接口；非管理员响应中删除该字段）。书详情接口给管理员返回 `toc_suspect`（有整理版时返回 null）。
- Test: `backend/tests/services/toc-check.test.ts`、`backend/tests/routes/library*.test.ts`（追加；按现有路由测试文件选位置）。

- [ ] **Step 1: 写失败测试**

```ts
it('judgeTocSuspect：退回分段 / 大文件少章 / 单章过半 各给原因；正常书 null', () => {})
it('runTocCheck：标记可疑书并写版本；版本相同的书不再检查；整理版不检查', async () => {})
it('runTocCheck：单本解析失败不影响其他书，且该书版本不写入', async () => {})
it('GET /library?status=problems 含 toc_suspect 书；有整理版的原书不含', async () => {})
it('非管理员请求列表 / 详情不返回 toc_suspect 字段', async () => {})
```

- [ ] **Step 2～4:** 失败 → 实现 → 通过；后端全量。
- [ ] **Step 5: 提交** — `git commit -m "feat(library): 后台目录检查，标出「目录可能没切好」的 TXT 书"`

---

### Task 7: 前端提示

**Files:**
- Modify: `frontend/src/types/index.ts`（Book 加 `toc_suspect?: string | null`）
- Modify: `frontend/src/views/ProblemBooks.vue`：状态列对 `toc_suspect` 行显示 `el-tag type="warning"`「目录」；书名列下方显示原因（与现有 `.damage-reason` 同形式的一行小字，颜色用现有警告色变量）；操作列给这类书一个「去整理」按钮跳 `/book/:id`（书详情页有 AI 整理入口）。不改表格列宽和其他行。
- Modify: `frontend/src/views/BookDetail.vue`：管理员且 `book.toc_suspect` 时，在现有 `organized_stale` 提示同一位置用 `<p class="note note--warning">` 显示「目录可能没切好（原因）。建议 AI 整理。」；不改按钮行。
- Test: `frontend/src/views/ProblemBooks.test.ts`、`BookDetail.test.ts`（已有则追加）。

- [ ] **Step 1: 写失败测试**

```ts
it('ProblemBooks：toc_suspect 行显示「目录」标签、原因和「去整理」', async () => {})
it('BookDetail：管理员 + toc_suspect 显示提示；普通用户不显示；无 toc_suspect 不显示', async () => {})
```

- [ ] **Step 2～4:** 失败 → 实现 → 通过；前端全量 + vue-tsc；本地起容器截图 ProblemBooks / BookDetail（390px、1280px），与改动前对比除新增提示外无差异。
- [ ] **Step 5: 提交** — `git commit -m "feat(ui): 问题书籍和书详情提示「目录可能没切好」"`

---

### Task 8: 真书验证 + 更新日志

**Files:**
- Modify: `CHANGELOG.md`（`## [Unreleased]` 下，写法照现有条目：`### 新增` 一条「**AI 整理先认标题写法**：…」，`### 新增` 或 `### 改进` 一条「目录可能没切好」提醒）

- [ ] **Step 1:** 临时容器（`USAGE_STATS=off`，数据快照）导入 `docs/西游记.txt`，确认问题书籍页出现它（原因：整本没有识别出章节）。
- [ ] **Step 2:** **先征得用户同意调用真实 AI**，再对《西游记》发起 AI 整理：期望目录 上卷（第一回～第四十九回）/ 下卷（第五十回～第一百回），共 100 回；审核页 notes 写明采用的写法。
- [ ] **Step 3:** 同意后对《凡人修仙传》《鬼吹灯》各整理一次，与上一版结果对比（章数、分卷）不变差；记录多出的 AI 调用次数与耗时。
- [ ] **Step 4:** 问题回到对应任务修复补测试；截图与结果存 scratchpad。
- [ ] **Step 5:** 写 CHANGELOG，提交 — `git commit -m "docs: 更新日志加 AI 认标题写法"`
