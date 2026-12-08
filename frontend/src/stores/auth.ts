import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { authApi } from '@/api/auth'
import { isAuthRejection } from '@/api/http'
import type { User } from '@/types'
import { isNetworkFailure } from '@/utils/network-status'
import { flushOutbox } from '@/offline/outbox'
import { currentUserId, deleteUserDb } from '@/offline/db'

// 从 JWT payload 解码过期时间（毫秒），无需额外依赖
function jwtExpiry(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]))
    return (payload.exp as number) * 1000
  } catch {
    return Date.now() + 2 * 60 * 60 * 1000  // 解码失败时按 2 小时
  }
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null)
  const accessToken = ref<string | null>(localStorage.getItem('accessToken'))

  // 用默认密码登录时暂存刚输入的密码（只在内存里），改密码页据此免填「当前密码」；改完或退出即清除
  const pendingCurrentPassword = ref<string | null>(null)

  // 最近一次 tryRefresh 失败是因为连不上服务器（不是令牌被拒）：路由守卫据此放行可离线的页面
  const lastRefreshNetworkFailure = ref(false)

  const isLoggedIn = computed(() => !!accessToken.value)
  const isAdmin = computed(() => user.value?.role === 'admin')

  // ── 主动刷新定时器 ───────────────────────────────────────────
  let refreshTimer: ReturnType<typeof setTimeout> | null = null

  function scheduleRefresh(token: string) {
    if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null }
    const exp = jwtExpiry(token)
    const remaining = exp - Date.now()
    // 在剩余有效期的 80% 时主动刷新（2h token → 约 96 分钟后刷新）
    const delay = remaining * 0.8
    if (delay < 60_000) return  // 剩余不足 1 分钟，不再安排（等 401 兜底）
    refreshTimer = setTimeout(refreshOnTimer, delay)
  }

  const REFRESH_RETRY_MS = 60_000

  async function refreshOnTimer() {
    refreshTimer = null
    const ok = await tryRefresh()
    // 临时故障（断网 / 服务异常）时会话仍保留：稍后重试
    if (!ok && localStorage.getItem('refreshToken')) {
      refreshTimer = setTimeout(refreshOnTimer, REFRESH_RETRY_MS)
    }
  }

  function storeTokens(data: { accessToken: string; refreshToken: string }) {
    accessToken.value = data.accessToken
    localStorage.setItem('accessToken', data.accessToken)
    localStorage.setItem('refreshToken', data.refreshToken)
    scheduleRefresh(data.accessToken)  // 每次存入 token 时重置续期定时器
  }

  function clearTokens() {
    if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null }
    accessToken.value = null
    user.value = null
    pendingCurrentPassword.value = null
    localStorage.removeItem('accessToken')
    localStorage.removeItem('refreshToken')
    localStorage.removeItem('cachedUser')
  }

  async function login(username: string, password: string) {
    const resp = await authApi.login({ username, password })
    const data = resp.data.data!
    user.value = data.user
    pendingCurrentPassword.value = data.user.mustChangePassword ? password : null
    storeTokens(data)
  }

  /** 修改自己的密码：成功后其他设备下线，本机换用返回的新令牌 */
  async function changePassword(currentPassword: string, newPassword: string, allowWeak = false) {
    const resp = await authApi.changePassword(currentPassword, newPassword, allowWeak)
    const data = resp.data.data!
    pendingCurrentPassword.value = null
    user.value = data.user
    storeTokens(data)
  }

  // 主动退出：先把离线读的进度补传（最多等 3 秒），再清除本机离线库和图片缓存；
  // 被动失效（refresh 被拒、跳登录）不走这里，离线数据保留
  async function logout() {
    const userId = currentUserId()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        flushOutbox(),
        new Promise<void>(resolve => { timer = setTimeout(resolve, 3000) }),
      ])
    } catch { /* 补传失败不阻止退出 */ }
    if (timer) clearTimeout(timer)
    try { await authApi.logout() } catch { /* ignore */ }
    clearTokens()
    try { if (userId) await deleteUserDb(userId) } catch { /* ignore */ }
    try { await globalThis.caches?.delete('reader-assets') } catch { /* ignore */ }
  }

  async function fetchMe() {
    try {
      const resp = await authApi.me()
      user.value = resp.data.data!
      try { localStorage.setItem('cachedUser', JSON.stringify(user.value)) } catch { /* ignore */ }
    } catch (err) {
      // 不在这里清 token，让 http 拦截器的 refresh 机制处理 401
      // 断网：同一用户用上次缓存的资料，布局昵称 / isAdmin 照常
      if (isNetworkFailure(err)) {
        try {
          const cached = JSON.parse(localStorage.getItem('cachedUser') || 'null') as User | null
          const uid = currentUserId()
          if (cached && uid && String(cached.id) === uid) user.value = cached
        } catch { /* ignore */ }
      }
    }
  }

  // 有 refreshToken 但 accessToken 缺失或过期时，尝试静默刷新
  async function tryRefresh(): Promise<boolean> {
    const refreshToken = localStorage.getItem('refreshToken')
    if (!refreshToken) return false
    try {
      const resp = await authApi.refresh(refreshToken)
      const data = resp.data.data!
      storeTokens(data)  // 刷新成功后同样重置定时器
      lastRefreshNetworkFailure.value = false
      return true
    } catch (err) {
      // 只有令牌被服务端拒绝才清除会话；断网、5xx、429 时保留，避免被误踢回登录页
      const rejected = isAuthRejection(err)
      lastRefreshNetworkFailure.value = !rejected
      if (rejected) clearTokens()
      return false
    }
  }

  // 应用启动时，若 localStorage 已有 token，立即安排续期定时器
  const existingToken = localStorage.getItem('accessToken')
  if (existingToken) {
    scheduleRefresh(existingToken)
  }

  return { user, accessToken, pendingCurrentPassword, isLoggedIn, isAdmin, lastRefreshNetworkFailure, login, logout, changePassword, fetchMe, storeTokens, clearTokens, tryRefresh }
})
