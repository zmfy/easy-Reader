# 离线阅读（本机缓存 + 下载整本）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 断网时能接着读：联网阅读时自动缓存后 20 章，书籍详情可「下载到本机」整本，离线进度联网后按实际阅读时间补传。

**Architecture:** 前端新增 `src/offline/` 模块，用 IndexedDB（按用户分库）存目录、章节、待补传进度和书签快照；`useReader` 改为「本机优先 → 网络 → 失败提示」并在后台预取。后端给目录接口加 `version`、新增分批取整本接口、进度接口支持 `readAt` 先后判断，并对被 AI 整理取代的书返回 `BOOK_REPLACED`。EPUB 图片由 Service Worker 运行时缓存。

**Tech Stack:** 后端 Express + better-sqlite3 + jest；前端 Vue 3 + TS + Pinia + vitest（happy-dom）+ `idb`（IndexedDB 封装）+ `fake-indexeddb`（测试）；vite-plugin-pwa / Workbox。

**Spec:** `docs/superpowers/specs/2026-12-03-offline-reading-design.md`（执行者必须同时读 spec）

## Global Constraints

- 后端命令：`cd backend && npm test -- <path>`（脚本带 `--experimental-vm-modules`，不要直接 `npx jest`）；类型检查 `npx tsc --noEmit`。
- 前端命令：`cd frontend && CI=1 npx vitest run <path>`（不加 `CI=1` 会进入 watch 不退出）；类型检查 `npx vue-tsc --noEmit`。包管理用 npm（有 package-lock.json）。
- 统一响应格式 `{ success, code, message, data }`；视图里不直接调 axios，走 `src/api/`。
- 颜色只用主题变量（`var(--accent)` 等），图标用 `@tabler/icons-vue`。
- **不破坏现有页面样式（用户明确要求）**：新增的界面元素复用现有类（`.section-card`、`.note`、`.empty-state`、`PageHeader`、`.cover-actions` 里的 `el-button` 等），不改现有组件已有的样式规则，只追加新规则；不得让已调好的布局变形——尤其是 1.10.3 刚修好的书籍详情手机布局（封面右侧按钮区高度不超过封面、管理按钮一行等分、页头按钮行）。每个改界面的任务都要在 **390px 手机** 和 **1280px 电脑** 两个宽度下截图，和改动前对比，确认无关区域没有变化。
- 自动预取：当前章之后 **20** 章，并发 **1**（顺序），任一章失败即停止本轮。
- 整本下载每批 **100** 章（后端 `count` 上限 100）。
- 自动缓存（`mode: 'auto'`）的书最多保留 **30** 本，超出按 `lastReadAt` 淘汰最旧的 `auto` 书；`mode: 'full'` 不淘汰。
- 进度 `readAt` 时钟容忍：比服务器当前时间晚 **5 分钟**以内照用，超出按服务器当前时间。
- IndexedDB 库名：`easyreader-offline-<userId>`；SW 图片缓存名：`reader-assets`。
- 新错误码：`BOOK_REPLACED`（HTTP 409，`data: { replacedBy }`）。
- 范围：TXT / EPUB / UMD；PDF 不提供离线（不显示下载按钮、不预取）。
- 学习版（study）稍后合并：阅读器侧改动集中在 composable / `src/offline/`，少动 `Reader.vue` 模板。

## Review Focus

1. **离线读完联网，access token 已过期**：补传进度遇到 401 → 刷新后重试成功，outbox 不丢；refresh 也被拒才跳登录且**不删离线库**。→ Task 4 测试「401 后 outbox 保留」。
2. **快速连续切章 + 本机命中**：本机读取是异步的，旧请求结果不能覆盖新章节（现有 `chapterRequestSeq` 语义要保留）。→ Task 5 测试「连续 loadChapter 只采用最后一次」。
3. **预取与当前阅读并发**：预取进行中用户跳到远处章节，旧一轮预取应停止并按新位置重新开始，不重复写入。→ Task 5 测试「切章后旧预取轮次作废」。
4. **下载途中切换页面 / 再次点击**：同一本书不能同时跑两个下载任务；离开详情页后回来能看到正确进度。→ Task 6 测试「同书重复 start 复用同一任务」。
5. **存储配额不足（QuotaExceededError）**：写入章节失败时下载转为暂停并提示空间不足，阅读不崩。→ Task 6 测试「写入抛 QuotaExceededError → status 'paused' + error 'quota'」。

---

## File Structure

后端
- `backend/src/utils/response.ts` — `errorResponse` 增加可选 `data` 参数。
- `backend/src/services/reader-content.ts`（新建）— 单章内容取得 + EPUB 资源改写 + 净化（单章接口与整本接口共用）、`bookVersion(filePath)`、`replacedBy(book)`。
- `backend/src/routes/reader.ts` — chapters 加 `version` 与取代检查；新增 `GET /:bookId/offline`；progress 支持 `readAt` 与取代检查。
- `backend/tests/routes/reader-offline.test.ts`（新建）。

前端
- `frontend/src/offline/db.ts` — IndexedDB 分库、增删查、淘汰、按用户删库、`currentUserId()`。
- `frontend/src/offline/outbox.ts` — 待补传进度：入队、补传、stale / 取代 / 404 处理、触发时机。
- `frontend/src/offline/download.ts` — 整本下载任务（批次、续传、暂停、版本变化、配额、图片预取、持久存储）。
- `frontend/src/offline/prefetch.ts` — 自动预取轮次。
- `frontend/src/offline/errors.ts` — 识别 `BOOK_REPLACED` / 404 / 网络失败。
- `frontend/src/api/reader.ts` — `getOfflineBatch`、`saveProgress*` 带 `readAt`、类型。
- `frontend/src/composables/useReader.ts` — 本机优先取数、版本作废、预取、进度选择、书签快照、`offlineNotice`。
- `frontend/src/components/OfflineDownloadButton.vue`（新建）— 详情页下载按钮。
- `frontend/src/views/OfflineDownloads.vue`（新建）— 离线下载管理页；路由 `/offline`。
- `frontend/src/views/Reader.vue`、`BookDetail.vue`、`Bookshelf.vue`、`ContinueReading.vue`、`layouts/DefaultLayout.vue`、`router/index.ts`、`stores/auth.ts`、`main.ts`、`pwa/workbox-options.ts` — 接线。

---

### Task 1: 后端——共用取内容、目录 version、分批取整本接口、BOOK_REPLACED

**Files:**
- Modify: `backend/src/utils/response.ts:40`
- Create: `backend/src/services/reader-content.ts`
- Modify: `backend/src/routes/reader.ts`（chapters 65-102、chapter 168-203，新增 offline 路由放在 chapter 路由后）
- Test: `backend/tests/routes/reader-offline.test.ts`

**Interfaces:**
- Produces:
  - `errorResponse(res, statusCode, code, message, data?: unknown): void` — 有 `data` 时放进响应体 `data` 字段。
  - `getSafeChapterContent(book: Book, index: number): Promise<string>` — 现单章接口里「插件取内容 → EPUB `rewriteEpubAssetUrls` → `purify.sanitize`」原样搬过来。
  - `bookVersion(filePath: string): string` — `fs.statSync` 的 `` `${Math.floor(mtimeMs)}:${size}` ``。
  - `replacedBy(book: Book): string | null` — `book.status === 'duplicate'` 且 `duplicate_of` 指向的书存在时返回其 id，否则 null。
  - `GET /api/reader/:bookId/chapters` → `data` 增加 `version: string`（PDF 原生模式 `chapters: []` 时也给）。
  - `GET /api/reader/:bookId/offline?from=<int ≥0>&count=<1..100，默认 100>` → `{ version, total, chapters: Array<{ index, content }> }`；`from ≥ total` 返回空数组。
  - 被取代的书：chapters / offline 返回 409 `{ code: 'BOOK_REPLACED', data: { replacedBy } }`。

- [ ] **Step 1: 写失败测试** `reader-offline.test.ts`（照 `reader-damaged.test.ts` 的搭法：临时 DATA/BOOKS 目录、mock authMiddleware 为 `u1`、真实 TXT 文件）。准备 `t1`（normal TXT，3 章，内容含「第一章 / 第二章 / 第三章」）、`p1`（pdf）、`old`（status `duplicate`，`duplicate_of='t1'`）、`gone`（status `duplicate`，`duplicate_of='nope'`）。

```ts
it('chapters 返回 version，文件改动后 version 变化', async () => {
  const v1 = (await (await fetch(`${base}/reader/t1/chapters`)).json()).data.version
  expect(v1).toMatch(/^\d+:\d+$/)
  fs.appendFileSync(TXT_PATH, '\n补一行')
  const v2 = (await (await fetch(`${base}/reader/t1/chapters`)).json()).data.version
  expect(v2).not.toBe(v1)
})
it('offline 分批返回章节，内容与单章接口一致', async () => {
  const r = (await (await fetch(`${base}/reader/t1/offline?from=1&count=2`)).json()).data
  expect(r.total).toBe(3)
  expect(r.chapters.map((c: { index: number }) => c.index)).toEqual([1, 2])
  const single = (await (await fetch(`${base}/reader/t1/chapter/1`)).json()).data.content
  expect(r.chapters[0].content).toBe(single)
  expect(r.version).toMatch(/^\d+:\d+$/)
})
it('offline count 超过 100 → 422；from 越界 → 空数组', async () => {
  expect((await fetch(`${base}/reader/t1/offline?from=0&count=101`)).status).toBe(422)
  expect((await (await fetch(`${base}/reader/t1/offline?from=9`)).json()).data.chapters).toEqual([])
})
it('PDF 请求 offline → 409', async () => {
  expect((await fetch(`${base}/reader/p1/offline`)).status).toBe(409)
})
it('被取代的书：chapters / offline → 409 BOOK_REPLACED 带 replacedBy', async () => {
  for (const url of ['/reader/old/chapters', '/reader/old/offline']) {
    const res = await fetch(base + url)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'BOOK_REPLACED', data: { replacedBy: 't1' } })
  }
})
it('duplicate 但取代者不存在 → 照常可读（不报 BOOK_REPLACED）', async () => {
  expect((await fetch(`${base}/reader/gone/chapters`)).status).toBe(200)
})
```

- [ ] **Step 2: 运行确认失败** — `cd backend && npm test -- tests/routes/reader-offline.test.ts`，预期 version / offline 相关断言失败（404 或 undefined）。
- [ ] **Step 3: 实现** `reader-content.ts` 三个函数与 `errorResponse` 的 `data` 参数；单章接口改为调 `getSafeChapterContent`（`format=blocks` 分支不变）；chapters 接口在 `findReadableBook` 后、damaged 判断前做 `replacedBy` 检查，响应加 `version: bookVersion(book.file_path)`；新增 offline 路由（authMiddleware；zod 校验 `from`/`count`；PDF 一律 409 `BUSINESS_CONFLICT`「PDF 暂不支持离线阅读」；damaged 同 chapters 的 409；按顺序逐章 `getSafeChapterContent`，`total` 取插件 `getChapters().length`）。
- [ ] **Step 4: 运行确认通过** — 同上命令全绿；再跑 `npm test -- tests/routes/reader-damaged.test.ts tests/routes/organize.test.ts tests/routes/restore-original.test.ts` 不回归。
- [ ] **Step 5: 提交** — `git commit -m "feat(reader): 目录返回 version、新增分批取整本 offline 接口、被取代的书返回 BOOK_REPLACED"`

---

### Task 2: 后端——进度 readAt 先后判断

**Files:**
- Modify: `backend/src/routes/reader.ts:224-260`（POST progress）
- Test: `backend/tests/routes/reader-offline.test.ts`

**Interfaces:**
- Consumes: Task 1 `replacedBy(book)`、`errorResponse(..., data)`。
- Produces: `POST /api/reader/:bookId/progress` body 新增可选 `readAt: string`（ISO 8601）。
  - 写入时 `updated_at` = `readAt` 截断到「服务器现在 + 5 分钟」以内，再转成 SQLite 格式 `YYYY-MM-DD HH:MM:SS`（UTC）；无 `readAt` 时保持 `CURRENT_TIMESTAMP`。
  - 已有记录且 `readAt` 早于现有 `updated_at` → 不写入，返回现有进度并在 `data` 上加 `stale: true`（`shelf.last_read_at` 也不更新）。
  - 被取代的书 → 409 `BOOK_REPLACED`，不写入。

- [ ] **Step 1: 写失败测试**

```ts
it('readAt 早于服务器记录 → 不覆盖并返回 stale', async () => {
  await post('/reader/t1/progress', { chapterIndex: 10, scrollTop: 0, readAt: '2026-12-03T10:00:00Z' })
  const r = await (await post('/reader/t1/progress', { chapterIndex: 5, scrollTop: 0, readAt: '2026-12-03T09:00:00Z' })).json()
  expect(r.data).toMatchObject({ stale: true, chapter_index: 10 })
})
it('readAt 晚于服务器记录 → 覆盖，updated_at 写 readAt', async () => {
  await post('/reader/t1/progress', { chapterIndex: 5, scrollTop: 0, readAt: '2026-12-03T09:00:00Z' })
  const r = await (await post('/reader/t1/progress', { chapterIndex: 8, scrollTop: 0, readAt: '2026-12-03T09:30:00Z' })).json()
  expect(r.data).toMatchObject({ chapter_index: 8, updated_at: '2026-12-03 09:30:00' })
  expect(r.data.stale).toBeUndefined()
})
it('readAt 超前服务器 5 分钟以上 → 按服务器当前时间写入', async () => {
  const future = new Date(Date.now() + 3600_000).toISOString()
  const r = await (await post('/reader/t1/progress', { chapterIndex: 1, scrollTop: 0, readAt: future })).json()
  expect(Date.parse(r.data.updated_at.replace(' ', 'T') + 'Z')).toBeLessThanOrEqual(Date.now() + 5 * 60_000)
})
it('不带 readAt 保持旧行为', async () => {
  const r = await (await post('/reader/t1/progress', { chapterIndex: 2, scrollTop: 0 })).json()
  expect(r.data.chapter_index).toBe(2)
})
it('被取代的书写进度 → 409 BOOK_REPLACED 且不写入', async () => {
  const res = await post('/reader/old/progress', { chapterIndex: 3, scrollTop: 0 })
  expect(res.status).toBe(409)
  expect(getDb().prepare("SELECT 1 FROM reading_progress WHERE book_id = 'old'").get()).toBeUndefined()
})
it('readAt 不是合法时间 → 422', async () => {
  expect((await post('/reader/t1/progress', { chapterIndex: 1, scrollTop: 0, readAt: 'abc' })).status).toBe(422)
})
```

（`post` 为测试内 helper：`fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })`；`beforeEach` 清 `reading_progress`。）

- [ ] **Step 2: 运行确认失败** — `npm test -- tests/routes/reader-offline.test.ts`。
- [ ] **Step 3: 实现** — zod 加 `readAt: z.string().datetime({ offset: true }).optional()`；取代检查放在「书存在」检查之后；比较用 `Date.parse(existing.updated_at.replace(' ', 'T') + 'Z')`。
- [ ] **Step 4: 运行确认通过** — 同上；再跑 `npx tsc --noEmit` 和全量 `npm test`。
- [ ] **Step 5: 提交** — `git commit -m "feat(reader): 进度支持 readAt，早于服务器记录的离线进度不覆盖"`

---

### Task 3: 前端——本机存储模块

**Files:**
- Modify: `frontend/package.json`（dependencies 加 `idb`，devDependencies 加 `fake-indexeddb`；`npm install idb fake-indexeddb -D` 注意 idb 进 dependencies）
- Create: `frontend/src/offline/db.ts`
- Test: `frontend/src/offline/db.test.ts`（文件首行 `import 'fake-indexeddb/auto'`）

**Interfaces:**
- Produces（全部从 `@/offline/db` 导出）：

```ts
export interface OfflineBook {
  bookId: string; title: string; author?: string; format: string
  version: string; chapters: Chapter[]; totalChapters: number
  downloadedChapters: number; bytes: number
  mode: 'auto' | 'full'
  fullStatus?: 'downloading' | 'paused' | 'done' | 'outdated'
  lastReadAt: number   // Date.now()
}
export interface OutboxEntry {
  bookId: string; chapterIndex: number; chapterTitle: string; scrollTop: number
  paragraphIndex: number; paragraphOffset: number; readAt: string  // ISO
}
export function currentUserId(): string | null          // 解 localStorage accessToken 的 JWT payload.userId，无 / 解析失败 → null
export function openOfflineDb(userId?: string): Promise<IDBPDatabase<OfflineSchema> | null>  // 无 userId → null；按 userId 缓存连接
export function getBook(bookId: string): Promise<OfflineBook | undefined>
export function putBook(book: OfflineBook): Promise<void>
export function listBooks(): Promise<OfflineBook[]>     // 按 lastReadAt 降序
export function getChapter(bookId: string, index: number): Promise<string | undefined>
export function putChapter(bookId: string, index: number, content: string): Promise<void>  // 同时累加 books 的 bytes / downloadedChapters（覆盖同章不重复累加）
export function hasChapter(bookId: string, index: number): Promise<boolean>
export function cachedIndexes(bookId: string): Promise<Set<number>>
export function deleteBookData(bookId: string): Promise<void>   // books 记录 + 全部章节 + outbox + 书签快照
export function evictAutoBooks(max = 30): Promise<string[]>     // 返回被淘汰的 bookId
export function putOutbox(e: OutboxEntry): Promise<void>        // 每书一条，覆盖
export function listOutbox(): Promise<OutboxEntry[]>
export function deleteOutbox(bookId: string, readAt?: string): Promise<void>  // 给 readAt 时只在记录的 readAt 相同时删（避免删掉更晚写入的）
export function putBookmarksSnapshot(bookId: string, list: Bookmark[]): Promise<void>
export function getBookmarksSnapshot(bookId: string): Promise<Bookmark[] | undefined>
export function deleteUserDb(userId: string): Promise<void>     // 关闭连接后 deleteDB
```

章节字节数用 `new Blob([content]).size`。object stores：`books`（keyPath `bookId`）、`chapters`（keyPath `['bookId','index']`，索引 `bookId`）、`outbox`（keyPath `bookId`）、`bookmarks`（keyPath `bookId`）。

- [ ] **Step 1: 写失败测试**

```ts
it('按用户分库：A 的数据 B 看不到', async () => { /* 设 accessToken 为 userId=A 的假 JWT → putBook；换成 B → listBooks() 为空 */ })
it('putChapter 累加 bytes / downloadedChapters，覆盖同章不重复累加', async () => {
  await putBook(book({ bookId: 'b1' })); await putChapter('b1', 0, '你好'); await putChapter('b1', 0, '你好')
  expect((await getBook('b1'))!.downloadedChapters).toBe(1)
  expect((await getBook('b1'))!.bytes).toBe(6)
})
it('evictAutoBooks 只淘汰最旧的 auto，不动 full', async () => {
  // 31 本 auto（lastReadAt 1..31）+ 1 本 full（lastReadAt 0）
  expect(await evictAutoBooks(30)).toEqual(['auto-1'])
  expect(await getBook('full-0')).toBeDefined()
})
it('deleteBookData 清掉书、章节、outbox、书签快照', async () => { /* ... 全部 undefined / 空 */ })
it('deleteOutbox 带 readAt 时只删相同 readAt 的记录', async () => {
  await putOutbox(entry({ bookId: 'b1', readAt: 'T2' })); await deleteOutbox('b1', 'T1')
  expect(await listOutbox()).toHaveLength(1)
})
it('无登录 token 时 openOfflineDb 返回 null，读写函数安全地什么都不做', async () => {
  localStorage.removeItem('accessToken'); expect(await getBook('x')).toBeUndefined()
})
it('deleteUserDb 后该用户数据为空', async () => { /* ... */ })
```

- [ ] **Step 2: 运行确认失败** — `cd frontend && CI=1 npx vitest run src/offline/db.test.ts`。
- [ ] **Step 3: 实现** `db.ts`（`idb` 的 `openDB` / `deleteDB`；`currentUserId` 用 `atob` 解 payload，与 `stores/auth.ts` 的 `jwtExpiry` 同法）。
- [ ] **Step 4: 运行确认通过** — 同上 + `npx vue-tsc --noEmit`。
- [ ] **Step 5: 提交** — `git commit -m "feat(offline): IndexedDB 本机存储模块（按用户分库）"`

---

### Task 4: 前端——离线进度补传（outbox）

**Files:**
- Create: `frontend/src/offline/errors.ts`、`frontend/src/offline/outbox.ts`
- Modify: `frontend/src/api/reader.ts`：签名改为 `saveProgress(bookId: string, chapterIndex: number, chapterTitle: string, scrollTop: number, anchor: ReadingAnchor | undefined, readAt: string)`、`saveProgressOnHide(bookId, chapterIndex, chapterTitle, scrollTop, anchor: ReadingAnchor, readAt: string)`，`readAt` 放进请求体；类型 `ReadingProgress` 加 `stale?: boolean`
- Modify: `frontend/src/main.ts`（启动后 `initOutboxSync()`）
- Test: `frontend/src/offline/outbox.test.ts`、`frontend/src/offline/errors.test.ts`

**Interfaces:**
- Consumes: Task 3 `putOutbox / listOutbox / deleteOutbox / deleteBookData`。
- Produces:

```ts
// errors.ts
export function bookReplacedBy(err: unknown): string | null   // 409 且 code === 'BOOK_REPLACED' → data.replacedBy
export function isBookGone(err: unknown): boolean              // 404 RESOURCE_NOT_FOUND
export { isNetworkFailure } from '@/utils/network-status'
// outbox.ts
export type SaveResult = 'saved' | 'stale' | 'queued' | 'replaced' | 'gone'
export function saveProgressWithOutbox(bookId: string, p: Omit<OutboxEntry, 'bookId' | 'readAt'>, opts?: { onHide?: boolean }): Promise<SaveResult>
export function flushOutbox(): Promise<void>     // 逐条补传；成功 / stale → deleteOutbox(bookId, readAt)；replaced / gone → deleteBookData；网络失败 → 停止本轮保留
export function initOutboxSync(): void           // window 'online' 事件、reportNetworkOk 恢复（watch serverUnreachable 由 true→false）时调用 flushOutbox；启动时调用一次
```

`saveProgressWithOutbox` 流程：生成 `readAt = new Date().toISOString()` → **先** `putOutbox` → 发请求（`onHide` 用 keepalive 版，不等结果、保留 outbox 由下次 flush 处理）→ 成功（含 stale）`deleteOutbox(bookId, readAt)`；网络失败保留并返回 `'queued'`；其它错误（如 401 刷新失败）保留 outbox 并抛出。

- [ ] **Step 1: 写失败测试**（`vi.mock('@/api/reader')`，`fake-indexeddb/auto`）

```ts
it('联网保存成功 → outbox 清空，请求带 readAt', async () => { /* saveProgress mock resolve → listOutbox() 为空；expect(saveProgress).toHaveBeenCalledWith('b1', 3, '', 0, expect.anything(), expect.stringMatching(/T.*Z$/)) */ })
it('断网 → 返回 queued，outbox 保留一条', async () => { /* mock reject ERR_NETWORK */ })
it('同书多次断网保存只保留最新一条', async () => {})
it('flushOutbox：stale 也删除 outbox', async () => { /* mock resolve { data: { data: { stale: true } } } */ })
it('flushOutbox：BOOK_REPLACED / 404 → deleteBookData', async () => {})
it('flushOutbox：网络失败停止本轮，后续条目不发送', async () => {})
it('401 后刷新也失败 → outbox 保留（不丢进度）', async () => { /* mock reject response.status 401 → 抛出，listOutbox() 仍有一条 */ })
it('onHide 保存：不等待结果，outbox 保留到下次 flush', async () => {})
```

- [ ] **Step 2: 运行确认失败** — `CI=1 npx vitest run src/offline/outbox.test.ts src/offline/errors.test.ts`。
- [ ] **Step 3: 实现** `errors.ts`、`outbox.ts`、`api/reader.ts` 参数；`main.ts` 在 `app.mount` 后调用 `initOutboxSync()`。
- [ ] **Step 4: 运行确认通过** — 同上 + `npx vue-tsc --noEmit`（`api/reader.ts` 改签名后旧调用点会报错，暂时让 `useReader` 传 `new Date().toISOString()` 编译通过，Task 5 再统一走 outbox）。
- [ ] **Step 5: 提交** — `git commit -m "feat(offline): 离线进度先存本机、联网补传（readAt 先后判断）"`

---

### Task 5: 前端——阅读器本机优先取数、版本作废、自动预取

**Files:**
- Create: `frontend/src/offline/prefetch.ts`
- Modify: `frontend/src/composables/useReader.ts`
- Modify: `frontend/src/views/Reader.vue`（只加：`offlineNotice` 提示条；离线时听书 / 问书 / 前情提要 / 加书签 / 目录整理入口提示「需要联网」）
- Test: `frontend/src/composables/useReader.test.ts`（新建）、`frontend/src/offline/prefetch.test.ts`

**Interfaces:**
- Consumes: Task 3 存储函数、Task 4 `saveProgressWithOutbox` / `bookReplacedBy` / `isBookGone` / `isNetworkFailure`、Task 1 接口的 `version`。
- Produces:

```ts
// prefetch.ts
export function prefetchAfter(bookId: string, fromIndex: number, total: number, fetcher: (i: number) => Promise<string>): void
// 新一轮调用使旧一轮作废（模块内轮次号）；顺序取 fromIndex+1..fromIndex+20 中本机缺失的章节；失败即停；
// 用 requestIdleCallback（无则 setTimeout 300ms）启动；PDF 不调用
export function cancelPrefetch(): void
// useReader 新增返回
offlineNotice: Ref<null | { kind: 'not-downloaded' | 'chapter-missing' | 'replaced' | 'gone' | 'outdated'; replacedBy?: string }>
isOfflineMode: Ref<boolean>   // 本次打开用的是本机目录（网络失败回退）
```

行为（对照 spec 5.2 / 5.3 / 5.7 / 5.10）：
- `loadChapters()`：联网成功 → 与本机 `version` 比较，不同则 `deleteBookData` 后重建（原 `mode==='full'` 的重建为 `mode:'full', fullStatus:'outdated', downloadedChapters:0`，并设 `offlineNotice='outdated'`）；写入 / 更新 `OfflineBook`（新书 `mode:'auto'`），更新 `lastReadAt`，随后 `evictAutoBooks()`。网络失败 → 用本机 `chapters`，`isOfflineMode=true`；本机没有 → `offlineNotice='not-downloaded'`，`loadError` 写「这本书还没有下载，需要联网」。`BOOK_REPLACED` / 404 → `deleteBookData` + 对应 `offlineNotice`。PDF 不写本机。
- `loadChapter / fetchChapterContent`：先 `getChapter`，命中直接用；否则请求并 `putChapter`。网络失败且本机无 → `offlineNotice='chapter-missing'`，`loadError` 写「本章还没缓存，联网后再看」。保留 `chapterRequestSeq` 防旧结果覆盖。章节加载成功后（非 PDF）调用 `prefetchAfter`。
- `loadProgress()`：联网取服务器进度；与本机 outbox 中该书记录比较（`readAt` vs 服务器 `updatedAt`），取较新的。网络失败 → 用 outbox 记录，否则 `{ chapterIndex: 0 }`。
- `saveProgress / saveProgressOnHide / prevChapter / nextChapter` 的保存都改走 `saveProgressWithOutbox`；返回 `'replaced' | 'gone'` 时设置对应 `offlineNotice`。
- `loadBookmarks()`：联网成功写快照；网络失败读快照。`addBookmark` 网络失败 → `ElMessage.warning('需要联网才能添加书签')`。

- [ ] **Step 1: 写失败测试**（mock `@/api/reader`，`fake-indexeddb/auto`，设好假 JWT）

```ts
it('章节本机命中时不发请求', async () => {})
it('本机未命中 → 请求并写入本机', async () => {})
it('断网 + 本机有目录和章节 → 正常打开，isOfflineMode 为 true', async () => {})
it('断网 + 本机没有这本书 → offlineNotice not-downloaded', async () => {})
it('断网 + 本章未缓存 → offlineNotice chapter-missing', async () => {})
it('version 变化 → 旧章节全部删除；原 full 书标为 outdated', async () => {})
it('chapters 返回 BOOK_REPLACED → 删除本机数据，offlineNotice replaced 带 replacedBy', async () => {})
it('连续 loadChapter(5)、loadChapter(6)（本机命中但异步）只采用 6', async () => {})
it('loadProgress：outbox 比服务器新 → 用 outbox', async () => {})
it('断网加书签 → 提示需要联网，不抛异常', async () => {})
// prefetch.test.ts
it('预取 fromIndex 之后 20 章中缺失的，顺序执行', async () => {})
it('某章失败 → 停止本轮', async () => {})
it('新一轮开始后旧一轮不再继续写入', async () => {})
it('不超出 total', async () => {})
```

- [ ] **Step 2: 运行确认失败** — `CI=1 npx vitest run src/composables/useReader.test.ts src/offline/prefetch.test.ts`。
- [ ] **Step 3: 实现** `prefetch.ts` 与 `useReader.ts` 改动（提示条复用 `.note` / `.note--warning` 的视觉，放在纸张内章节标题上方，不改顶栏、底栏、侧边工具栏的现有样式）；`Reader.vue` 增加提示条（`offlineNotice` 为 `replaced` 时按钮「打开新版」跳 `/reader/<replacedBy>`；`outdated` 时「书已更新，可在书籍详情重新下载」）与离线入口拦截（用 `serverUnreachable || isOfflineMode` 判断）。瀑布流 `initWaterfall` 走 `reader.fetchChapterContent`，无需另改。
- [ ] **Step 4: 运行确认通过** — 同上 + 全量 `CI=1 npx vitest run` + `npx vue-tsc --noEmit`；起开发服务在 390px / 1280px 截图阅读器，确认未离线时界面与改动前一致。
- [ ] **Step 5: 提交** — `git commit -m "feat(offline): 阅读器本机优先取章、版本变化作废缓存、自动预取后 20 章"`

---

### Task 6: 前端——下载整本 + 详情页按钮 + 图片缓存

**Files:**
- Create: `frontend/src/offline/download.ts`、`frontend/src/components/OfflineDownloadButton.vue`
- Modify: `frontend/src/api/reader.ts`（`getOfflineBatch`）、`frontend/src/views/BookDetail.vue`（封面按钮区「加入书架」之后放 `<OfflineDownloadButton>`，非 PDF 才显示）、`frontend/src/pwa/workbox-options.ts`
- Test: `frontend/src/offline/download.test.ts`、`frontend/src/pwa/workbox-options.test.ts`（若已有同名测试则追加）

**Interfaces:**
- Consumes: Task 3 存储函数；Task 1 offline 接口。
- Produces:

```ts
// api/reader.ts
getOfflineBatch: (bookId: string, from: number, count: number) =>
  http.get<ApiResponse<{ version: string; total: number; chapters: Array<{ index: number; content: string }> }>>(`/reader/${bookId}/offline`, { params: { from, count }, timeout: 120000 })
// download.ts
export interface DownloadState { bookId: string; status: 'idle' | 'downloading' | 'paused' | 'done' | 'outdated'; done: number; total: number; bytes: number; error?: 'network' | 'quota' | 'replaced' | 'gone' | 'version-changed' }
export function useDownload(bookId: string): { state: Ref<DownloadState>; start(): Promise<void>; pause(): void; remove(): Promise<void>; refresh(): Promise<void> }
```

规则：
- 模块级 `Map<bookId, task>`：同一本书只有一个任务，多次 `useDownload(bookId)` 共享同一个响应式 state（离开页面再回来能看到进度）。
- `start()`：先用 `getChapters` 拿目录和 version 建 / 更新 `OfflineBook`（`mode:'full', fullStatus:'downloading'`）；从第一个缺失章节开始按 100 章一批请求；每章 `putChapter`；批次 `version` 与本机不同 → 停止，`error:'version-changed'`，`status:'outdated'`；网络失败 → `status:'paused', error:'network'`；`putChapter` 抛 `QuotaExceededError` → `status:'paused', error:'quota'`；`BOOK_REPLACED` / 404 → `deleteBookData`，`error` 对应值。
- 每批写入后，用正则取出本批内容里 `/api/reader/<bookId>/asset/` 开头的图片地址，`fetch(url)`（并发 4，失败忽略）让 SW 缓存。
- 全部完成：`fullStatus:'done'`，调用 `navigator.storage?.persist?.()`。
- `remove()`：`deleteBookData(bookId)`，state 回 `idle`。

`OfflineDownloadButton.vue` 文案（spec 5.5）：未下载「下载到本机」；下载中「已下载 640 / 1324 章」+ 暂停；已暂停「继续下载（640 / 1324）」，`quota` 时附「手机存储空间不足」、`network` 时附「网络中断」；完成「已下载 · 13.2 MB」，点开 `ElMessageBox.confirm` 删除；`outdated`「书已更新，重新下载」。组件根元素就是一个 `el-button`（不要外包 div，暂停 / 删除用点击后的确认框或同一按钮切换），样式与相邻按钮一致；图标 `IconDownload` / `IconCircleCheck`。

**封面按钮区布局（关键，勿破坏）**：
- 电脑宽度：照现状纵向排列，下载按钮在「加入书架」之后，宽度 100%。
- 手机（`@media (max-width: 640px)`）：封面右侧按钮区高度不能超过封面（学习版已有三行：继续阅读 / 学习导图｜笔记整理 / 加入书架）。所以「加入书架」和下载按钮**并排各占半宽**，按钮区行数不增加。实现：给这两个按钮加类 `half-btn`；main 的手机规则 `.cover-section .cover-actions` 改为与学习版相同的两列 grid（`grid-template-columns: repeat(2, minmax(0, 1fr))`，`> .el-button { grid-column: 1 / -1 }`，`> .half-btn { grid-column: auto; padding-left: 6px; padding-right: 6px }`），这样 main 的视觉仍是「继续阅读」整行 + 一行两个半宽按钮。合并到学习版时保留学习版规则，在其 `.study-btn` 选择器旁加上 `.half-btn`。PDF 书不显示下载按钮时，「加入书架」恢复整行（用 `:only-child` 不可靠，改为模板里 PDF 时不加 `half-btn` 类）。
- 手机半宽放不下长文案：组件接收 `compact` 判断（`window.matchMedia('(max-width: 640px)')`，监听变化），手机文案分别为「下载」「640/1324」「继续下载」「已下载」「需重新下载」，完整文案放 `title`。≤360px 时与学习版一样隐藏按钮图标。
- 验证：main 和学习版各在 390px / 360px / 1280px 截图，按钮区底边与封面底边对齐、没有新增行、文字不被截断。

workbox：`runtimeCaching` 增加 `{ urlPattern: ({ url }) => /^\/api\/reader\/[^/]+\/asset\//.test(url.pathname), handler: 'CacheFirst', options: { cacheName: 'reader-assets', expiration: { maxEntries: 5000 }, cacheableResponse: { statuses: [200] } } }`，并更新文件顶部注释。

- [ ] **Step 1: 写失败测试**

```ts
it('从第一个缺失章节开始按 100 章一批下载，完成后 status done', async () => { /* total 250，本机已有 0..49 → getOfflineBatch 只被调用两次：(b, 50, 100)、(b, 150, 100)；最后 state 为 { status: 'done', done: 250, total: 250 } */ })
it('网络中断 → paused/network，再次 start 从缺失处继续', async () => {})
it('批次 version 与本机不同 → outdated/version-changed', async () => {})
it('写入抛 QuotaExceededError → paused/quota', async () => {})
it('同书重复 start 复用同一任务（getOfflineBatch 调用次数不翻倍）', async () => {})
it('BOOK_REPLACED → 删除本机数据并报 replaced', async () => {})
it('完成后调用 navigator.storage.persist', async () => {})
it('预取本批内容中的 EPUB 图片地址', async () => {})
// workbox-options.test.ts
it('asset 地址走 reader-assets CacheFirst，其它 /api 不缓存', () => {})
```

- [ ] **Step 2: 运行确认失败** — `CI=1 npx vitest run src/offline/download.test.ts src/pwa/workbox-options.test.ts`。
- [ ] **Step 3: 实现** `download.ts`、`getOfflineBatch`、`OfflineDownloadButton.vue`、BookDetail 接入、workbox 配置。
- [ ] **Step 4: 运行确认通过** — 同上 + `npx vue-tsc --noEmit`；按上面「封面按钮区布局」的验证项截图（main 与学习版合并预览可用 `git worktree` 临时检出 study 合并后再看）。
- [ ] **Step 5: 提交** — `git commit -m "feat(offline): 书籍详情「下载到本机」整本分批下载，EPUB 图片离线缓存"`

---

### Task 7: 前端——离线下载管理页 + 退出登录清理

**Files:**
- Create: `frontend/src/views/OfflineDownloads.vue`
- Modify: `frontend/src/router/index.ts`（`/offline`，`meta: { requiresAuth: true }`，所有用户）、`frontend/src/layouts/DefaultLayout.vue`（`navItems` 在「历史」后加 `{ path: '/offline', label: '离线下载', icon: IconDownload }`）、`frontend/src/stores/auth.ts`（`logout`）
- Test: `frontend/src/stores/auth.test.ts`（若不存在则新建）、`frontend/src/views/OfflineDownloads.test.ts`

**Interfaces:**
- Consumes: Task 3 `listBooks / deleteBookData / deleteUserDb / currentUserId`、Task 4 `flushOutbox`、Task 6 `useDownload`。
- Produces: `logout()` 新流程：`userId = currentUserId()` → `await Promise.race([flushOutbox(), timeout(3000)])` → 原有 `authApi.logout()` + `clearTokens()` → `deleteUserDb(userId)` → `caches?.delete('reader-assets')`。**被动失效（`api/http.ts` 的 `redirectToLogin`、`tryRefresh` 的 `clearTokens`）不删库**——不改那两处。

管理页（使用 `PageHeader` title「离线下载」、`.page.page--narrow`、`.section-card`）：
- 「已下载」分组：`mode==='full'` 的书：书名、状态（下载中 x/y、已暂停、已完成、书已更新）、占用（MB，1 位小数）、「删除」。
- 「自动缓存」分组：`mode==='auto'`：书名、已缓存章节数、占用、「删除」；分组标题旁「清空自动缓存」。
- 底部：「本机共占用约 X MB」（`navigator.storage.estimate().usage`，不支持则用各书 bytes 之和）。
- 空状态用 `.empty-state`：「还没有离线的书。打开书籍详情，点「下载到本机」」。
- 点书名进 `/reader/:bookId`。

- [ ] **Step 1: 写失败测试**

```ts
it('logout：先补传 outbox，再删当前用户离线库和 reader-assets 缓存', async () => {})
it('logout：补传超过 3 秒不阻塞退出', async () => {})
it('管理页按 full / auto 分组列出并显示占用', async () => {})
it('删除单本后列表刷新', async () => {})
it('清空自动缓存只删 auto 书', async () => {})
```

- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**。
- [ ] **Step 4: 运行确认通过** — + `npx vue-tsc --noEmit`；390px / 1280px 截图管理页与侧栏导航，确认侧栏其它项排列不变。
- [ ] **Step 5: 提交** — `git commit -m "feat(offline): 离线下载管理页；主动退出登录清除本机离线数据"`

---

### Task 8: 前端——断网启动与书架

**Files:**
- Modify: `frontend/src/views/ContinueReading.vue`、`frontend/src/views/Bookshelf.vue`、`frontend/src/stores/auth.ts`（`fetchMe` 缓存用户）、`frontend/src/router/index.ts`（守卫）
- Test: `frontend/src/views/ContinueReading.test.ts`（已有，追加）、`frontend/src/views/Bookshelf.test.ts`（新建或追加）、`frontend/src/router/guard.test.ts`（若无则新建，测守卫函数——必要时把守卫逻辑抽成可测试的函数）

**Interfaces:**
- Consumes: Task 3 `listBooks / currentUserId`。
- Produces / 行为：
  - `fetchMe` 成功时把 `user` 存 `localStorage.cachedUser`；网络失败时若 `cachedUser.id === currentUserId()` 则用它（布局显示昵称、`isAdmin` 判断照常）。`clearTokens` 时删 `cachedUser`。
  - 守卫：`!isLoggedIn` 且 `tryRefresh` 失败、失败原因是网络（新增 `authStore.lastRefreshNetworkFailure` 标志，由 `tryRefresh` 在 `!isAuthRejection(err)` 时置 true），并且目标是 `/reader/*`、`/continue`、`/shelf`、`/offline`，并且 `localStorage.refreshToken` 仍在 → 放行；否则照旧跳登录。
  - `ContinueReading`：`lastRead` 网络失败 → `listBooks()[0]` 存在则 `router.replace('/reader/' + id)`，否则 `/shelf`。联网时行为不变（进 `/book/:id`）。
  - `Bookshelf`：每本书若本机 `getBook(id)` 有记录（`full` 已完成，或 `auto` 有缓存章节）显示小标签「可离线」；`shelfApi.list()` 网络失败 → 用 `listBooks()` 渲染「本机离线的书」列表（标题、作者、点击进阅读器），顶部 `.note` 提示「没有网络连接，只显示本机已缓存的书」。

- [ ] **Step 1: 写失败测试**

```ts
it('ContinueReading：断网且本机有书 → 进入最近阅读那本的阅读器', async () => {})
it('ContinueReading：断网且本机没书 → /shelf', async () => {})
it('Bookshelf：断网 → 显示本机缓存的书和提示', async () => {})
it('Bookshelf：联网时本机有缓存的书显示「可离线」', async () => {})
it('fetchMe 断网 → 使用 cachedUser（同一用户）', async () => {})
it('守卫：刷新因网络失败 + 去 /reader → 放行；刷新被拒 → 跳登录', async () => {})
```

- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**。
- [ ] **Step 4: 运行确认通过** — 全量 `CI=1 npx vitest run` + `npx vue-tsc --noEmit`；后端全量 `npm test`；390px / 1280px 截图书架，「可离线」标签沿用现有书卡角标的样式，不改书卡尺寸和网格。
- [ ] **Step 5: 提交** — `git commit -m "feat(offline): 断网打开直接进入上次读的书，书架显示本机可离线的书"`

---

### Task 9: 实机验证 + 更新日志

**Files:**
- Modify: `CHANGELOG.md`（`## [Unreleased]` 下 `### 新增` 一条「**离线阅读**：…」，写法照现有条目）

- [ ] **Step 1:** 用临时容器（`USAGE_STATS=off`，复制一份数据库快照，不碰常驻 `novel-reader` 的数据）起服务，Chrome DevTools 手机尺寸逐项验证 spec 第 6 节手工清单：自动缓存后切离线读下一章；下载整本后离线冷启动（PWA `/continue`）；离线读后恢复网络补传、服务器进度更新；电脑进度更新后手机离线旧进度补传为 stale 不回退；替换书文件后 version 作废；整理审核通过后旧书提示「打开新版」；主动退出清除 / 删除 accessToken 模拟被动失效不清除；EPUB 带图书离线看图。
- [ ] **Step 2:** 截图留证（scratchpad），问题回到对应任务修复并补测试。
- [ ] **Step 3:** 写 CHANGELOG，提交 — `git commit -m "docs: 更新日志加离线阅读"`
