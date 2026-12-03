export { isNetworkFailure } from '@/utils/network-status'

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
