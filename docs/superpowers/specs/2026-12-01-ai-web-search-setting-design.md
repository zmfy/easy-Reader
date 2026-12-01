# AI 联网搜索改为全局设定（设置 → AI 设置 → MiniMax）

日期：2026-12-01　分支：`feat/volume-known`（接在联网查分卷之后）

## 意图

联网查分卷（`2026-11-30-volume-plan-known-volumes-design.md`）经用户用《剑来》实测，效果符合预期。用户希望：
- 联网不再是「发起整理时管理员临时勾选」，而是在 **设置 → AI 设置 → 选 MiniMax 后的选项** 里统一开关，并写明对 token / 耗时的影响；
- 开了之后，后续 AI 功能调用时根据这个设定决定是否联网；
- **普通读者也可用；单本操作联网，只有批量操作不联网。**

本次只做「开关迁移」（①）。②「单本 AI 填充的书目查证加联网补查」另行设计；系列识别借助联网改善，用户决定先放一放。

## 目标 / 非目标

- 目标：MiniMax 选项里新增「联网搜索」开关（默认关闭）；整理定卷按这个开关联网，读者发起的也一样；去掉确认框里的勾选。
- 非目标：书目查证联网补查（②）；系列识别；其他插件的联网（只有 MiniMax 实现了 `searchChat`）。
- 反目标：开关打开后批量操作（批量填充、扫描）联网，把额度烧光。

## 方案

只有一种合理做法：按插件已有的「字段 + 下拉选项 + 说明」模式加一个字段（同推理强度、听书），`aiManager` 统一给出「联网是否开启」的判断，各功能调用时查它。另两种（全部功能一刀切 A、按功能逐项勾选 B）在讨论中已被用户排除，选了「一个开关 + 内置规则」（C），并把规则从「仅管理员单本」改为「单本都可以、批量不联网」。

## 设计

1. **插件字段**（`backend/src/ai/minmax.ts`）：`fields` 加 `webSearch`（放在 `reasoningEffort` 后）；`options.webSearch = [{ value: '', label: '关闭' }, { value: 'on', label: '开启' }]`；`placeholders.webSearch = '关闭'`。
2. **设置页**（`frontend/src/views/Settings.vue`）：`fieldLabels.webSearch = '联网搜索'`；`fieldHints.webSearch`：
   > 开启后，单本操作（TXT 整理定卷）会联网搜索补充资料，搜到的内容经程序核对原文后才采用。每次联网调用约消耗上百万输入 token、耗时数分钟；批量操作不联网。读者发起的整理也会联网，消耗同一个 AI 额度。
   （②做完后把「AI 填充书目查证」加进这段说明。）
3. **判断**（`backend/src/ai/ai-manager.ts`）：`supportsWebSearch` 改为 `isWebSearchEnabled(db)` = 当前插件有 `searchChat` 且 `config.webSearch === 'on'`。`searchChat` 本身不变。
4. **整理定卷**：
   - `requestOrganize` 去掉 `opts.webSearch` 和「仅管理员」限制，入队时记录 `web_search = isWebSearchEnabled(db) ? 1 : 0`（之后改设置不影响已排队的任务）。
   - `routes/reader.ts`：GET 去掉 `webSearchAvailable`；POST 不再读 `webSearch`。
   - 前端：`Reader.vue` 确认框去掉勾选框；`api/reader.ts` 的 `requestOrganize` 去掉 `opts`；`types` 去掉 `webSearchAvailable`。
5. **测试**：`organize.test.ts` 改为「设置开 → 读者/管理员发起都记 web_search=1；设置关 → 0；插件不支持 → 0」；新增 `isWebSearchEnabled` 单测；其余联网测试不受影响。后端 / 前端测试、tsc、vue-tsc 全绿；本地容器确认设置页显示与保存。

## 我的决定（可改）

- 开关值在**入队时**定下来记到任务上，而不是运行时读：任务备注能如实反映当时有没有联网。
- 已有的 `txt_organize_jobs.web_search` 列保留沿用，不加迁移。
