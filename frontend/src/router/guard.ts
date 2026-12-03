// 断网启动时仍可进入的页面：阅读器、继续阅读、书架、离线下载管理
const OFFLINE_PATHS = [/^\/reader\/[^/]+$/, /^\/continue$/, /^\/shelf$/, /^\/offline$/]

/**
 * 未登录且静默刷新失败时，是否放行：必须是「连不上服务器」导致的失败（令牌被拒仍要登录），
 * 目标是可离线页面，并且 refreshToken 还在
 */
export function allowOfflineEntry(path: string, refreshNetworkFailure: boolean, hasRefreshToken: boolean): boolean {
  return refreshNetworkFailure && hasRefreshToken && OFFLINE_PATHS.some(re => re.test(path))
}
