export { isNetworkFailure } from '@/utils/network-status'

// 离线回退用：没拿到响应，且是连不上 / 超时（地铁里信号「假连接」会挂到超时）。主动取消不算。
// 全局的 isNetworkFailure（决定顶部「没有网络连接」条）保持只认 ERR_NETWORK，避免 AI 慢请求误报断网
export function isOfflineLike(err: unknown): boolean {
  const e = err as { isAxiosError?: boolean; response?: unknown; code?: string } | null
  return !!e?.isAxiosError && !e.response && (e.code === 'ERR_NETWORK' || e.code === 'ECONNABORTED' || e.code === 'ETIMEDOUT')
}

function apiError(err: unknown): { status?: number; code?: string; data?: any } {
  const r = (err as { response?: { status?: number; data?: any } } | null)?.response
  return { status: r?.status, code: r?.data?.code, data: r?.data?.data }
}

// 409 BOOK_REPLACED → 取代它的新书 id
export function bookReplacedBy(err: unknown): string | null {
  const { status, code, data } = apiError(err)
  if (status === 409 && code === 'BOOK_REPLACED') return data?.replacedBy ?? null
  return null
}

// 404 FILE_UNAVAILABLE → 书籍记录还在、文件暂时读不到（如 NAS 未挂载）：不能删本机数据，按连不上处理
export function isFileUnavailable(err: unknown): boolean {
  const { status, code } = apiError(err)
  return status === 404 && code === 'FILE_UNAVAILABLE'
}

// 404 RESOURCE_NOT_FOUND → 书已不存在
export function isBookGone(err: unknown): boolean {
  const { status, code } = apiError(err)
  return status === 404 && code === 'RESOURCE_NOT_FOUND'
}
