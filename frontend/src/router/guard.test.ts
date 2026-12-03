import { describe, it, expect } from 'vitest'
import { allowOfflineEntry } from './guard'

describe('allowOfflineEntry', () => {
  it('守卫：刷新因网络失败 + 去 /reader → 放行；刷新被拒 → 跳登录', () => {
    expect(allowOfflineEntry('/reader/b1', true, true)).toBe(true)
    expect(allowOfflineEntry('/continue', true, true)).toBe(true)
    expect(allowOfflineEntry('/shelf', true, true)).toBe(true)
    expect(allowOfflineEntry('/offline', true, true)).toBe(true)
    // 令牌被拒（非网络失败）
    expect(allowOfflineEntry('/reader/b1', false, true)).toBe(false)
    // refreshToken 已不在
    expect(allowOfflineEntry('/reader/b1', true, false)).toBe(false)
    // 不可离线的页面
    expect(allowOfflineEntry('/library', true, true)).toBe(false)
    expect(allowOfflineEntry('/book/b1', true, true)).toBe(false)
    expect(allowOfflineEntry('/settings', true, true)).toBe(false)
  })
})
