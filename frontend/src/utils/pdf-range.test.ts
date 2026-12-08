import { describe, it, expect, vi } from 'vitest'
import { fetchRangeWithRetry, parseContentRangeTotal } from './pdf-range'

describe('parseContentRangeTotal', () => {
  it('取出总大小', () => {
    expect(parseContentRangeTotal('bytes 0-262143/157286400')).toBe(157286400)
    expect(parseContentRangeTotal(' bytes 10-29/100 ')).toBe(100)
  })
  it('格式不对或大小未知时返回 null', () => {
    expect(parseContentRangeTotal(undefined)).toBeNull()
    expect(parseContentRangeTotal('bytes 0-10/*')).toBeNull()
    expect(parseContentRangeTotal('bytes */100')).toBeNull()
    expect(parseContentRangeTotal('garbage')).toBeNull()
  })
})

describe('fetchRangeWithRetry', () => {
  const buf = (n: number) => new Uint8Array(Array.from({ length: n }, (_, i) => i)).buffer

  it('206 直接返回片段', async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 206, data: buf(4) })
    expect((await fetchRangeWithRetry(fetcher, 10, 14)).byteLength).toBe(4)
    expect(fetcher).toHaveBeenCalledWith(10, 14)
  })

  it('200（服务器返回整个文件）时截出需要的部分', async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 200, data: buf(20) })
    expect(Array.from(new Uint8Array(await fetchRangeWithRetry(fetcher, 5, 8)))).toEqual([5, 6, 7])
  })

  it('失败后重试，成功即返回', async () => {
    const fetcher = vi.fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ status: 206, data: buf(2) })
    expect((await fetchRangeWithRetry(fetcher, 0, 2, 3, 0)).byteLength).toBe(2)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('一直失败则抛出最后的错误', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('down'))
    await expect(fetchRangeWithRetry(fetcher, 0, 2, 3, 0)).rejects.toThrow('down')
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
})
