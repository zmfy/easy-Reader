# AI 联网搜索全局设定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 联网搜索从「发起整理时管理员勾选」改为 设置 → AI 设置 → MiniMax 的全局开关；开关开启时，单本整理定卷（管理员、读者发起都算）联网。

**Architecture:** MiniMax 插件新增字段 `webSearch`（下拉：关闭 / 开启），设置页沿用现有的「字段 + 选项 + 说明」渲染；`aiManager.isWebSearchEnabled(db)` 统一判断；`requestOrganize` 入队时按它写 `txt_organize_jobs.web_search`。

**Tech Stack:** Node/Express/TypeScript/better-sqlite3/jest（后端），Vue 3 + Element Plus + vitest（前端）。

**Spec:** `docs/superpowers/specs/2026-12-01-ai-web-search-setting-design.md`

## Global Constraints

- 设定键：`ai_minmax_webSearch`，值 `'on'` 为开启，空 / 不存在为关闭（插件配置按 `ai_{name}_{field}` 存，已有机制）。
- 字段标签「联网搜索」；选项 `{ value: '', label: '关闭' }`、`{ value: 'on', label: '开启' }`；占位「关闭」。
- 说明文字（逐字）：`开启后，单本操作（TXT 整理定卷）会联网搜索补充资料，搜到的内容经程序核对原文后才采用。每次联网调用约消耗上百万输入 token、耗时数分钟；批量操作不联网。读者发起的整理也会联网，消耗同一个 AI 额度。`
- 是否联网在入队时决定并写入任务；不加 DB 迁移（`web_search` 列已存在）。
- 后端测试 `yarn test`（不要用 npx jest）；前端 `yarn test`、`yarn typecheck`；只用 yarn。

## Review Focus

- 插件不支持联网（deepseek / ollama）但 settings 里残留 `ai_minmax_webSearch=on`（之前用过 MiniMax 再切走）→ 不得联网。Task 1 测试覆盖。
- 开关开启后读者发起整理 → `web_search=1`（以前强制为 0，最容易漏改）。Task 2 测试覆盖。
- 旧前端 / 外部调用仍 POST `{ webSearch: true }` 而开关关闭 → 必须忽略请求体，记 0。Task 2 测试覆盖。
- 已有进行中任务时再次发起 → 返回原任务，不改它的 `web_search`（`findOpenJob` 先返回，保持现状即可）。
- 设置页切换到其他插件时不显示「联网搜索」（字段只在 MiniMax 的 `fields` 里）。Task 3 本地容器确认。

---

### Task 1: 插件字段 + `isWebSearchEnabled`

**Files:**
- Modify: `backend/src/ai/minmax.ts`（`fields` / `placeholders` / `options`）
- Modify: `backend/src/ai/ai-manager.ts:122-125`（`supportsWebSearch` → `isWebSearchEnabled`）
- Test: `backend/tests/ai/ai-manager.test.ts`

**Interfaces:**
- Produces: `aiManager.isWebSearchEnabled(db: Database.Database): boolean` —— 当前插件有 `searchChat` 且其 config `webSearch === 'on'`。`supportsWebSearch` 删除（调用方在 Task 2 换掉）。

- [ ] **Step 1: 写失败测试**（`describe('aiManager.isWebSearchEnabled')`，用文件里已有的 `makeDb`）
  - `ai_plugin=minmax, ai_minmax_apiKey=k` → `false`
  - 再加 `ai_minmax_webSearch=on` → `true`
  - `ai_plugin=deepseek, ai_deepseek_apiKey=k, ai_minmax_webSearch=on` → `false`
  - 未选插件 → `false`
  - 另断言 `aiPlugins` 里 minmax 的 `fields` 含 `'webSearch'`，`options.webSearch` 的 value 为 `['', 'on']`。
- [ ] **Step 2: 运行确认失败**：`cd backend && yarn test tests/ai/ai-manager.test.ts` → FAIL（`isWebSearchEnabled is not a function`）
- [ ] **Step 3: 实现**：minmax `fields` 在 `'reasoningEffort'` 后插入 `'webSearch'`，按 Global Constraints 加 placeholder / options；ai-manager 把 `supportsWebSearch` 改名为 `isWebSearchEnabled` 并加 `active.config.webSearch === 'on'` 条件（注释改为「设置里开启了联网搜索，且当前插件支持」）。
- [ ] **Step 4: 运行确认通过**：同上 → PASS
- [ ] **Step 5: Commit** `feat(ai): MiniMax 设置加「联网搜索」开关与 isWebSearchEnabled`

### Task 2: 整理定卷按全局开关联网

**Files:**
- Modify: `backend/src/services/txt-organize/job.ts:105-131`（`requestOrganize`）
- Modify: `backend/src/routes/reader.ts:285-312`（GET / POST organize）
- Test: `backend/tests/routes/organize.test.ts`（mock 与 `describe('organize webSearch switch')`）

**Interfaces:**
- Consumes: `aiManager.isWebSearchEnabled(db)`（Task 1）
- Produces: `requestOrganize(bookId, user, db?)` —— 去掉第 4 个参数 `opts`；GET 响应不再有 `webSearchAvailable`。

- [ ] **Step 1: 改测试**：mock 里 `supportsWebSearch` 改为 `isWebSearchEnabled: () => mockWebSearch`；151 行期望对象去掉 `webSearchAvailable`；`describe('organize webSearch switch')` 替换为：
  - `it('GET 不再返回 webSearchAvailable')`：`expect(data).not.toHaveProperty('webSearchAvailable')`
  - `it('开关开启：管理员和读者发起都记 web_search=1')`：`mockWebSearch=true`，管理员 POST `{}` → w1 为 1；`mockUser=READER` POST `{}` → w2 为 1
  - `it('开关关闭：即使请求体带 webSearch:true 也记 0')`：`mockWebSearch=false`，POST `{ webSearch: true }` → w3 为 0
  - `it('已有进行中任务时返回原任务，不改 web_search')`：开关关 POST w4 → 0；开关开再 POST w4 → 返回同一 job id，仍为 0
- [ ] **Step 2: 运行确认失败**：`cd backend && yarn test tests/routes/organize.test.ts` → FAIL（读者那条为 0、GET 仍有字段）
- [ ] **Step 3: 实现**：`requestOrganize` 删 `opts` 与「只有管理员能开」，入队时 `const webSearch = aiManager.isWebSearchEnabled(db) ? 1 : 0`（注释：联网与否在入队时定下，之后改设置不影响已排队任务）；reader.ts GET 删 `webSearchAvailable` 及注释，POST 删读取请求体的那行、按 3 个参数调用。`aiManager` import 若在 reader.ts 不再使用则删掉。
- [ ] **Step 4: 运行确认通过**：同上 → PASS；再跑全量 `cd backend && yarn test` 与 `yarn build`（tsc）全绿
- [ ] **Step 5: Commit** `feat(organize): 整理定卷按全局联网开关，读者发起也可联网`

### Task 3: 前端：设置页说明 + 去掉确认框勾选

**Files:**
- Modify: `frontend/src/views/Settings.vue:795-809`（`fieldLabels` / `fieldHints`）
- Modify: `frontend/src/views/Reader.vue:1150-1172`（`handleRequestOrganize`）
- Modify: `frontend/src/api/reader.ts:63-65`（`requestOrganize` 去掉 `opts`）
- Modify: `frontend/src/types/index.ts:239` 附近（删 `webSearchAvailable`）

**Interfaces:**
- Consumes: Task 1 的字段名 `webSearch`；Task 2 的接口（POST 无请求体、GET 无 `webSearchAvailable`）。

- [ ] **Step 1: 实现**：`fieldLabels.webSearch = '联网搜索'`，`fieldHints.webSearch` = Global Constraints 的说明原文；Reader.vue 删 `webSearch` ref 与 `ElCheckbox` 分支，`message` 直接用 `intro`，调用改为 `readerApi.requestOrganize(bookId)`；若 `ElCheckbox` / `h` 不再被使用则删掉 import；api 与 types 同步删除。
- [ ] **Step 2: 验证**：`cd frontend && yarn typecheck && yarn test` 全绿；`grep -rn "webSearchAvailable\|supportsWebSearch" backend/src frontend/src` 无结果
- [ ] **Step 3: 本地容器确认**：`docker compose up -d --build`；设置 → AI 设置选 MiniMax，确认「推理强度」下有「联网搜索」下拉和说明，保存后刷新仍为「开启」；切到 DeepSeek 不显示该项；阅读页「AI 整理目录」确认框无勾选框。（不发起真实整理，避免消耗额度。）
- [ ] **Step 4: Commit** `feat(settings): 联网搜索说明，整理确认框去掉联网勾选`
