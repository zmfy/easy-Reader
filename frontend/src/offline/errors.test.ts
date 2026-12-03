import { describe, it, expect } from 'vitest'
import { bookReplacedBy, isBookGone, isNetworkFailure, isFileUnavailable, isOfflineLike } from '@/offline/errors'

const resp = (status: number, code: string, data?: unknown) => ({ isAxiosError: true, response: { status, data: { code, data } } })

describe('offline errors', () => {
  it('bookReplacedBy：409 BOOK_REPLACED 返回新书 id，其它为 null', () => {
    expect(bookReplacedBy(resp(409, 'BOOK_REPLACED', { replacedBy: 'b2' }))).toBe('b2')
    expect(bookReplacedBy(resp(409, 'OTHER'))).toBeNull()
    expect(bookReplacedBy(resp(404, 'RESOURCE_NOT_FOUND'))).toBeNull()
    expect(bookReplacedBy(new Error('x'))).toBeNull()
    expect(bookReplacedBy(null)).toBeNull()
  })
  it('isBookGone：仅 404 RESOURCE_NOT_FOUND', () => {
    expect(isBookGone(resp(404, 'RESOURCE_NOT_FOUND'))).toBe(true)
    expect(isBookGone(resp(404, 'OTHER'))).toBe(false)
    expect(isBookGone(resp(409, 'BOOK_REPLACED'))).toBe(false)
    expect(isBookGone(undefined)).toBe(false)
  })
  it('isFileUnavailable：仅 404 FILE_UNAVAILABLE，且不算书已删除', () => {
    expect(isFileUnavailable(resp(404, 'FILE_UNAVAILABLE'))).toBe(true)
    expect(isBookGone(resp(404, 'FILE_UNAVAILABLE'))).toBe(false)
    expect(isFileUnavailable(resp(404, 'RESOURCE_NOT_FOUND'))).toBe(false)
    expect(isFileUnavailable(null)).toBe(false)
  })
  it('isOfflineLike：无响应且 ERR_NETWORK / ECONNABORTED / ETIMEDOUT；有响应或其它 code 不算', () => {
    for (const code of ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT']) expect(isOfflineLike({ isAxiosError: true, code })).toBe(true)
    expect(isOfflineLike({ isAxiosError: true, code: 'ERR_CANCELED' })).toBe(false)
    expect(isOfflineLike({ isAxiosError: true, code: 'ETIMEDOUT', response: { status: 504 } })).toBe(false)
    expect(isOfflineLike(resp(500, 'X'))).toBe(false)
    expect(isOfflineLike(null)).toBe(false)
  })
  it('isNetworkFailure 透传', () => {
    expect(isNetworkFailure({ isAxiosError: true, code: 'ERR_NETWORK' })).toBe(true)
    expect(isNetworkFailure(resp(500, 'X'))).toBe(false)
  })
})
