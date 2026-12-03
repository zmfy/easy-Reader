// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { prefetchAfter, cancelPrefetch } from '@/offline/prefetch'
import { putBook, putChapter, getChapter, cachedIndexes, deleteUserDb, type OfflineBook } from '@/offline/db'

const book = (o: Partial<OfflineBook> = {}): OfflineBook => ({
  bookId: 'b1', title: 'T', format: 'txt', version: 'v1', chapters: [], totalChapters: 100,
  downloadedChapters: 0, bytes: 0, mode: 'auto', lastReadAt: 1, ...o,
})

beforeEach(async () => {
  localStorage.setItem('accessToken', `h.${btoa(JSON.stringify({ userId: 'u1' }))}.s`)
  await deleteUserDb('u1')
  await putBook(book())
})
afterEach(() => cancelPrefetch())

describe('prefetchAfter', () => {
  it('预取 fromIndex 之后 20 章中缺失的，顺序执行', async () => {
    await putChapter('b1', 6, 'have')
    const calls: number[] = []
    let inFlight = 0
    let maxInFlight = 0
    const fetcher = vi.fn(async (i: number) => {
      calls.push(i)
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise(r => setTimeout(r, 1))
      inFlight--
      return `c${i}`
    })
    prefetchAfter('b1', 5, 100, fetcher)
    await vi.waitFor(async () => expect((await cachedIndexes('b1')).size).toBe(20), { timeout: 3000 })
    const expected = Array.from({ length: 20 }, (_, k) => 6 + k).filter(i => i !== 6)
    expect(calls).toEqual(expected)
    expect(maxInFlight).toBe(1)
    expect(await getChapter('b1', 25)).toBe('c25')
    expect(await getChapter('b1', 26)).toBeUndefined()
  })

  it('某章失败 → 停止本轮', async () => {
    const fetcher = vi.fn(async (i: number) => {
      if (i === 3) throw new Error('net')
      return `c${i}`
    })
    prefetchAfter('b1', 0, 100, fetcher)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledWith(3), { timeout: 3000 })
    await new Promise(r => setTimeout(r, 50))
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect([...(await cachedIndexes('b1'))].sort((a, b) => a - b)).toEqual([1, 2])
  })

  it('新一轮开始后旧一轮不再继续写入', async () => {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const oldFetcher = vi.fn(async (i: number) => { await gate; return `old${i}` })
    prefetchAfter('b1', 0, 100, oldFetcher)
    await vi.waitFor(() => expect(oldFetcher).toHaveBeenCalledTimes(1), { timeout: 3000 })

    const newFetcher = vi.fn(async (i: number) => `new${i}`)
    prefetchAfter('b1', 50, 100, newFetcher)
    release()
    await vi.waitFor(async () => expect((await cachedIndexes('b1')).size).toBe(20), { timeout: 3000 })
    expect(oldFetcher).toHaveBeenCalledTimes(1)
    expect(await getChapter('b1', 1)).toBeUndefined()
    expect(await getChapter('b1', 51)).toBe('new51')
  })

  it('不超出 total', async () => {
    const fetcher = vi.fn(async (i: number) => `c${i}`)
    prefetchAfter('b1', 95, 100, fetcher)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4), { timeout: 3000 })
    await new Promise(r => setTimeout(r, 50))
    expect(fetcher.mock.calls.map(c => c[0])).toEqual([96, 97, 98, 99])
  })
})
