import { getBook, hasChapter, putChapter } from './db'

const AHEAD = 20

// 轮次号：新一轮开始（或取消）后，旧一轮在下一个检查点自行退出，不再写入
let round = 0

function whenIdle(fn: () => void): void {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback
  if (ric) ric(fn)
  else setTimeout(fn, 300)
}

async function run(my: number, bookId: string, fromIndex: number, total: number, fetcher: (i: number) => Promise<string>): Promise<void> {
  const end = Math.min(total - 1, fromIndex + AHEAD)
  for (let i = fromIndex + 1; i <= end; i++) {
    if (my !== round) return
    if (await hasChapter(bookId, i)) continue
    // 书的本机记录没了（被取代 / 删除 / 版本作废中）：不写孤立章节
    if (my !== round || !(await getBook(bookId))) return
    let content: string
    try {
      content = await fetcher(i)
    } catch {
      return  // 任一章失败（断网等）即停止本轮
    }
    if (my !== round) return
    try {
      await putChapter(bookId, i, content)
    } catch {
      return  // 存储空间不足等：停止，不影响阅读
    }
  }
}

/** 空闲时顺序预取 fromIndex 之后 20 章中本机缺失的章节；PDF 不调用 */
export function prefetchAfter(bookId: string, fromIndex: number, total: number, fetcher: (i: number) => Promise<string>): void {
  const my = ++round
  whenIdle(() => {
    if (my !== round) return
    run(my, bookId, fromIndex, total, fetcher).catch(() => {})
  })
}

export function cancelPrefetch(): void {
  round++
}
