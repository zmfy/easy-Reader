import { ref, computed, toRaw, watch } from 'vue'
import { readerApi } from '@/api/reader'
import type { Chapter, Bookmark, Highlight, ReadingProgress, ReadingAnchor } from '@/types'
import type { TextAnchor } from '@/utils/highlight-anchor'
import { ElMessage } from 'element-plus'
import { canSaveProgress, type ProgressMode } from '@/utils/reader-view-mode'
import {
  getBook, putBook, patchBook, getChapter, putChapter, deleteBookData, evictAutoBooks,
  listOutbox, putBookmarksSnapshot, getBookmarksSnapshot, newOfflineBook, type OfflineBook,
} from '@/offline/db'
import { saveProgressWithOutbox, flushOutbox, type SaveResult } from '@/offline/outbox'
import { bookReplacedBy, isBookGone, isNetworkFailure, isOfflineLike, isFileUnavailable } from '@/offline/errors'
import { prefetchAfter } from '@/offline/prefetch'
import { serverUnreachable } from '@/utils/network-status'
import { parseServerTime } from '@/utils/time'

/** 离线读不到内容（本机没缓存、又连不上服务器）：message 直接给用户看 */
export class OfflineReadError extends Error {}

/** 接口错误优先显示后端的 message */
export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof OfflineReadError) return err.message
  return (err as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback
}

export interface OfflineNotice {
  kind: 'not-downloaded' | 'chapter-missing' | 'replaced' | 'gone' | 'outdated'
  replacedBy?: string
}

export function useReader(bookId: string) {
  const chapters = ref<Chapter[]>([])
  const currentChapterIndex = ref(0)
  const currentContent = ref('')
  const bookmarks = ref<Bookmark[]>([])
  const highlights = ref<Highlight[]>([])
  const progress = ref<ReadingProgress>({ chapterIndex: 0, scrollTop: 0 })
  const loading = ref(false)
  /** 正在读取目录（打开书时）：大文件第一次打开要整本扫一遍，可能要几秒 */
  const chaptersLoading = ref(true)
  const bookFormat = ref('')
  const pdfUsePlugin = ref(false)
  /** 查看模式（从学习导图打开）下所有进度保存都被跳过 */
  const progressMode = ref<ProgressMode>('normal')
  const savingAllowed = () => canSaveProgress(progressMode.value)
  /** 目录或章节读取失败的原因（优先用后端返回的 message，如「文件不完整或已损坏：…」） */
  const loadError = ref('')
  /** 离线相关提示（书未下载 / 本章未缓存 / 被整理版取代 / 已不在书库 / 已下载的书有更新） */
  const offlineNotice = ref<OfflineNotice | null>(null)
  /** 本次打开用的是本机目录（连不上服务器时回退） */
  const isOfflineMode = ref(false)
  /** 书名 / 作者：阅读页另行读取后传进来，写入本机记录供离线列表显示 */
  let bookMeta: { title: string; author?: string } | null = null
  /** 断网打开时从本机恢复的位置：没离开这里就不重新保存，免得用「现在」的 readAt 盖过服务器上更新的进度 */
  let restoredOffline: { chapterIndex: number; paragraphIndex: number } | null = null

  // PDF 不提供离线：不写本机、不预取
  const offlineCapable = () => bookFormat.value.toLowerCase() !== 'pdf'

  const currentChapter = computed(() => chapters.value[currentChapterIndex.value])

  /** 书被取代 / 已不在书库：删掉本机数据并提示。返回 true 表示已处理 */
  async function handleBookMissing(err: unknown): Promise<boolean> {
    const replacedBy = bookReplacedBy(err)
    if (replacedBy) {
      await deleteBookData(bookId).catch(() => {})
      offlineNotice.value = { kind: 'replaced', replacedBy }
      return true
    }
    if (isBookGone(err)) {
      await deleteBookData(bookId).catch(() => {})
      offlineNotice.value = { kind: 'gone' }
      return true
    }
    return false
  }

  /** 联网拿到目录后同步本机记录：version 变了就作废旧章节（已下载的书标为「书已更新」） */
  async function syncLocalBook(version: string) {
    const now = Date.now()
    const old = await getBook(bookId)
    const base = { chapters: toRaw(chapters.value), totalChapters: chapters.value.length, format: bookFormat.value, lastReadAt: now }
    if (old && old.version === version) {
      await patchBook(bookId, { ...base, ...(bookMeta || {}) })
      if (old.fullStatus === 'outdated') offlineNotice.value = { kind: 'outdated' }
    } else {
      if (old) await deleteBookData(bookId)
      const book = newOfflineBook({
        bookId, title: bookMeta?.title ?? old?.title ?? '', author: bookMeta?.author ?? old?.author,
        version, chapters: base.chapters, format: base.format, lastReadAt: now, mode: old?.mode ?? 'auto',
      })
      if (old?.mode === 'full') {
        book.fullStatus = 'outdated'
        offlineNotice.value = { kind: 'outdated' }
      }
      await putBook(book)
    }
    await evictAutoBooks()
  }

  /** 返回 false 表示目录读取失败，原因见 loadError */
  async function loadChapters(): Promise<boolean> {
    chaptersLoading.value = true
    try {
      const resp = await readerApi.getChapters(bookId)
      const data = resp.data.data
      chapters.value = data?.chapters || []
      bookFormat.value = data?.format || ''
      pdfUsePlugin.value = !!data?.pdfUsePlugin
      if (offlineCapable()) {
        // 本机存储出错（隐私模式、空间不足等）不影响在线阅读
        await syncLocalBook(data?.version || '').catch(err => console.warn('[offline] sync book failed', err))
      }
      return true
    } catch (err) {
      // 文件暂时读不到（FILE_UNAVAILABLE）与断网一样回退本机，绝不删本机数据
      const unavailable = isFileUnavailable(err)
      if (isOfflineLike(err) || unavailable) {
        const local = await getBook(bookId).catch(() => undefined)
        if (local) {
          chapters.value = local.chapters
          bookFormat.value = local.format
          pdfUsePlugin.value = false
          isOfflineMode.value = true
          if (local.fullStatus === 'outdated') offlineNotice.value = { kind: 'outdated' }
          return true
        }
        if (unavailable) {
          loadError.value = errorMessage(err, '无法读取章节')
          return false
        }
        offlineNotice.value = { kind: 'not-downloaded' }
        loadError.value = '这本书还没有下载，需要联网'
        return false
      }
      await handleBookMissing(err)
      loadError.value = errorMessage(err, '无法读取章节')
      return false
    } finally {
      chaptersLoading.value = false
    }
  }

  /** 本机优先取章：命中直接用；否则请求接口并写入本机 */
  async function readChapter(index: number): Promise<string> {
    const local = offlineCapable() ? await getChapter(bookId, index).catch(() => undefined) : undefined
    if (local !== undefined) return local
    try {
      const resp = await readerApi.getChapterContent(bookId, index)
      const content = resp.data.data?.content || ''
      if (offlineCapable()) await putChapter(bookId, index, content).catch(err => console.warn('[offline] save chapter failed', err))
      return content
    } catch (err) {
      if (isOfflineLike(err)) {
        offlineNotice.value = { kind: 'chapter-missing' }
        throw new OfflineReadError('本章还没缓存，联网后再看')
      }
      await handleBookMissing(err)
      throw err
    }
  }

  function chapterLoaded(index: number) {
    if (offlineNotice.value?.kind === 'chapter-missing') offlineNotice.value = null
    if (!offlineCapable() || serverUnreachable.value) return
    prefetchAfter(bookId, index, chapters.value.length, async i =>
      (await readerApi.getChapterContent(bookId, i)).data.data?.content || '')
  }

  /** 恢复联网：离线打开的会话解除离线模式（重新拉目录并做 version 检查），并从当前章重新预取 */
  async function onBackOnline() {
    if (isOfflineMode.value && offlineCapable()) {
      try {
        const data = (await readerApi.getChapters(bookId)).data.data
        chapters.value = data?.chapters || chapters.value
        await syncLocalBook(data?.version || '').catch(err => console.warn('[offline] sync book failed', err))
        isOfflineMode.value = false
      } catch (err) {
        await handleBookMissing(err)  // 离线期间书被取代 / 删除
        return  // 仍连不上：保持离线模式，等下一次恢复
      }
    }
    if (currentContent.value) chapterLoaded(currentChapterIndex.value)
  }
  const onOnline = () => { void onBackOnline() }
  window.addEventListener('online', onOnline)
  const stopWatch = watch(serverUnreachable, (now, before) => { if (before && !now) void onBackOnline() })
  /** 阅读页卸载时调用：解除联网恢复的监听 */
  function dispose() {
    window.removeEventListener('online', onOnline)
    stopWatch()
  }

  // 章节请求序号：慢网下连续切章时，只采用最后一次请求的结果，避免旧响应覆盖新章节
  let chapterRequestSeq = 0

  /** 返回 true 表示结果已生效；false 表示期间又发起了新的切章请求，本次结果被丢弃 */
  async function loadChapter(index: number): Promise<boolean> {
    const seq = ++chapterRequestSeq
    loading.value = true
    try {
      const content = await readChapter(index)
      if (seq !== chapterRequestSeq) return false
      currentContent.value = content
      currentChapterIndex.value = index
      loadError.value = ''
      chapterLoaded(index)
      return true
    } catch (err) {
      if (seq !== chapterRequestSeq) return false
      loadError.value = errorMessage(err, '无法读取章节内容')
      return false
    } finally {
      if (seq === chapterRequestSeq) loading.value = false
    }
  }

  type LocalProgress = NonNullable<OfflineBook['lastProgress']>
  const fromLocal = (p: LocalProgress): ReadingProgress => ({
    hasProgress: true, chapterIndex: p.chapterIndex, chapterTitle: p.chapterTitle, scrollTop: p.scrollTop,
    paragraphIndex: p.paragraphIndex, paragraphOffset: p.paragraphOffset, updatedAt: p.readAt,
  })

  /** 联网取服务器进度，与本机 outbox 比较 readAt 取较新的；离线用 outbox 或本机最后位置 */
  async function loadProgress() {
    // 打开阅读器时补传积压的进度（不等结果）
    flushOutbox().catch(() => {})
    // 先读 outbox 再请求服务器：补传若在这之后完成，服务器的结果已包含它，不会两头落空
    const pending = (await listOutbox().catch(() => [])).find(e => e.bookId === bookId)
    let server: ReadingProgress | null
    try {
      server = (await readerApi.getProgress(bookId)).data.data || null
    } catch (err) {
      if (!isOfflineLike(err)) throw err
      const last = pending ?? (await getBook(bookId).catch(() => undefined))?.lastProgress
      progress.value = last ? fromLocal(last) : { chapterIndex: 0, scrollTop: 0 }
      restoredOffline = last ? { chapterIndex: last.chapterIndex, paragraphIndex: last.paragraphIndex } : null
      currentChapterIndex.value = progress.value.chapterIndex
      return
    }
    const serverTime = server?.hasProgress === false ? null : parseServerTime(server?.updatedAt)
    const pendingTime = parseServerTime(pending?.readAt)
    const useLocal = pending && pendingTime && (!serverTime || pendingTime.getTime() > serverTime.getTime())
    progress.value = useLocal ? fromLocal(pending) : (server || { chapterIndex: 0, scrollTop: 0 })
    currentChapterIndex.value = progress.value.chapterIndex
  }

  async function handleSaveResult(result: SaveResult) {
    if (result === 'gone') offlineNotice.value = { kind: 'gone' }
    else if (result === 'replaced') {
      // 保存进度的响应里没带新书 id：再问一次目录接口拿 replacedBy
      const replacedBy = await readerApi.getChapters(bookId).then(() => null, err => bookReplacedBy(err))
      offlineNotice.value = { kind: 'replaced', replacedBy: replacedBy || undefined }
    }
  }

  /** 进度一律先存本机 outbox 再发请求（断网不丢），同时记为本机最后位置 */
  async function persistProgress(chapterIndex: number, scrollTop: number, anchor: ReadingAnchor | undefined, onHide = false) {
    if (!savingAllowed()) return
    if (restoredOffline) {
      // 不带位置的保存（瀑布流关闭时）只看章节
      const unchanged = chapterIndex === restoredOffline.chapterIndex
        && (!anchor || anchor.paragraphIndex === restoredOffline.paragraphIndex)
      if (unchanged) return
      restoredOffline = null
    }
    anchor = anchor || { paragraphIndex: 0, paragraphOffset: 0 }
    const p = {
      chapterIndex, chapterTitle: chapters.value[chapterIndex]?.title || '', scrollTop,
      paragraphIndex: anchor.paragraphIndex, paragraphOffset: anchor.paragraphOffset,
    }
    if (offlineCapable()) patchBook(bookId, { lastProgress: { ...p, readAt: new Date().toISOString() } }).catch(() => {})
    const result = await saveProgressWithOutbox(bookId, p, { onHide })
    await handleSaveResult(result)
  }

  async function saveProgress(scrollTop: number, anchor?: ReadingAnchor) {
    await persistProgress(currentChapterIndex.value, scrollTop, anchor)
  }

  function saveProgressOnHide(scrollTop: number, anchor: ReadingAnchor) {
    persistProgress(currentChapterIndex.value, scrollTop, anchor, true).catch(() => {})
  }

  async function loadBookmarks() {
    try {
      const resp = await readerApi.getBookmarks(bookId)
      bookmarks.value = resp.data.data || []
      if (offlineCapable()) putBookmarksSnapshot(bookId, bookmarks.value).catch(() => {})
    } catch (err) {
      if (!isOfflineLike(err)) throw err
      bookmarks.value = (await getBookmarksSnapshot(bookId).catch(() => undefined)) || []
    }
  }

  async function addBookmark(scrollTop: number, note?: string) {
    try {
      await readerApi.addBookmark(bookId, currentChapterIndex.value, Math.floor(scrollTop), note)
    } catch (err) {
      if (!isNetworkFailure(err)) throw err
      ElMessage.warning('需要联网才能添加书签')
      return
    }
    await loadBookmarks()
    ElMessage.success('书签已添加')
  }

  async function deleteBookmark(id: string) {
    await readerApi.deleteBookmark(bookId, id)
    bookmarks.value = bookmarks.value.filter(b => b.id !== id)
    ElMessage.success('书签已删除')
  }

  // ── 划线 / 批注 ──
  async function loadHighlights() {
    try {
      const resp = await readerApi.getHighlights(bookId)
      highlights.value = resp.data.data || []
    } catch (err) {
      // 离线阅读时划线不缓存：不显示划线，也不报错
      if (!isOfflineLike(err)) throw err
      highlights.value = []
    }
  }

  async function addHighlight(chapterIndex: number, anchor: TextAnchor, text: string, note?: string): Promise<Highlight> {
    const resp = await readerApi.createHighlight(bookId, { chapterIndex, startOffset: anchor.start, endOffset: anchor.end, text, note })
    const created = resp.data.data!
    highlights.value = [...highlights.value, created]
    return created
  }

  async function setHighlightNote(id: string, note: string | null) {
    const resp = await readerApi.updateHighlightNote(bookId, id, note)
    const updated = resp.data.data!
    highlights.value = highlights.value.map(h => h.id === id ? updated : h)
  }

  async function removeHighlight(id: string) {
    await readerApi.deleteHighlight(bookId, id)
    highlights.value = highlights.value.filter(h => h.id !== id)
  }

  /** 瀑布流按章取内容：同样本机优先，并预取后续章节 */
  async function fetchChapterContent(index: number): Promise<string> {
    const content = await readChapter(index)
    chapterLoaded(index)
    return content
  }

  async function prevChapter() {
    if (currentChapterIndex.value > 0) {
      if (!await loadChapter(currentChapterIndex.value - 1)) return
      await persistProgress(currentChapterIndex.value, 0, { paragraphIndex: 0, paragraphOffset: 0 })
    }
  }

  async function nextChapter() {
    if (currentChapterIndex.value < chapters.value.length - 1) {
      if (!await loadChapter(currentChapterIndex.value + 1)) return
      await persistProgress(currentChapterIndex.value, 0, { paragraphIndex: 0, paragraphOffset: 0 })
    }
  }

  /** 阅读页读到书名 / 作者后传进来：写入本机记录（离线书架、离线下载页显示用） */
  function setBookMeta(meta: { title: string; author?: string }) {
    bookMeta = meta
    patchBook(bookId, meta).catch(() => {})
  }

  /** 离线时书名读不到：用本机记录里的 */
  async function localBookMeta(): Promise<{ title: string; author?: string } | null> {
    const b = await getBook(bookId).catch(() => undefined)
    return b ? { title: b.title, author: b.author } : null
  }

  return {
    chapters, currentChapterIndex, currentContent, bookmarks, progress,
    loading, chaptersLoading, currentChapter, bookFormat, pdfUsePlugin, progressMode, loadError,
    loadChapters, loadChapter, fetchChapterContent, loadProgress, saveProgress, saveProgressOnHide,
    loadBookmarks, addBookmark, deleteBookmark, prevChapter, nextChapter,
    highlights, loadHighlights, addHighlight, setHighlightNote, removeHighlight,
    offlineNotice, isOfflineMode, setBookMeta, localBookMeta, dispose,
  }
}
