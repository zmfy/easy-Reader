// legacy 构建兼容较旧的手机浏览器
import { getDocument, GlobalWorkerOptions, PDFDataRangeTransport, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { fetchRangeWithRetry, parseContentRangeTotal, type RangeFetcher } from './pdf-range'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

// 由 vite.config.ts 的 pdfjsAssets 插件提供（开发）/ 复制到 dist（构建）
const ASSET_BASE = `${import.meta.env.BASE_URL}pdfjs/`

export type { PDFDocumentProxy }

/** 从完整文件数据打开 PDF；data 会被转移给 worker，调用方之后不能再使用它 */
const ASSET_OPTIONS = {
  cMapUrl: `${ASSET_BASE}cmaps/`,
  cMapPacked: true,
  standardFontDataUrl: `${ASSET_BASE}standard_fonts/`,
  wasmUrl: `${ASSET_BASE}wasm/`,
  iccUrl: `${ASSET_BASE}iccs/`,
}

export function openPdfDocument(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  return getDocument({ data: new Uint8Array(data), ...ASSET_OPTIONS }).promise
}

// 片段大小（pdf.js 默认值）：打开时要读散在各处的页面对象，片段小下载量就小；相邻片段 pdf.js 会合并成一次请求
const RANGE_CHUNK = 64 * 1024

/** pdf.js 需要哪段就经 fetchRange 取哪段（走 axios，沿用登录令牌与自动续期） */
class RangedTransport extends PDFDataRangeTransport {
  private aborted = false
  constructor(length: number, initialData: Uint8Array, private fetchRange: RangeFetcher) {
    super(length, initialData)
  }

  override requestDataRange(begin: number, end: number) {
    fetchRangeWithRetry(this.fetchRange, begin, end).then(
      (buf) => { if (!this.aborted) this.onDataRange(begin, new Uint8Array(buf)) },
      (err) => { if (!this.aborted) console.error('[pdf] range request failed', begin, end, err) },
    )
  }

  override abort() {
    this.aborted = true
  }
}

/**
 * 分段打开 PDF：先取开头一段拿到文件大小，之后只取正在看的页需要的部分，大文件也能很快打开。
 * 服务器不支持 Range（返回 200 整个文件）或文件很小，就直接按整本打开。
 */
export async function openPdfDocumentRanged(fetchRange: RangeFetcher): Promise<PDFDocumentProxy> {
  const first = await fetchRange(0, RANGE_CHUNK)
  if (first.status === 200) return openPdfDocument(first.data)
  const total = parseContentRangeTotal(first.contentRange)
  if (first.status !== 206) throw new Error(`unexpected status ${first.status}`)
  if (total === null) {
    // 拿不到总大小（如代理去掉了 Content-Range）：退回整本读取
    return openPdfDocument((await fetchRange(0, Number.MAX_SAFE_INTEGER)).data)
  }
  if (first.data.byteLength >= total) return openPdfDocument(first.data)

  const transport = new RangedTransport(total, new Uint8Array(first.data), fetchRange)
  return getDocument({
    range: transport,
    rangeChunkSize: RANGE_CHUNK,
    // 不在后台把整本陆续下载完：只取翻到的页，省流量和内存
    disableAutoFetch: true,
    ...ASSET_OPTIONS,
  }).promise
}
