// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@/api/reader', () => ({
  readerApi: {
    getChapters: vi.fn(), getChapterContent: vi.fn(), getProgress: vi.fn(),
    saveProgress: vi.fn(), saveProgressOnHide: vi.fn(),
    getBookmarks: vi.fn(), addBookmark: vi.fn(), deleteBookmark: vi.fn(),
  },
}))
vi.mock('@/offline/prefetch', () => ({ prefetchAfter: vi.fn(), cancelPrefetch: vi.fn() }))
vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

import { readerApi } from '@/api/reader'
import { prefetchAfter } from '@/offline/prefetch'
import { ElMessage } from 'element-plus'
import { useReader } from '@/composables/useReader'
import { putBook, putChapter, getBook, getChapter, putOutbox, listOutbox, deleteUserDb, type OfflineBook } from '@/offline/db'

const api = readerApi as unknown as Record<string, ReturnType<typeof vi.fn>>
const netErr = () => ({ isAxiosError: true, code: 'ERR_NETWORK' })
const httpErr = (status: number, code: string, data?: unknown, message = 'x') =>
  ({ isAxiosError: true, response: { status, data: { code, message, data } } })
const ok = <T>(data: T) => ({ data: { success: true, data } })
const chapterList = Array.from({ length: 10 }, (_, i) => ({ index: i, title: `第${i + 1}章` }))

const book = (o: Partial<OfflineBook> = {}): OfflineBook => ({
  bookId: 'b1', title: 'T', format: 'txt', version: 'v1', chapters: chapterList, totalChapters: 10,
  downloadedChapters: 0, bytes: 0, mode: 'auto', lastReadAt: 1, ...o,
})

beforeEach(async () => {
  localStorage.setItem('accessToken', `h.${btoa(JSON.stringify({ userId: 'u1' }))}.s`)
  await deleteUserDb('u1')
  Object.values(api).forEach(fn => fn.mockReset())
  vi.mocked(prefetchAfter).mockReset()
  vi.mocked(ElMessage.warning).mockReset()
  api.getChapters.mockResolvedValue(ok({ chapters: chapterList, format: 'txt', version: 'v1' }))
  api.saveProgress.mockResolvedValue(ok({}))
})

describe('useReader 本机优先', () => {
  it('章节本机命中时不发请求', async () => {
    await putBook(book())
    await putChapter('b1', 2, '<p>local</p>')
    const r = useReader('b1')
    expect(await r.loadChapters()).toBe(true)
    expect(await r.loadChapter(2)).toBe(true)
    expect(r.currentContent.value).toBe('<p>local</p>')
    expect(api.getChapterContent).not.toHaveBeenCalled()
    expect(prefetchAfter).toHaveBeenCalledWith('b1', 2, 10, expect.any(Function))
  })

  it('本机未命中 → 请求并写入本机', async () => {
    api.getChapterContent.mockResolvedValue(ok({ index: 3, content: '<p>net</p>' }))
    const r = useReader('b1')
    await r.loadChapters()
    expect(await r.loadChapter(3)).toBe(true)
    expect(r.currentContent.value).toBe('<p>net</p>')
    expect(await getChapter('b1', 3)).toBe('<p>net</p>')
    const b = await getBook('b1')
    expect(b?.mode).toBe('auto')
    expect(b?.version).toBe('v1')
    expect(b?.downloadedChapters).toBe(1)
  })

  it('断网 + 本机有目录和章节 → 正常打开，isOfflineMode 为 true', async () => {
    await putBook(book())
    await putChapter('b1', 1, '<p>one</p>')
    api.getChapters.mockRejectedValue(netErr())
    const r = useReader('b1')
    expect(await r.loadChapters()).toBe(true)
    expect(r.isOfflineMode.value).toBe(true)
    expect(r.chapters.value).toHaveLength(10)
    expect(await r.loadChapter(1)).toBe(true)
    expect(r.currentContent.value).toBe('<p>one</p>')
    expect(r.offlineNotice.value).toBeNull()
  })

  it('断网 + 本机没有这本书 → offlineNotice not-downloaded', async () => {
    api.getChapters.mockRejectedValue(netErr())
    const r = useReader('b1')
    expect(await r.loadChapters()).toBe(false)
    expect(r.offlineNotice.value).toEqual({ kind: 'not-downloaded' })
    expect(r.loadError.value).toBe('这本书还没有下载，需要联网')
  })

  it('断网 + 本章未缓存 → offlineNotice chapter-missing', async () => {
    await putBook(book())
    api.getChapters.mockRejectedValue(netErr())
    api.getChapterContent.mockRejectedValue(netErr())
    const r = useReader('b1')
    await r.loadChapters()
    expect(await r.loadChapter(4)).toBe(false)
    expect(r.offlineNotice.value).toEqual({ kind: 'chapter-missing' })
    expect(r.loadError.value).toBe('本章还没缓存，联网后再看')
  })

  it('version 变化 → 旧章节全部删除；原 full 书标为 outdated', async () => {
    await putBook(book({ mode: 'full', fullStatus: 'done', version: 'old' }))
    await putChapter('b1', 0, 'a')
    await putChapter('b1', 1, 'b')
    const r = useReader('b1')
    expect(await r.loadChapters()).toBe(true)
    expect(await getChapter('b1', 0)).toBeUndefined()
    expect(await getChapter('b1', 1)).toBeUndefined()
    const b = await getBook('b1')
    expect(b).toMatchObject({ mode: 'full', fullStatus: 'outdated', downloadedChapters: 0, bytes: 0, version: 'v1' })
    expect(r.offlineNotice.value).toEqual({ kind: 'outdated' })
  })

  it('chapters 返回 BOOK_REPLACED → 删除本机数据，offlineNotice replaced 带 replacedBy', async () => {
    await putBook(book())
    await putChapter('b1', 0, 'a')
    api.getChapters.mockRejectedValue(httpErr(409, 'BOOK_REPLACED', { replacedBy: 'b2' }, '这本书已被整理版取代'))
    const r = useReader('b1')
    expect(await r.loadChapters()).toBe(false)
    expect(await getBook('b1')).toBeUndefined()
    expect(await getChapter('b1', 0)).toBeUndefined()
    expect(r.offlineNotice.value).toEqual({ kind: 'replaced', replacedBy: 'b2' })
  })

  it('连续 loadChapter(5)、loadChapter(6)（本机命中但异步）只采用 6', async () => {
    await putBook(book())
    await putChapter('b1', 5, 'five')
    await putChapter('b1', 6, 'six')
    const r = useReader('b1')
    await r.loadChapters()
    const [a, b] = await Promise.all([r.loadChapter(5), r.loadChapter(6)])
    expect(a).toBe(false)
    expect(b).toBe(true)
    expect(r.currentContent.value).toBe('six')
    expect(r.currentChapterIndex.value).toBe(6)
  })

  it('loadProgress：outbox 比服务器新 → 用 outbox', async () => {
    api.getProgress.mockResolvedValue(ok({ hasProgress: true, chapterIndex: 1, scrollTop: 0, paragraphIndex: 0, paragraphOffset: 0, updatedAt: '2026-12-01 00:00:00' }))
    api.saveProgress.mockRejectedValue(netErr())  // 打开时的补传失败，outbox 保留
    await putOutbox({ bookId: 'b1', chapterIndex: 7, chapterTitle: '第8章', scrollTop: 0, paragraphIndex: 3, paragraphOffset: 12, readAt: '2026-12-02T08:00:00.000Z' })
    const r = useReader('b1')
    await r.loadProgress()
    expect(r.progress.value).toMatchObject({ chapterIndex: 7, paragraphIndex: 3, paragraphOffset: 12 })
    expect(r.currentChapterIndex.value).toBe(7)
  })

  it('404 RESOURCE_NOT_FOUND（书已删除）→ 删除本机数据，offlineNotice gone', async () => {
    await putBook(book({ mode: 'full', fullStatus: 'done' }))
    await putChapter('b1', 0, 'a')
    api.getChapters.mockRejectedValue(httpErr(404, 'RESOURCE_NOT_FOUND', undefined, '书籍不存在'))
    const r = useReader('b1')
    expect(await r.loadChapters()).toBe(false)
    expect(await getBook('b1')).toBeUndefined()
    expect(await getChapter('b1', 0)).toBeUndefined()
    expect(r.offlineNotice.value).toEqual({ kind: 'gone' })
  })

  it('404 FILE_UNAVAILABLE（文件暂时不在）+ 本机已下载 → 从本机打开，什么都不删', async () => {
    await putBook(book({ mode: 'full', fullStatus: 'done' }))
    await putChapter('b1', 2, 'two')
    await putOutbox({ bookId: 'b1', chapterIndex: 2, chapterTitle: '', scrollTop: 0, paragraphIndex: 0, paragraphOffset: 0, readAt: '2026-12-02T08:00:00.000Z' })
    const unavailable = httpErr(404, 'FILE_UNAVAILABLE', undefined, '文件不存在')
    api.getChapters.mockRejectedValue(unavailable)
    api.getChapterContent.mockRejectedValue(unavailable)
    const r = useReader('b1')
    expect(await r.loadChapters()).toBe(true)
    expect(r.chapters.value).toHaveLength(10)
    expect(await r.loadChapter(2)).toBe(true)
    expect(r.currentContent.value).toBe('two')
    expect(await r.loadChapter(3)).toBe(false)
    expect(r.loadError.value).toBe('文件不存在')
    expect(r.offlineNotice.value?.kind).not.toBe('gone')
    expect(await getBook('b1')).toMatchObject({ mode: 'full', fullStatus: 'done' })
    expect(await getChapter('b1', 2)).toBe('two')
    expect(await listOutbox()).toHaveLength(1)
  })

  it('404 FILE_UNAVAILABLE + 本机没有 → 显示原有错误信息', async () => {
    api.getChapters.mockRejectedValue(httpErr(404, 'FILE_UNAVAILABLE', undefined, '文件不存在'))
    const r = useReader('b1')
    expect(await r.loadChapters()).toBe(false)
    expect(r.loadError.value).toBe('文件不存在')
    expect(r.offlineNotice.value).toBeNull()
  })

  it('断网打开恢复本机 outbox 位置，没动就关闭 → 不重新保存（outbox 保持原 readAt）', async () => {
    const oldReadAt = '2026-12-02T08:00:00.000Z'
    await putBook(book())
    await putOutbox({ bookId: 'b1', chapterIndex: 7, chapterTitle: '第8章', scrollTop: 0, paragraphIndex: 3, paragraphOffset: 12, readAt: oldReadAt })
    api.getChapters.mockRejectedValue(netErr())
    api.getProgress.mockRejectedValue(netErr())
    api.saveProgress.mockRejectedValue(netErr())
    const r = useReader('b1')
    await r.loadChapters()
    await r.loadProgress()
    expect(r.currentChapterIndex.value).toBe(7)
    await r.saveProgress(500, { paragraphIndex: 3, paragraphOffset: 40 })  // 滚动模式关闭：同一段
    await r.saveProgress(0)                                                // 瀑布流关闭：不带位置
    r.saveProgressOnHide(500, { paragraphIndex: 3, paragraphOffset: 40 })
    await new Promise(res => setTimeout(res, 20))
    const list = await listOutbox()
    expect(list).toHaveLength(1)
    expect(list[0].readAt).toBe(oldReadAt)
    expect(api.saveProgressOnHide).not.toHaveBeenCalled()
    // 真正移动后照常保存
    await r.saveProgress(0, { paragraphIndex: 9, paragraphOffset: 0 })
    expect((await listOutbox())[0]).toMatchObject({ paragraphIndex: 9 })
  })

  it('断网打开恢复本机最后位置（lastProgress），没动就关闭 → 不产生新的 outbox', async () => {
    await putBook(book({ lastProgress: { chapterIndex: 5, chapterTitle: '', scrollTop: 0, paragraphIndex: 2, paragraphOffset: 0, readAt: '2026-12-01T00:00:00.000Z' } }))
    api.getChapters.mockRejectedValue(netErr())
    api.getProgress.mockRejectedValue(netErr())
    const r = useReader('b1')
    await r.loadChapters()
    await r.loadProgress()
    expect(r.currentChapterIndex.value).toBe(5)
    await r.saveProgress(100, { paragraphIndex: 2, paragraphOffset: 7 })
    expect(await listOutbox()).toEqual([])
    expect(api.saveProgress).not.toHaveBeenCalled()
  })

  it('断网加书签 → 提示需要联网，不抛异常', async () => {
    api.addBookmark.mockRejectedValue(netErr())
    const r = useReader('b1')
    await expect(r.addBookmark(100)).resolves.toBeUndefined()
    expect(ElMessage.warning).toHaveBeenCalledWith('需要联网才能添加书签')
  })
})

describe('useReader 超时与恢复联网', () => {
  const timeoutErr = () => ({ isAxiosError: true, code: 'ECONNABORTED' })

  it('目录 / 章节 / 进度 / 书签请求超时 → 回退本机', async () => {
    await putBook(book({ lastProgress: { chapterIndex: 4, chapterTitle: '', scrollTop: 0, paragraphIndex: 0, paragraphOffset: 0, readAt: '2026-12-01T00:00:00.000Z' } }))
    await putChapter('b1', 4, '<p>four</p>')
    api.getChapters.mockRejectedValue(timeoutErr())
    api.getProgress.mockRejectedValue(timeoutErr())
    api.getBookmarks.mockRejectedValue(timeoutErr())
    const r = useReader('b1')
    expect(await r.loadChapters()).toBe(true)
    expect(r.isOfflineMode.value).toBe(true)
    await r.loadProgress()
    expect(r.currentChapterIndex.value).toBe(4)
    await r.loadBookmarks()
    expect(await r.loadChapter(4)).toBe(true)
    expect(r.currentContent.value).toBe('<p>four</p>')
    api.getChapterContent.mockRejectedValue(timeoutErr())
    expect(await r.loadChapter(6)).toBe(false)
    expect(r.offlineNotice.value).toEqual({ kind: 'chapter-missing' })
  })

  it('离线打开后 online 事件 → 解除离线模式并从当前章重新预取，重新拉目录做 version 检查', async () => {
    await putBook(book({ mode: 'full', fullStatus: 'done', downloadedChapters: 10 }))
    await putChapter('b1', 3, '<p>three</p>')
    api.getChapters.mockRejectedValueOnce(netErr())
    const r = useReader('b1')
    await r.loadChapters()
    await r.loadChapter(3)
    expect(r.isOfflineMode.value).toBe(true)
    vi.mocked(prefetchAfter).mockReset()
    api.getChapters.mockResolvedValue(ok({ chapters: chapterList, format: 'txt', version: 'v2' }))
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(async () => {
      expect(r.isOfflineMode.value).toBe(false)
      expect(prefetchAfter).toHaveBeenCalledWith('b1', 3, 10, expect.any(Function))
      expect((await getBook('b1'))?.fullStatus).toBe('outdated')  // 离线期间书被替换 → 作废
    }, { timeout: 2000 })
    r.dispose()
  })

  it('dispose 后不再响应联网恢复', async () => {
    await putBook(book())
    api.getChapters.mockRejectedValueOnce(netErr())
    const r = useReader('b1')
    await r.loadChapters()
    expect(r.isOfflineMode.value).toBe(true)
    r.dispose()
    window.dispatchEvent(new Event('online'))
    await new Promise(res => setTimeout(res, 20))
    expect(r.isOfflineMode.value).toBe(true)
  })
})

describe('useReader 查看模式（学习版）', () => {
  const anchor = { paragraphIndex: 1, paragraphOffset: 0.5 }
  async function readerWithChapters() {
    api.getChapterContent.mockResolvedValue(ok({ index: 0, content: '<p>x</p>' }))
    const r = useReader('b1')
    await r.loadChapters()
    r.currentChapterIndex.value = 1
    return r
  }

  it('正常模式照常保存进度', async () => {
    const r = await readerWithChapters()
    await r.saveProgress(10, anchor)
    await r.nextChapter()
    expect(api.saveProgress).toHaveBeenCalledTimes(2)
  })

  it('仅查看模式不保存进度（也不进 outbox），但照常翻页', async () => {
    const r = await readerWithChapters()
    r.progressMode.value = 'view-only'
    await r.saveProgress(10, anchor)
    r.saveProgressOnHide(10, anchor)
    await r.nextChapter()
    expect(r.currentChapterIndex.value).toBe(2)
    await r.prevChapter()
    expect(r.currentChapterIndex.value).toBe(1)
    expect(api.saveProgress).not.toHaveBeenCalled()
    expect(api.saveProgressOnHide).not.toHaveBeenCalled()
    expect(await listOutbox()).toEqual([])
  })
})

describe('useReader 划线（学习版）', () => {
  it('断网时划线为空、不抛错', async () => {
    api.getHighlights = vi.fn().mockRejectedValue(netErr())
    const r = useReader('b1')
    await expect(r.loadHighlights()).resolves.toBeUndefined()
    expect(r.highlights.value).toEqual([])
  })

  it('其他错误照常抛出', async () => {
    api.getHighlights = vi.fn().mockRejectedValue(httpErr(500, 'INTERNAL_ERROR'))
    const r = useReader('b1')
    await expect(r.loadHighlights()).rejects.toBeTruthy()
  })
})
