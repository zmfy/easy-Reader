// PDF 分段读取用的小工具（不依赖 pdf.js，便于单测）

/** 一次取一段的回应：status 206 = 分段；200 = 服务器忽略了 Range，返回的是整个文件 */
export interface RangeResponse {
  status: number
  data: ArrayBuffer
  contentRange?: string
}

/** 取 [start, end) 这一段 */
export type RangeFetcher = (start: number, end: number) => Promise<RangeResponse>

/** 从 Content-Range（如 "bytes 0-65535/1048576"）取文件总大小；格式不对或总大小未知（*）返回 null */
export function parseContentRangeTotal(header: string | undefined | null): number | null {
  const m = /^bytes\s+\d+-\d+\/(\d+)$/i.exec((header ?? '').trim())
  if (!m) return null
  const total = Number(m[1])
  return Number.isSafeInteger(total) && total > 0 ? total : null
}

/** 取一段，失败时稍等再试（网络抖动、令牌刚好过期续期等），最多 attempts 次 */
export async function fetchRangeWithRetry(
  fetchRange: RangeFetcher, start: number, end: number, attempts = 3, delayMs = 800,
): Promise<ArrayBuffer> {
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      const resp = await fetchRange(start, end)
      if (resp.status === 206) return resp.data
      // 200：服务器返回了整个文件，截出需要的部分
      if (resp.status === 200) return resp.data.slice(start, end)
      throw new Error(`unexpected status ${resp.status}`)
    } catch (err) {
      lastErr = err
      if (i < attempts - 1) await new Promise(r => setTimeout(r, delayMs * (i + 1)))
    }
  }
  throw lastErr
}
