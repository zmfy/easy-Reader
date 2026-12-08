import http from './http'
import type { ApiResponse, Chapter, ReadingProgress, ReadingAnchor, Bookmark, Highlight, MindNode, ChainItem, ExpandedCandidate, AiRecap, AiAnswer, OrganizeStatus, OrganizeJob, ReaderBookPrefs } from '@/types'

export const readerApi = {
  // 最近读的书（PWA 启动进入）；没有 → data 为 null
  lastRead: () =>
    http.get<ApiResponse<{ bookId: string } | null>>('/reader/last-read'),

  getChapters: (bookId: string) =>
    http.get<ApiResponse<{ chapters: Chapter[]; format: string; pdfUsePlugin?: boolean; version?: string }>>(`/reader/${bookId}/chapters`),

  // 整本下载（浏览器原生 PDF 预览用）：大文件可能超过默认 30 秒，不设超时
  getRaw: (bookId: string) =>
    http.get(`/reader/${bookId}/raw`, { responseType: 'arraybuffer', timeout: 0 }),

  // 分段读取原文件 [start, end)：返回 206 + Content-Range；服务器不支持 Range 时会是 200 + 整个文件
  getRawRange: (bookId: string, start: number, end: number) =>
    http.get<ArrayBuffer>(`/reader/${bookId}/raw`, {
      responseType: 'arraybuffer',
      headers: { Range: `bytes=${start}-${end - 1}` },
      timeout: 120000,
    }),

  getChapterContent: (bookId: string, index: number) =>
    http.get<ApiResponse<{ index: number; content: string }>>(`/reader/${bookId}/chapter/${index}`),

  // 整本下载：从 from 起取 count 章（后端上限 100），内容与单章接口相同（已改写 EPUB 资源地址并净化）
  getOfflineBatch: (bookId: string, from: number, count: number) =>
    http.get<ApiResponse<{ version: string; total: number; chapters: Array<{ index: number; content: string }> }>>(`/reader/${bookId}/offline`, { params: { from, count }, timeout: 120000 }),

  getProgress: (bookId: string) =>
    http.get<ApiResponse<ReadingProgress>>(`/reader/${bookId}/progress`),

  saveProgress: (bookId: string, chapterIndex: number, chapterTitle: string, scrollTop: number, anchor: ReadingAnchor | undefined, readAt: string) =>
    http.post<ApiResponse<ReadingProgress>>(`/reader/${bookId}/progress`, { chapterIndex, chapterTitle, scrollTop, ...anchor, readAt }),

  // 页面切到后台/关闭时使用：keepalive 保证页面卸载后请求仍会发出（axios 请求可能被中断）
  saveProgressOnHide: (bookId: string, chapterIndex: number, chapterTitle: string, scrollTop: number, anchor: ReadingAnchor, readAt: string) => {
    const token = localStorage.getItem('accessToken')
    return fetch(`/api/reader/${bookId}/progress`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ chapterIndex, chapterTitle, scrollTop, ...anchor, readAt }),
    }).catch(() => undefined)
  },

  getBookmarks: (bookId: string) =>
    http.get<ApiResponse<Bookmark[]>>(`/reader/${bookId}/bookmarks`),

  addBookmark: (bookId: string, chapterIndex: number, scrollTop: number, note?: string) =>
    http.post<ApiResponse<Bookmark>>(`/reader/${bookId}/bookmarks`, { chapterIndex, scrollTop, note }),

  // AI 前情提要 / 问书：模型响应可能较慢，单独放宽超时
  recap: (bookId: string, chapterIndex: number, paragraphIndex: number) =>
    http.post<ApiResponse<AiRecap>>(`/reader/${bookId}/recap`, { chapterIndex, paragraphIndex }, { timeout: 180000 }),

  ask: (bookId: string, body: { question: string; chapterIndex: number; paragraphIndex: number; history: Array<{ q: string; a: string }> }) =>
    http.post<ApiResponse<AiAnswer>>(`/reader/${bookId}/ask`, body, { timeout: 180000 }),

  // 听书：合成一段文字的语音（mp3），后端按文本缓存
  tts: (bookId: string, text: string) =>
    http.post<Blob>(`/reader/${bookId}/tts`, { text }, { responseType: 'blob', timeout: 60000 }),

  // 目录「只看章节」偏好（每用户 × 每书）
  getPrefs: (bookId: string) =>
    http.get<ApiResponse<ReaderBookPrefs>>(`/reader/${bookId}/prefs`),

  savePrefs: (bookId: string, prefs: ReaderBookPrefs) =>
    http.put<ApiResponse<ReaderBookPrefs>>(`/reader/${bookId}/prefs`, prefs),

  // TXT 目录 AI 整理：能否发起、最近的任务、上次被拒绝的时间
  getOrganize: (bookId: string) =>
    http.get<ApiResponse<OrganizeStatus>>(`/reader/${bookId}/organize`),

  // 发起整理；已有进行中 / 待审核的任务时返回它（是否联网由「设置 → AI 设置」的联网搜索开关决定）
  requestOrganize: (bookId: string) =>
    http.post<ApiResponse<{ job: OrganizeJob }>>(`/reader/${bookId}/organize`),

  deleteBookmark: (bookId: string, id: string) =>
    http.delete<ApiResponse<null>>(`/reader/${bookId}/bookmarks/${id}`),

  // 划线与批注
  getHighlights: (bookId: string) =>
    http.get<ApiResponse<Highlight[]>>(`/reader/${bookId}/highlights`),

  createHighlight: (bookId: string, body: { chapterIndex: number; startOffset: number; endOffset: number; text: string; note?: string }) =>
    http.post<ApiResponse<Highlight>>(`/reader/${bookId}/highlights`, body),

  updateHighlightNote: (bookId: string, id: string, note: string | null) =>
    http.patch<ApiResponse<Highlight>>(`/reader/${bookId}/highlights/${id}`, { note }),

  deleteHighlight: (bookId: string, id: string) =>
    http.delete<ApiResponse<null>>(`/reader/${bookId}/highlights/${id}`),

  expandHighlight: (bookId: string, highlightId: string, body: { center?: string; path?: string[]; force?: boolean }) =>
    http.post<ApiResponse<{ candidates: ExpandedCandidate[]; cached: boolean }>>(`/reader/${bookId}/highlights/${highlightId}/expand`, body, { timeout: 180000 }),

  getMindNodes: (bookId: string, highlightId?: string) =>
    http.get<ApiResponse<MindNode[]>>(`/reader/${bookId}/mind-nodes`, { params: highlightId ? { highlightId } : undefined }),

  keepMindChain: (bookId: string, highlightId: string, chain: ChainItem[]) =>
    http.post<ApiResponse<MindNode[]>>(`/reader/${bookId}/mind-nodes/keep`, { highlightId, chain }),

  addMindNode: (bookId: string, body: { parentId?: string; chapterIndex?: number; label: string; note?: string }) =>
    http.post<ApiResponse<MindNode>>(`/reader/${bookId}/mind-nodes`, body),

  updateMindNode: (bookId: string, id: string, patch: { label?: string; note?: string | null }) =>
    http.patch<ApiResponse<MindNode>>(`/reader/${bookId}/mind-nodes/${id}`, patch),

  deleteMindNode: (bookId: string, id: string) =>
    http.delete<ApiResponse<{ deleted: number }>>(`/reader/${bookId}/mind-nodes/${id}`),
}
