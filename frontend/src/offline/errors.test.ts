import { describe, it, expect } from 'vitest'
import { bookReplacedBy, isBookGone, isNetworkFailure } from '@/offline/errors'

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
  it('isNetworkFailure 透传', () => {
    expect(isNetworkFailure({ isAxiosError: true, code: 'ERR_NETWORK' })).toBe(true)
    expect(isNetworkFailure(resp(500, 'X'))).toBe(false)
  })
})
