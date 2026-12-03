// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('@/api/reader', () => ({
  readerApi: {
    getChapters: vi.fn(),
    getOfflineBatch: vi.fn(),
  },
}))

// 写入失败（配额）注入：打开开关时 putChapter 抛 QuotaExceededError
const quota = vi.hoisted(() => ({ on: false }))
vi.mock('@/offline/db', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/offline/db')>()
  return {
    ...orig,
    putChapter: async (...args: Parameters<typeof orig.putChapter>) => {
      if (quota.on) throw new DOMException('full', 'QuotaExceededError')
      return orig.putChapter(...args)
    },
  }
})

import { readerApi } from '@/api/reader'
import { useDownload } from '@/offline/download'
import { putBook, putChapter, getBook, getChapter, cachedIndexes, deleteUserDb, type OfflineBook } from '@/offline/db'

const getChapters = readerApi.getChapters as unknown as ReturnType<typeof vi.fn>
const getOfflineBatch = readerApi.getOfflineBatch as unknown as ReturnType<typeof vi.fn>

const toc = (n: number) => Array.from({ length: n }, (_, i) => ({ index: i, title: `第${i + 1}章` }))
const ok = <T>(data: T) => ({ data: { success: true, data } })
const netErr = () => Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' })
const apiErr = (status: number, code: string, data?: unknown) =>
  Object.assign(new Error(code), { isAxiosError: true, response: { status, data: { success: false, code, data } } })

function serveBook(total: number, version = 'v1', content = (i: number) => `<p>c${i}</p>`) {
  getChapters.mockResolvedValue(ok({ chapters: toc(total), format: 'txt', version }))
  getOfflineBatch.mockImplementation(async (_b: string, from: number, count: number) => {
    const chapters = []
    for (let i = from; i < Math.min(total, from + count); i++) chapters.push({ index: i, content: content(i) })
    return ok({ version, total, chapters })
  })
}

const book = (o: Partial<OfflineBook> = {}): OfflineBook => ({
  bookId: 'b1', title: 'T', format: 'txt', version: 'v1', chapters: toc(250), totalChapters: 250,
  downloadedChapters: 0, bytes: 0, mode: 'auto', lastReadAt: 1, ...o,
})

let seq = 0
let bid = ''

beforeEach(async () => {
  localStorage.setItem('accessToken', `h.${btoa(JSON.stringify({ userId: 'u1' }))}.s`)
  await deleteUserDb('u1')
  getChapters.mockReset()
  getOfflineBatch.mockReset()
  // 模块级任务表按 bookId 共享：每个用例用新的 bookId
  bid = `bk${++seq}`
})
afterEach(() => { vi.unstubAllGlobals() })

describe('useDownload', () => {
  it('首次整本下载新建的记录 lastReadAt 为 0（下载不算读过）', async () => {
    serveBook(3)
    const d = useDownload(bid)
    await d.start()
    expect((await getBook(bid))?.lastReadAt).toBe(0)
  })

  it('从第一个缺失章节开始按 100 章一批下载，完成后 status done', async () => {
    serveBook(250)
    await putBook(book({ bookId: bid }))
    for (let i = 0; i < 50; i++) await putChapter(bid, i, `<p>c${i}</p>`)
    const d = useDownload(bid)
    await d.start()
    expect(getOfflineBatch.mock.calls).toEqual([[bid, 50, 100], [bid, 150, 100]])
    expect(d.state.value).toMatchObject({ status: 'done', done: 250, total: 250 })
    expect(d.state.value.bytes).toBeGreaterThan(0)
    const rec = await getBook(bid)
    expect(rec).toMatchObject({ mode: 'full', fullStatus: 'done', downloadedChapters: 250 })
  })

  it('没有本机记录时新建 full 记录（带书名 / 作者）', async () => {
    serveBook(3)
    const d = useDownload(bid, { title: '书名', author: '作者' })
    await d.start()
    expect(await getBook(bid)).toMatchObject({ title: '书名', author: '作者', mode: 'full', fullStatus: 'done', version: 'v1', totalChapters: 3, downloadedChapters: 3 })
  })

  it('网络中断 → paused/network，再次 start 从缺失处继续', async () => {
    serveBook(250)
    const impl = getOfflineBatch.getMockImplementation()!
    getOfflineBatch.mockImplementation(async (b: string, from: number, count: number) => {
      if (from === 100) throw netErr()
      return impl(b, from, count)
    })
    const d = useDownload(bid)
    await d.start()
    expect(d.state.value).toMatchObject({ status: 'paused', error: 'network', done: 100, total: 250 })
    expect((await getBook(bid))?.fullStatus).toBe('paused')

    getOfflineBatch.mockImplementation(impl)
    getOfflineBatch.mockClear()
    await d.start()
    expect(getOfflineBatch.mock.calls).toEqual([[bid, 100, 100], [bid, 200, 100]])
    expect(d.state.value).toMatchObject({ status: 'done', done: 250 })
    expect(d.state.value.error).toBeUndefined()
  })

  it('文件暂时读不到（FILE_UNAVAILABLE）→ paused/network，不删本机数据', async () => {
    serveBook(250)
    await putBook(book({ bookId: bid }))
    await putChapter(bid, 0, 'have')
    getOfflineBatch.mockRejectedValue(apiErr(404, 'FILE_UNAVAILABLE'))
    const d = useDownload(bid)
    await d.start()
    expect(d.state.value).toMatchObject({ status: 'paused', error: 'network' })
    expect(await getChapter(bid, 0)).toBe('have')
  })

  it('批次 version 与本机不同 → outdated/version-changed', async () => {
    serveBook(250)
    getOfflineBatch.mockResolvedValue(ok({ version: 'v2', total: 250, chapters: [{ index: 0, content: 'x' }] }))
    const d = useDownload(bid)
    await d.start()
    expect(d.state.value).toMatchObject({ status: 'outdated', error: 'version-changed' })
    expect((await getBook(bid))?.fullStatus).toBe('outdated')
    expect(await getChapter(bid, 0)).toBeUndefined()
  })

  it('写入抛 QuotaExceededError → paused/quota', async () => {
    serveBook(250)
    quota.on = true
    try {
      const d = useDownload(bid)
      await d.start()
      expect(d.state.value).toMatchObject({ status: 'paused', error: 'quota' })
      expect((await getBook(bid))?.fullStatus).toBe('paused')
    } finally {
      quota.on = false
    }
  })

  it('同书重复 start 复用同一任务（getOfflineBatch 调用次数不翻倍）', async () => {
    serveBook(250)
    const a = useDownload(bid)
    const b = useDownload(bid)
    expect(b.state).toBe(a.state)
    await Promise.all([a.start(), b.start(), a.start()])
    expect(getOfflineBatch).toHaveBeenCalledTimes(3)
    expect(a.state.value).toMatchObject({ status: 'done', done: 250 })
  })

  it('暂停后在下一批前停下，再 start 继续', async () => {
    serveBook(250)
    const impl = getOfflineBatch.getMockImplementation()!
    const d = useDownload(bid)
    getOfflineBatch.mockImplementation(async (b: string, from: number, count: number) => {
      if (from === 0) d.pause()
      return impl(b, from, count)
    })
    await d.start()
    expect(getOfflineBatch).toHaveBeenCalledTimes(1)
    expect(d.state.value).toMatchObject({ status: 'paused', done: 100 })
    expect((await getBook(bid))?.fullStatus).toBe('paused')
    getOfflineBatch.mockImplementation(impl)
    await d.start()
    expect(d.state.value).toMatchObject({ status: 'done', done: 250 })
  })

  it('BOOK_REPLACED → 删除本机数据并报 replaced', async () => {
    getChapters.mockRejectedValue(apiErr(409, 'BOOK_REPLACED', { replacedBy: 'nb' }))
    await putBook(book({ bookId: bid }))
    await putChapter(bid, 0, 'have')
    const d = useDownload(bid)
    await d.start()
    expect(d.state.value).toMatchObject({ status: 'idle', error: 'replaced' })
    expect(await getBook(bid)).toBeUndefined()
    expect((await cachedIndexes(bid)).size).toBe(0)
  })

  it('书已不在书库（404 RESOURCE_NOT_FOUND）→ 删除本机数据并报 gone', async () => {
    serveBook(250)
    getOfflineBatch.mockRejectedValue(apiErr(404, 'RESOURCE_NOT_FOUND'))
    const d = useDownload(bid)
    await d.start()
    expect(d.state.value).toMatchObject({ status: 'idle', error: 'gone' })
    expect(await getBook(bid)).toBeUndefined()
  })

  it('完成后调用 navigator.storage.persist', async () => {
    serveBook(5)
    const persist = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('navigator', { ...navigator, storage: { persist } })
    const d = useDownload(bid)
    await d.start()
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('预取本批内容中的 EPUB 图片地址', async () => {
    serveBook(3, 'v1', i => `<p>c${i}</p><img src="/api/reader/${bid}/asset/OEBPS/img${i}.jpg"><img src="/api/reader/${bid}/asset/OEBPS/img0.jpg"><img src="/api/reader/other/asset/x.jpg">`)
    const fetchMock = vi.fn().mockResolvedValue(new Response('x'))
    vi.stubGlobal('fetch', fetchMock)
    const d = useDownload(bid)
    await d.start()
    const urls = fetchMock.mock.calls.map(c => c[0]).sort()
    expect(urls).toEqual([0, 1, 2].map(i => `/api/reader/${bid}/asset/OEBPS/img${i}.jpg`))
    expect(d.state.value.status).toBe('done')
  })

  it('图片预取失败不影响下载', async () => {
    serveBook(2, 'v1', i => `<img src="/api/reader/${bid}/asset/a${i}.png">`)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('x')))
    const d = useDownload(bid)
    await d.start()
    expect(d.state.value.status).toBe('done')
  })

  it('remove 删除本机数据，state 回 idle', async () => {
    serveBook(5)
    const d = useDownload(bid)
    await d.start()
    await d.remove()
    expect(d.state.value).toMatchObject({ status: 'idle', done: 0, bytes: 0 })
    expect(await getBook(bid)).toBeUndefined()
  })

  it('refresh 从本机记录恢复状态（页面关闭时中断的下载显示为已暂停）', async () => {
    await putBook(book({ bookId: bid, mode: 'full', fullStatus: 'downloading', downloadedChapters: 640, totalChapters: 1324, bytes: 999 }))
    const d = useDownload(bid)
    await d.refresh()
    expect(d.state.value).toMatchObject({ status: 'paused', done: 640, total: 1324, bytes: 999 })
  })

  it('refresh：只被自动缓存的书显示为未下载', async () => {
    await putBook(book({ bookId: bid, mode: 'auto', downloadedChapters: 20 }))
    const d = useDownload(bid)
    await d.refresh()
    expect(d.state.value.status).toBe('idle')
  })
})
