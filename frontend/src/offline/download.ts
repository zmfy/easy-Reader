import { ref, type Ref } from 'vue'
import { readerApi } from '@/api/reader'
import { getBook, putBook, patchBook, putChapter, cachedIndexes, deleteBookData, newOfflineBook, type OfflineBook } from '@/offline/db'
import { bookReplacedBy, isBookGone } from '@/offline/errors'

export interface DownloadState {
  bookId: string
  status: 'idle' | 'downloading' | 'paused' | 'done' | 'outdated'
  done: number
  total: number
  bytes: number
  error?: 'network' | 'quota' | 'replaced' | 'gone' | 'version-changed'
}

/** 整本下载每批章数（后端 count 上限 100） */
const BATCH = 100
/** EPUB 图片预取并发数 */
const IMAGE_CONCURRENCY = 4

interface Task {
  state: Ref<DownloadState>
  running: Promise<void> | null
  /** 每次 start / remove 递增：旧一轮发现不一致就不再写入 */
  gen: number
  pauseRequested: boolean
  removing: Promise<void> | null
}

// 同一本书只有一个任务：多次 useDownload(bookId) 共享同一份响应式 state（离开详情页再回来能看到进度）
const tasks = new Map<string, Task>()

const idleState = (bookId: string): DownloadState => ({ bookId, status: 'idle', done: 0, total: 0, bytes: 0 })

function getTask(bookId: string): Task {
  let task = tasks.get(bookId)
  if (!task) {
    task = { state: ref(idleState(bookId)), running: null, gen: 0, pauseRequested: false, removing: null }
    tasks.set(bookId, task)
  }
  return task
}

function isQuotaError(err: unknown): boolean {
  return (err as { name?: string } | null)?.name === 'QuotaExceededError'
}

/** 本批内容里本书的 EPUB 图片地址（/api/reader/<bookId>/asset/...） */
function assetUrls(bookId: string, html: string): string[] {
  // 后端改写时 bookId 原样拼进地址（见 backend utils/epub-asset-url.ts），地址都在引号里的属性值中
  const prefix = `/api/reader/${bookId}/asset/`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`${prefix}[^"'<>]+`, 'g')
  return (html.match(re) || []).map(u => u.replace(/&amp;/g, '&'))
}

/** 逐个 fetch 让 Service Worker 缓存（reader-assets），失败忽略 */
async function prefetchAssets(urls: string[]): Promise<void> {
  if (!urls.length || typeof fetch !== 'function') return
  let next = 0
  const worker = async () => {
    while (next < urls.length) {
      const url = urls[next++]
      try { await fetch(url) } catch { /* 图片取不到不影响下载 */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(IMAGE_CONCURRENCY, urls.length) }, worker))
}

function applyBook(state: Ref<DownloadState>, book: OfflineBook | undefined) {
  if (!book) return
  state.value = { ...state.value, done: book.downloadedChapters, total: book.totalChapters, bytes: book.bytes }
}

async function run(bookId: string, task: Task, gen: number, meta?: { title: string; author?: string }): Promise<void> {
  const state = task.state
  const alive = () => task.gen === gen
  const set = (patch: Partial<DownloadState>) => { if (alive()) state.value = { ...state.value, ...patch } }

  async function pauseWith(error?: DownloadState['error']) {
    await patchBook(bookId, { fullStatus: 'paused' }).catch(() => {})
    set({ status: 'paused', error })
  }

  try {
    set({ status: 'downloading', error: undefined })

    // 先用目录和 version 建 / 更新本机记录（升级为 full）
    const data = (await readerApi.getChapters(bookId)).data.data
    if (!alive()) return
    const chapters = data?.chapters || []
    const version = data?.version || ''
    const old = await getBook(bookId)
    const base = { chapters, totalChapters: chapters.length, format: data?.format || old?.format || '', mode: 'full' as const, fullStatus: 'downloading' as const }
    if (old && old.version === version) {
      await patchBook(bookId, { ...base, ...(meta || {}) })
    } else {
      if (old) await deleteBookData(bookId)
      const book = newOfflineBook({
        bookId, title: meta?.title ?? old?.title ?? '', author: meta?.author ?? old?.author,
        version, chapters, format: base.format, mode: 'full', lastReadAt: old?.lastReadAt ?? Date.now(),
      })
      book.fullStatus = 'downloading'
      await putBook(book)
    }
    applyBook(state, await getBook(bookId))

    const total = chapters.length
    const have = await cachedIndexes(bookId)
    const seenAssets = new Set<string>()
    let from = 0
    for (;;) {
      while (from < total && have.has(from)) from++
      if (from >= total) break
      if (!alive()) return
      if (task.pauseRequested) return pauseWith()

      const batch = (await readerApi.getOfflineBatch(bookId, from, BATCH)).data.data
      if (!alive()) return
      if (!batch || batch.version !== version) {
        await patchBook(bookId, { fullStatus: 'outdated' }).catch(() => {})
        set({ status: 'outdated', error: 'version-changed' })
        return
      }
      const urls: string[] = []
      for (const ch of batch.chapters) {
        if (!alive()) return
        await putChapter(bookId, ch.index, ch.content)
        have.add(ch.index)
        for (const u of assetUrls(bookId, ch.content)) {
          if (!seenAssets.has(u)) { seenAssets.add(u); urls.push(u) }
        }
      }
      applyBook(state, await getBook(bookId))
      await prefetchAssets(urls)
      from += BATCH
    }

    if (!alive()) return
    await patchBook(bookId, { fullStatus: 'done' })
    applyBook(state, await getBook(bookId))
    set({ status: 'done', error: undefined })
    // 申请持久存储，避免浏览器在空间紧张时清掉已下载的书
    navigator.storage?.persist?.().catch(() => {})
  } catch (err) {
    if (!alive()) return
    if (bookReplacedBy(err) !== null || isBookGone(err)) {
      await deleteBookData(bookId).catch(() => {})
      set({ ...idleState(bookId), error: bookReplacedBy(err) !== null ? 'replaced' : 'gone' })
      return
    }
    if (isQuotaError(err)) return pauseWith('quota')
    // 断网、超时、文件暂时读不到（FILE_UNAVAILABLE）等：暂停，下次点击从缺失处继续，绝不删本机数据
    console.warn('[offline] download paused', err)
    return pauseWith('network')
  }
}

export function useDownload(bookId: string, meta?: { title: string; author?: string }): {
  state: Ref<DownloadState>
  start(): Promise<void>
  pause(): void
  remove(): Promise<void>
  refresh(): Promise<void>
} {
  const task = getTask(bookId)

  async function start(): Promise<void> {
    if (task.removing) await task.removing
    task.pauseRequested = false
    if (task.running) {
      // 暂停还没生效（仍在等本批返回）时再点继续：沿用同一任务
      if (task.state.value.status === 'paused') task.state.value = { ...task.state.value, status: 'downloading', error: undefined }
      return task.running
    }
    const gen = ++task.gen
    const p = run(bookId, task, gen, meta).finally(() => { if (task.running === p) task.running = null })
    task.running = p
    return p
  }

  function pause(): void {
    if (!task.running) return
    task.pauseRequested = true
    task.state.value = { ...task.state.value, status: 'paused', error: undefined }
  }

  async function remove(): Promise<void> {
    task.gen++
    task.pauseRequested = true
    task.state.value = idleState(bookId)
    const running = task.running
    const removing = (async () => {
      await running?.catch(() => {})
      await deleteBookData(bookId)
    })()
    task.removing = removing
    try {
      await removing
    } finally {
      if (task.removing === removing) task.removing = null
    }
  }

  /** 从本机记录恢复状态（下载进行中时以内存状态为准） */
  async function refresh(): Promise<void> {
    if (task.running || task.removing) return
    const book = await getBook(bookId).catch(() => undefined)
    if (task.running || task.removing) return
    if (!book || book.mode !== 'full') {
      task.state.value = { ...idleState(bookId), total: book?.totalChapters ?? 0 }
      return
    }
    // 记录为 downloading 但没有任务在跑：页面关闭时中断了，显示为已暂停
    const status = book.fullStatus === 'done' || book.fullStatus === 'outdated' ? book.fullStatus : 'paused'
    task.state.value = { bookId, status, done: book.downloadedChapters, total: book.totalChapters, bytes: book.bytes }
  }

  return { state: task.state, start, pause, remove, refresh }
}
