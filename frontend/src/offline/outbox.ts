import { watch } from 'vue'
import { readerApi } from '@/api/reader'
import { serverUnreachable } from '@/utils/network-status'
import { putOutbox, listOutbox, deleteOutbox, deleteBookData, type OutboxEntry } from './db'
import { bookReplacedBy, isBookGone, isNetworkFailure } from './errors'

export type SaveResult = 'saved' | 'stale' | 'queued' | 'replaced' | 'gone'

type Progress = Omit<OutboxEntry, 'bookId' | 'readAt'>

function send(e: OutboxEntry) {
  return readerApi.saveProgress(
    e.bookId, e.chapterIndex, e.chapterTitle, e.scrollTop,
    { paragraphIndex: e.paragraphIndex, paragraphOffset: e.paragraphOffset }, e.readAt,
  )
}

// 先存本机（outbox 每本书只留最新一条），再发请求；失败不丢进度
export async function saveProgressWithOutbox(bookId: string, p: Progress, opts: { onHide?: boolean } = {}): Promise<SaveResult> {
  const entry: OutboxEntry = { bookId, ...p, readAt: new Date().toISOString() }
  // 本机存储出错（空间满、IndexedDB 不可用）不能挡住发给服务器
  await putOutbox(entry).catch(err => console.warn('[offline] save outbox failed', err))
  if (opts.onHide) {
    // 页面正在关闭：不等结果，outbox 留给下次 flush 处理
    readerApi.saveProgressOnHide(
      bookId, entry.chapterIndex, entry.chapterTitle, entry.scrollTop,
      { paragraphIndex: entry.paragraphIndex, paragraphOffset: entry.paragraphOffset }, entry.readAt,
    )
    return 'queued'
  }
  try {
    const resp = await send(entry)
    await deleteOutbox(bookId, entry.readAt).catch(() => {})
    return resp?.data?.data?.stale ? 'stale' : 'saved'
  } catch (err) {
    if (isNetworkFailure(err)) return 'queued'
    if (bookReplacedBy(err)) { await deleteBookData(bookId); return 'replaced' }
    if (isBookGone(err)) { await deleteBookData(bookId); return 'gone' }
    throw err
  }
}

let flushing: Promise<void> | null = null

async function doFlush(): Promise<void> {
  for (const e of await listOutbox()) {
    try {
      await send(e)
      await deleteOutbox(e.bookId, e.readAt)
    } catch (err) {
      if (isNetworkFailure(err)) return
      if (bookReplacedBy(err) || isBookGone(err)) { await deleteBookData(e.bookId); continue }
      // 其它错误（如 401 刷新失败）：保留该条，继续下一本
    }
  }
}

export function flushOutbox(): Promise<void> {
  if (!flushing) flushing = doFlush().finally(() => { flushing = null })
  return flushing
}

let inited = false
export function initOutboxSync(): void {
  if (inited) return
  inited = true
  window.addEventListener('online', () => { void flushOutbox() })
  watch(serverUnreachable, (now, before) => { if (before && !now) void flushOutbox() })
  void flushOutbox()
}
