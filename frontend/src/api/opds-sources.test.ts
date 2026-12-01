import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./http', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))
import http from './http'
import { opdsSourcesApi } from './opds-sources'

const get = http.get as unknown as ReturnType<typeof vi.fn>

describe('opdsSourcesApi', () => {
  beforeEach(() => get.mockReset())

  // 搜索最多连着请求书源三次（每次 15 秒），默认 30 秒会提前超时
  it('浏览和搜索放宽到 60 秒超时', () => {
    opdsSourcesApi.search('s1', '三体')
    expect(get).toHaveBeenCalledWith('/opds-sources/s1/search', { params: { q: '三体' }, timeout: 60000 })
    opdsSourcesApi.feed('s1', 'http://nas/opds/x')
    expect(get).toHaveBeenLastCalledWith('/opds-sources/s1/feed', { params: { url: 'http://nas/opds/x' }, timeout: 60000 })
    opdsSourcesApi.feed('s1')
    expect(get).toHaveBeenLastCalledWith('/opds-sources/s1/feed', { params: undefined, timeout: 60000 })
  })
})
