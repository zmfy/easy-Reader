# 外部书源（OPDS 客户端）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 管理员添加 OPDS 1.x 书源，在「外部书源」页浏览 / 搜索，单本或多选保存：下载进 `books/外部书源/<书源名>/` 并直接入库，书带来源标记。

**Architecture:** 后端 `services/opds-client/`（`sources` 增删改、`fetch` 受控代理请求、`parse` Atom→JSON、`library-match` 已在书库/同名、`import` 后台导入任务）+ `routes/opds-sources.ts`；读文件复用扫描的 `processFile` 与 `checkBookHealth`；前端新页 `OpdsSources.vue`。

**Tech Stack:** Node/Express/TypeScript/better-sqlite3/jest（后端，`npm test`），Vue 3 + Element Plus + vitest（前端，`npm run typecheck`、`CI=1 npm test`）。npm 项目，不用 yarn。

**Spec:** `docs/superpowers/specs/2026-12-01-opds-client-design.md`

## Global Constraints

- 所有 `/api/opds-sources` 接口 `authMiddleware + adminMiddleware`；读者 403。
- 任何接口不返回书源密码，只返回 `has_password: boolean`；PUT 时 `password` 为空串或缺省 = 不改，`null` = 清除。
- 只发 `http:`/`https:` 请求；认证头只发给与书源根地址同源（协议+主机+端口）的 URL；跨主机重定向去掉认证头；重定向最多 5 次。
- 超时：feed / 图片 15 000 ms，下载 600 000 ms；上限：feed 10 MB，图片 5 MB，书文件 500 MB。
- 只认 rel `http://opds-spec.org/acquisition` 与 `http://opds-spec.org/acquisition/open-access`；`buy`/`borrow`/`subscribe`/`sample`/`indirect` 忽略。格式优先级 EPUB > TXT > PDF > UMD，MIME：`application/epub+zip`、`text/plain`、`application/pdf`、UMD 用扩展名 `.umd` 判断。
- 文件路径：`<BOOKS_DIR>/外部书源/<清洗后的书源名>/<书名> 作者：<作者>.<ext>`（无作者时只有书名）；重名加 ` (2)`、` (3)`…；临时文件 `<最终名>.part`。
- 书源名清洗：去掉 `/\:*?"<>|` 和控制字符，首尾空白，最长 80 字符；书名同样清洗，最长 120 字符。
- 程序里不内置、不预置、不推荐任何书源；空状态文案（逐字）：`简单书房不内置、也不推荐书源：书的版权各国规定不同，是否有权下载由你自己判断。请只添加你有权使用的书源。`
- `books.import_source_id`、`books.import_source_name` 对读者不返回（列表、详情）。
- 同一时间只一个导入任务（再提交 409，返回当前任务 id），任务内并发 2。

## Review Focus

- 书源下载链接 302 到 CDN 别的主机 → 下载成功且 CDN 请求不带 Authorization。Task 2 测试覆盖。
- 导入后跑一次扫描 → 这本书不被改动、不产生审核项（书库无同名书时）。Task 5 测试覆盖。
- 下载中途失败 / 服务重启 → 不留下 `.part`，也不留下半条 `books` 记录。Task 5 测试覆盖（失败）+ 启动清理测试。
- feed 里的相对链接（`/opds/books?page=2`、`../covers/x.jpg`）按所在 feed 地址解析。Task 3 测试覆盖。
- 读者访问任何 `/api/opds-sources` 接口 403、书库接口看不到来源字段。Task 1、Task 6 测试覆盖。

---

### Task 1: 数据表与书源管理接口

**Files:**
- Modify: `backend/src/db.ts`（建表 + `books` 两列，照现有 `try { ALTER TABLE … } catch {}` 写法）
- Create: `backend/src/services/opds-client/sources.ts`
- Create: `backend/src/routes/opds-sources.ts`；Modify: `backend/src/index.ts`（`app.use('/api/opds-sources', …)`）
- Modify: `backend/src/types/index.ts`（`AuditAction` 加 `'opds_import'`，Task 5 用）
- Test: `backend/tests/routes/opds-sources.test.ts`（照 `tests/routes/opds-admin.test.ts` 的 `x-test-user` / `x-test-role` 假认证写法）

**Interfaces:**
- Produces:
  - 表 `opds_sources(id TEXT PK, name TEXT UNIQUE NOT NULL, url TEXT NOT NULL, username TEXT, password TEXT, created_at, updated_at)`
  - `interface OpdsSource { id; name; url; username: string | null; password: string | null }`（内部用）
  - `interface OpdsSourceView { id; name; url; username: string | null; has_password: boolean; created_at; updated_at }`
  - `listSources(db): OpdsSourceView[]`、`getSource(db, id): OpdsSource | undefined`、`createSource(db, input): OpdsSourceView`、`updateSource(db, id, input): OpdsSourceView | undefined`、`deleteSource(db, id): boolean`
  - 路由 `GET / POST / PUT /:id / DELETE /:id`；校验（zod）：`name` 1–80，`url` 必须 http(s) 绝对地址；名称重复 409 `BUSINESS_CONFLICT`。

- [ ] **Step 1: 写失败测试**：`it('管理员增删改查，响应里没有 password 字段')`（POST 带密码 → 响应 `has_password: true` 且 `not.toHaveProperty('password')`；PUT `password: ''` 后仍 `has_password: true`；PUT `password: null` 后 `false`）；`it('读者 403')`（四个接口）；`it('url 不是 http(s) 时 422')`（`ftp://x`、`javascript:alert(1)`）；`it('名称重复 409')`；`it('删除书源不删已导入的书')`（先插一条 `import_source_id` = 该 id 的 books 记录，删书源后记录仍在，`import_source_name` 不变）。
- [ ] **Step 2: 运行确认失败**：`cd backend && npm test -- tests/routes/opds-sources.test.ts` → FAIL（路由不存在 404）
- [ ] **Step 3: 实现** 上述表、列、service、路由。
- [ ] **Step 4: 运行确认通过**：同上 → PASS
- [ ] **Step 5: Commit** `feat(opds-client): 书源表与管理接口`

### Task 2: 受控请求 `opdsFetch`

**Files:**
- Create: `backend/src/services/opds-client/fetch.ts`
- Test: `backend/tests/services/opds-client/fetch.test.ts`（本地 `http.createServer` 起两个端口模拟「书源」与「CDN」）

**Interfaces:**
- Consumes: `OpdsSource`（Task 1）
- Produces:
  - `class OpdsFetchError extends Error { code: 'auth' | 'not_found' | 'timeout' | 'too_large' | 'network' | 'bad_url' | 'http' ; status?: number }`
  - `opdsFetch(source: OpdsSource, url: string, opts: { kind: 'feed' | 'image' | 'download' }): Promise<{ body: Buffer; contentType: string; finalUrl: string }>` —— 超时 / 上限按 Global Constraints 的 kind 取值。
  - `opdsDownloadToFile(source, url, destPath: string): Promise<{ contentType: string; finalUrl: string }>` —— 流式写文件，超上限中止并删除 destPath。
  - `sameOrigin(a: string, b: string): boolean`

- [ ] **Step 1: 写失败测试**：`it('同源带 Basic 认证')`（服务端断言 `authorization` = `Basic base64(user:pass)`）；`it('302 到另一端口不带认证且成功')`（CDN 端收到的请求无 authorization）；`it('401 → code auth')`；`it('超过上限 → too_large 且 destPath 不存在')`（feed 上限可用 `opts` 注入测试小值：`_setLimitsForTesting({ feed: 1024 })`）；`it('超时 → timeout')`（注入 `{ feedTimeoutMs: 50 }`）；`it('重定向超过 5 次 → network')`；`it('非 http(s) → bad_url')`。
- [ ] **Step 2: 运行确认失败**：`npm test -- tests/services/opds-client/fetch.test.ts` → FAIL（模块不存在）
- [ ] **Step 3: 实现**：用全局 `fetch` + `redirect: 'manual'` 自己跟重定向（每跳重新判断是否同源再决定带认证），`AbortController` 计时，按 `content-length` 先判、读流时累计再判。导出 `_setLimitsForTesting`。
- [ ] **Step 4: 运行确认通过**：同上 → PASS
- [ ] **Step 5: Commit** `feat(opds-client): 受控请求（同源认证、重定向、超时与大小上限）`

### Task 3: Feed 解析

**Files:**
- Create: `backend/src/services/opds-client/parse.ts`
- Create: `backend/tests/fixtures/opds-client/{easyreader-root.xml,easyreader-books.xml,calibre-books.xml,open-access.xml,opensearch.xml}`（手写最小样例；easyReader 的两份用 `services/opds-feed.ts` 实际输出格式）
- Test: `backend/tests/services/opds-client/parse.test.ts`

**Interfaces:**
- Produces（与设计 4.3 一致）:
  - `type BookFormat = 'epub' | 'txt' | 'pdf' | 'umd'`
  - `interface NavEntry { kind: 'nav'; title: string; href: string; summary?: string }`
  - `interface BookEntry { kind: 'book'; id: string; title: string; authors: string[]; summary?: string; categories: string[]; cover?: string; thumbnail?: string; download?: { href: string; format: BookFormat }; unsupported?: string }`
  - `interface ParsedFeed { title: string; entries: Array<NavEntry | BookEntry>; next?: string; prev?: string; searchDescription?: string }`
  - `parseFeed(xml: string, baseUrl: string): ParsedFeed`（所有 href 已解析为绝对地址；`summary` 去 HTML 成纯文本）
  - `parseOpenSearch(xml: string, baseUrl: string): string | undefined`（返回含 `{searchTerms}` 的 Atom 模板绝对地址）
  - `class OpdsParseError extends Error`（不是 Atom feed 时抛，消息「不是 OPDS 目录」）

- [ ] **Step 1: 写失败测试**：`it('导航 feed 解析出 nav 条目与绝对地址')`（相对 `/opds/x`、`../y` 都解析对）；`it('书目：作者、简介去 HTML、分类、封面与缩略图')`；`it('多个下载链接选 EPUB')`；`it('只有 MOBI → unsupported「只有 MOBI 格式」')`；`it('buy / borrow / sample 链接不算下载，无其他链接时 unsupported「需要购买或借阅」')`；`it('next / previous 分页')`；`it('rel=search 给出 searchDescription，parseOpenSearch 取 atom 模板')`；`it('HTML 页面 → OpdsParseError')`。
- [ ] **Step 2: 运行确认失败** → FAIL
- [ ] **Step 3: 实现**：`new JSDOM(xml, { contentType: 'application/xml' })` 解析，按 `localName` 取元素（忽略前缀）；`new URL(href, baseUrl)`。
- [ ] **Step 4: 运行确认通过** → PASS
- [ ] **Step 5: Commit** `feat(opds-client): OPDS 1.x feed 与 OpenSearch 解析`

### Task 4: 浏览接口（feed / search / image / test）与书库比对

**Files:**
- Create: `backend/src/services/opds-client/library-match.ts`
- Modify: `backend/src/routes/opds-sources.ts`
- Test: `backend/tests/services/opds-client/library-match.test.ts`、`backend/tests/routes/opds-sources-browse.test.ts`（本地 http 服务端提供 fixtures）

**Interfaces:**
- Consumes: `opdsFetch`（Task 2）、`parseFeed`/`parseOpenSearch`（Task 3）
- Produces:
  - `annotateLibraryMatches(db, entries: BookEntry[]): Array<BookEntry & { inLibrary?: { bookId: string }; sameName?: { bookId: string; title: string } }>`
    - `inLibrary`：书名 trim 相等，且作者任一相等（书库作者为空时只比书名）；只比 `status IN ('normal','encoding_fixed') AND organized_from IS NULL AND duplicate_of IS NULL`。
    - `sameName`（不是 inLibrary 时）：与扫描去重同规则——`normalizeTitle` 相等，或作者相同且 `levenshtein(normalizeTitle) < 5`（`dedup-grouper.ts` 的 `AUTHOR_TITLE_DISTANCE_THRESHOLD`，改为导出复用）。
  - `GET /:id/feed?url=` → `{ title, entries, next?, prev?, searchable: boolean }`（书目条目带 inLibrary / sameName）；`url` 缺省用书源根地址。
  - `GET /:id/search?q=` → 同上；书源没有搜索 → 422「这个书源不支持搜索」。OpenSearch 描述按书源 id 在内存缓存 10 分钟。
  - `GET /:id/image?url=` → 透传图片（`content-type` 必须 `image/*`，否则 415），`Cache-Control: private, max-age=86400`。
  - `POST /:id/test` → `{ ok: true, title }` 或 `{ ok: false, reason }`；reason 映射：auth「用户名或密码不对」、timeout「连接超时」、network「连不上」、parse「不是 OPDS 目录」、http「书源返回错误（HTTP n）」。
  - `OpdsFetchError` / `OpdsParseError` 在 feed/search 接口统一转 502，`message` 用上面的中文原因。

- [ ] **Step 1: 写失败测试**：library-match `it('书名作者相同 → inLibrary')`、`it('书库作者为空只比书名')`、`it('归一化同名 → sameName，仍无 inLibrary')`、`it('整理版 / 重复书 / 损坏书不参与')`；路由 `it('feed 返回解析结果并标出已在书库')`、`it('search 用 OpenSearch 模板替换 searchTerms（URL 编码中文）')`、`it('无搜索 422')`、`it('image 非图片 415')`、`it('test 认证失败给中文原因')`、`it('读者 403')`。
- [ ] **Step 2: 运行确认失败** → FAIL
- [ ] **Step 3: 实现**
- [ ] **Step 4: 运行确认通过** → PASS
- [ ] **Step 5: Commit** `feat(opds-client): 浏览、搜索、封面代理与书库比对`

### Task 5: 导入任务

**Files:**
- Modify: `backend/src/services/scan-walker.ts`（`processFile` 与 `HEALTH_FORMATS` 改为导出，行为不变）
- Modify: `backend/src/services/ai-batch-fill.ts`（`markFieldsAsEdited` 加可选第 3 参 `db = getDb()`，若它当前不接收 db）
- Create: `backend/src/services/opds-client/import.ts`
- Modify: `backend/src/routes/opds-sources.ts`；Modify: `backend/src/index.ts`（启动时调用 `cleanupPartialDownloads()`）
- Test: `backend/tests/services/opds-client/import.test.ts`（本地 http 服务端提供真实小文件：用 `scripts/epub-fixtures` / `tests/fixtures` 里已有的小 EPUB、TXT）

**Interfaces:**
- Consumes: `opdsDownloadToFile`（Task 2）、`BookEntry`（Task 3）、`processFile`、`checkBookHealth`、`HEALTH_CHECK_VERSION`、`FINGERPRINT_VERSION`、`saveCoverFile`、`getCategoryTree`、`markFieldsAsEdited`、`writeAudit`
- Produces:
  - `interface ImportItem { title: string; authors: string[]; summary?: string; categories: string[]; cover?: string; download: { href: string; format: BookFormat } }`（前端把 BookEntry 原样回传）
  - `type ImportResult = { title: string; status: 'imported'; bookId: string } | { title: string; status: 'exists'; bookId: string } | { title: string; status: 'failed'; reason: string }`
  - `interface ImportJob { id; sourceId; total: number; done: number; status: 'running' | 'finished'; results: ImportResult[] }`
  - `startImport(db, source: OpdsSource, items: ImportItem[], userId: string): ImportJob`（已有运行中任务抛 `ImportBusyError { jobId }`）
  - `getImportJob(id): ImportJob | undefined`、`waitImportJob(id): Promise<void>`（测试用）
  - `importOne(db, source, item): Promise<ImportResult>`
  - `matchCategory(tree, categories: string[]): string | null` —— OPDS 分类与分类树**完整路径**相等，或与**唯一一个**叶子名相等时，返回完整路径；否则 null。
  - `cleanupPartialDownloads(booksDir = BOOKS_DIR): number`（删 `外部书源/**/*.part`）
  - 路由 `POST /:id/import { items: ImportItem[] }`（1–200 本；409 时 `data.jobId`）、`GET /import-jobs/:jobId`。
- `importOne` 步骤（顺序固定）：算目标路径 → 下载到 `.part` → 改名 → 若格式在 `HEALTH_FORMATS` 则 `checkBookHealth`，`damaged` → 删文件、失败「文件损坏：<reason>」 → `processFile`，`garbled` → 删文件、失败「无法识别编码」 → 指纹与 `books` 中已有记录相同 → 删文件、`exists` → 一个事务里 INSERT books（扫描的全部文件字段 + `fingerprint_version = FINGERPRINT_VERSION`、`health_check_version = HEALTH_CHECK_VERSION`（未检查格式为 NULL）、书名 / 作者「、」连接 / 简介 / 分类 / `import_source_id/name`）+ `markFieldsAsEdited`（OPDS 有值的 title/author/summary）→ 封面（有 `cover` 才下载，失败忽略）。任何一步异常：删 `.part` 与最终文件，失败原因用 OpdsFetchError 的中文映射或「保存失败」。
- 任务结束写审计：`writeAudit({ userId, action: 'opds_import', details: { source: name, imported, exists, failed } })`。

- [ ] **Step 1: 写失败测试**：`it('导入 EPUB：文件位置、书目字段、锁定字段、来源、指纹版本')`；`it('导入后跑扫描不改这本书也不产生审核项')`（`runScanTask` 后 books 该行各列不变、`scan_batches` 无新批次）；`it('指纹已在书库 → exists 且文件被删')`；`it('下载中途 500 → failed，无 .part、无 books 记录')`；`it('重名加 (2)')`；`it('matchCategory：完整路径 / 唯一叶子 / 歧义叶子返回 null')`；`it('已有任务时 startImport 抛 ImportBusyError')`；`it('cleanupPartialDownloads 只删 外部书源 下的 .part')`；`it('任务结束写审计')`。
- [ ] **Step 2: 运行确认失败** → FAIL
- [ ] **Step 3: 实现**（任务内用 `p-limit(2)`，已在依赖里）
- [ ] **Step 4: 运行确认通过** → PASS；再跑全量 `cd backend && npm test`（扫描相关测试必须全绿，证明导出 processFile 没改行为）
- [ ] **Step 5: Commit** `feat(opds-client): 下载入库任务`

### Task 6: 书库来源筛选与详情显示

**Files:**
- Modify: `backend/src/routes/library.ts`（列表 `GET /` 加 `source` 查询参数；新增 `GET /sources`，仅管理员）
- Modify: `backend/src/utils/book-view.ts`（`hideFilePathForNonAdmin` 同时去掉 `import_source_id`、`import_source_name`）
- Modify: `frontend/src/views/Library.vue`、`frontend/src/views/BookDetail.vue`、`frontend/src/api/library.ts`、`frontend/src/types/index.ts`
- Test: `backend/tests/routes/library-source.test.ts`

**Interfaces:**
- Produces: `GET /api/library?source=local|<source_name>`（`local` = `import_source_name IS NULL`；读者传 `source` 被忽略）；`GET /api/library/sources` → `string[]`（去重排序的 `import_source_name`）；`Book.import_source_name?: string | null`。

- [ ] **Step 1: 写失败测试**：`it('管理员按 local / 书源名筛选')`、`it('读者列表与详情无 import_source 字段、source 参数无效')`、`it('GET /sources 读者 403')`。
- [ ] **Step 2: 运行确认失败** → FAIL
- [ ] **Step 3: 实现**后端；前端 Library.vue 筛选区加「来源」下拉（仅管理员，选项：全部 / 本地 / 各书源名，值同步到 query `source`），BookDetail.vue 书目信息加一行「导入自：<书源名>」（有值才显示）。
- [ ] **Step 4: 运行确认通过** → PASS；`cd frontend && npm run typecheck && CI=1 npm test` 全绿
- [ ] **Step 5: Commit** `feat(library): 按来源筛选，详情显示导入书源`

### Task 7: 「外部书源」页面

**Files:**
- Create: `frontend/src/api/opds-sources.ts`、`frontend/src/views/OpdsSources.vue`、`frontend/src/components/OpdsSourceDialog.vue`、`frontend/src/utils/opds-browse.ts`
- Modify: `frontend/src/router/index.ts`（`/opds-sources`，`meta: { requiresAuth: true, roles: ['admin'] }`）、`frontend/src/layouts/DefaultLayout.vue`（菜单「历史」后、「设置」前，仅管理员，图标 `IconWorldDownload`）、`frontend/src/utils/links.ts`（`GUIDES.opdsSources = { slug: 'opds-sources', title: '外部书源设置教程：用 OPDS 从别的书库导入书（以古登堡计划为例）' }`）、`frontend/src/types/index.ts`
- Test: `frontend/src/utils/opds-browse.test.ts`、`frontend/src/views/OpdsSources.test.ts`

**Interfaces:**
- Consumes: Task 1/4/5 的接口与类型（前端类型照后端 `OpdsSourceView`、`ParsedFeed`、`BookEntry`(+inLibrary/sameName)、`ImportJob` 定义）
- Produces（utils，纯函数）：
  - `pushCrumb(crumbs: Crumb[], next: Crumb): Crumb[]`、`popTo(crumbs, index): Crumb[]`（`Crumb = { title: string; url?: string; query?: string }`；同一 url 再次进入时截断到它）
  - `selectable(e: BookEntry & { inLibrary?: unknown }): boolean`（有 download 且非 inLibrary）
  - `imageProxyUrl(sourceId: string, url?: string): string | undefined`
- 页面要点：书源下拉 +「添加书源」+ 编辑 / 删除；无书源时空状态显示 Global Constraints 的文案（逐字）+ `GuideLink(GUIDES.opdsSources)`；添加弹窗同样显示该文案与指南链接，不放任何示例地址；路径导航；nav 条目列表行，book 条目封面网格（`cover`/`thumbnail` 走 `imageProxyUrl`，加载失败显示占位），左上角勾选，`inLibrary` 显示「已在书库」不可选，`sameName` 显示「书库里有同名书」可选，`unsupported` 显示原因不可选；「下一页」/「上一页」；`searchable` 时显示搜索框；底部浮动条「已选 N 本　保存到书库」；提交后每 2 秒轮询任务，显示「已完成 x / y」和结果列表（imported 可点进 `/book/:id`），结束后刷新当前页的标记；409 时直接显示正在进行的任务。窄屏：网格自适应、弹窗 `:fullscreen="isNarrow"`。

- [ ] **Step 1: 写失败测试**：utils 各函数用例；`OpdsSources.test.ts`：`it('无书源时显示不内置书源的说明和指南链接')`（文本逐字包含 Global Constraints 文案，链接 href 为 `https://easyreader.ucool.uk/guides/opds-sources`）、`it('已在书库的书不可勾选')`（mock api）。
- [ ] **Step 2: 运行确认失败**：`cd frontend && CI=1 npx vitest run src/utils/opds-browse.test.ts src/views/OpdsSources.test.ts` → FAIL
- [ ] **Step 3: 实现**
- [ ] **Step 4: 运行确认通过** → PASS；`npm run typecheck && CI=1 npm test` 全绿
- [ ] **Step 5: 本地容器实测**：`docker compose up -d --build`；添加书源指向本机自己的 OPDS（`http://localhost:3000/opds`，用户在「OPDS 访问」页开通的账号密码；容器内地址按实际网络调整），浏览 → 搜索 → 多选 2 本（书库里已有，应显示「已在书库」；需另放一本只在书源侧的书时，用第二个临时容器或改测「指纹已在书库」路径）→ 书库「来源」筛选。截图留在 `.superpowers/sdd/…/`。不访问古登堡等外部站点。
- [ ] **Step 6: Commit** `feat(opds-client): 外部书源页面`

### Task 8: 文档

**Files:**
- Modify: `README.md`（功能列表加一条 + 「外部书源」一节）、`DOCKERHUB.md`（功能列表一条）、`docs/api.md`（`/api/opds-sources` 全部接口 + `/api/library?source`、`/api/library/sources`）、`CHANGELOG.md`（`## [Unreleased]` 下「### 新增」一条）
- 官网指南不在本仓库：发版前另做（见下）。

- [ ] **Step 1: 写文档**：README / DOCKERHUB 写明只支持 OPDS 1.x、只给管理员、程序不内置书源及理由、请只添加有权使用的书源；可连接的类型只提「另一台简单书房、Calibre / Calibre-web、公版书目录」，不写第三方网址，指向官网指南 `https://easyreader.ucool.uk/guides/opds-sources`。
- [ ] **Step 2: 验证**：`grep -n "gutenberg" README.md DOCKERHUB.md docs/api.md frontend/src` 无结果（第三方网址只在官网指南）。
- [ ] **Step 3: Commit** `docs: 外部书源说明与 API 文档`

## 发版前（不在本计划的 Task 内，需用户参与）

- 官网 `easyReader-site`：新指南 `frontend/src/content/guides/opds-sources.md` + `guides.ts` 登记；以古登堡计划为例（`https://www.gutenberg.org/ebooks.opds/`），写明美国公版、个别作品在中国等地可能仍受保护、不欢迎批量抓取、以英文书为主；再讲连另一台简单书房与 Calibre-web。**古登堡曾对自动访问返回 503，地址与截图需用户用浏览器实际核对。**
- 指南上线后，应用内 `GuideLink` 才有效：先发官网，再发版。
