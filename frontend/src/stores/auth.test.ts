import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v) },
  removeItem: (k: string) => { store.delete(k) },
})

const refreshMock = vi.fn()
const logoutApiMock = vi.fn()
const meMock = vi.fn()
vi.mock('@/api/auth', () => ({ authApi: { refresh: (t: string) => refreshMock(t), logout: () => logoutApiMock(), me: () => meMock() } }))
const flushOutboxMock = vi.fn()
const deleteUserDbMock = vi.fn()
const currentUserIdMock = vi.fn()
const cacheDeleteMock = vi.fn()
vi.mock('@/offline/outbox', () => ({ flushOutbox: () => flushOutboxMock() }))
vi.mock('@/offline/db', () => ({ deleteUserDb: (id: string) => deleteUserDbMock(id), currentUserId: () => currentUserIdMock() }))

import { useAuthStore } from './auth'

const axiosError = (status?: number) => Object.assign(new Error('request failed'), {
  isAxiosError: true,
  response: status ? { status } : undefined,
})

describe('auth store tryRefresh', () => {
  beforeEach(() => {
    store.clear()
    store.set('refreshToken', 'old-refresh')
    refreshMock.mockReset()
    setActivePinia(createPinia())
  })

  it('logs out when the server rejects the refresh token (401)', async () => {
    refreshMock.mockRejectedValue(axiosError(401))
    expect(await useAuthStore().tryRefresh()).toBe(false)
    expect(store.get('refreshToken')).toBeUndefined()
  })

  it.each([
    ['network error', undefined],
    ['server error', 503],
    ['rate limited', 429],
  ])('keeps the session on a transient failure (%s)', async (_label, status) => {
    refreshMock.mockRejectedValue(axiosError(status))
    expect(await useAuthStore().tryRefresh()).toBe(false)
    expect(store.get('refreshToken')).toBe('old-refresh')
  })
})

describe('auth store logout 清理本机离线数据', () => {
  beforeEach(() => {
    store.clear()
    logoutApiMock.mockReset().mockResolvedValue({})
    flushOutboxMock.mockReset()
    deleteUserDbMock.mockReset().mockResolvedValue(undefined)
    cacheDeleteMock.mockReset().mockResolvedValue(true)
    currentUserIdMock.mockReset().mockReturnValue('u7')
    vi.stubGlobal('caches', { delete: cacheDeleteMock })
    setActivePinia(createPinia())
  })

  it('logout：先补传 outbox，再删当前用户离线库和 reader-assets 缓存', async () => {
    const order: string[] = []
    flushOutboxMock.mockImplementation(async () => { order.push('flush') })
    logoutApiMock.mockImplementation(async () => { order.push('api') })
    deleteUserDbMock.mockImplementation(async () => { order.push('deleteDb') })
    cacheDeleteMock.mockImplementation(async () => { order.push('cache'); return true })
    store.set('accessToken', 'a')
    await useAuthStore().logout()
    expect(order).toEqual(['flush', 'api', 'deleteDb', 'cache'])
    expect(deleteUserDbMock).toHaveBeenCalledWith('u7')
    expect(cacheDeleteMock).toHaveBeenCalledWith('reader-assets')
    expect(store.get('accessToken')).toBeUndefined()
  })

  it('logout：补传超过 3 秒不阻塞退出', async () => {
    vi.useFakeTimers()
    try {
      flushOutboxMock.mockReturnValue(new Promise(() => {}))
      const p = useAuthStore().logout()
      await vi.advanceTimersByTimeAsync(3000)
      await p
      expect(deleteUserDbMock).toHaveBeenCalledWith('u7')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('auth store fetchMe 断网使用 cachedUser', () => {
  const me = { id: 'u7', username: 'amy', role: 'admin' }
  beforeEach(() => {
    store.clear()
    meMock.mockReset()
    currentUserIdMock.mockReset().mockReturnValue('u7')
    setActivePinia(createPinia())
  })

  it('fetchMe 断网 → 使用 cachedUser（同一用户）', async () => {
    meMock.mockResolvedValueOnce({ data: { data: me } })
    await useAuthStore().fetchMe()
    expect(JSON.parse(store.get('cachedUser')!)).toEqual(me)

    setActivePinia(createPinia())
    const auth = useAuthStore()
    meMock.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' }))
    await auth.fetchMe()
    expect(auth.user).toEqual(me)
    expect(auth.isAdmin).toBe(true)
  })

  it('fetchMe 断网但 cachedUser 属于别的用户 → 不使用；clearTokens 删除 cachedUser', async () => {
    store.set('cachedUser', JSON.stringify({ ...me, id: 'other' }))
    meMock.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' }))
    const auth = useAuthStore()
    await auth.fetchMe()
    expect(auth.user).toBeNull()
    auth.clearTokens()
    expect(store.has('cachedUser')).toBe(false)
  })

  it('tryRefresh：网络失败置 lastRefreshNetworkFailure，被拒则不置', async () => {
    store.set('refreshToken', 'r')
    const auth = useAuthStore()
    refreshMock.mockRejectedValueOnce(axiosError(undefined))
    await auth.tryRefresh()
    expect(auth.lastRefreshNetworkFailure).toBe(true)
    refreshMock.mockRejectedValueOnce(axiosError(401))
    await auth.tryRefresh()
    expect(auth.lastRefreshNetworkFailure).toBe(false)
  })
})
