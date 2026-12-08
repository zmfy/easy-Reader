import http from './http'
import type { ApiResponse, User } from '@/types'

export interface LoginPayload {
  username: string
  password: string
}

export interface RegisterPayload {
  username: string
  password: string
  inviteCode?: string
}

export interface AuthData {
  user: User
  accessToken: string
  refreshToken: string
}

export const authApi = {
  login: (payload: LoginPayload) =>
    http.post<ApiResponse<AuthData>>('/auth/login', payload),

  logout: () =>
    http.post<ApiResponse<null>>('/auth/logout'),

  register: (payload: RegisterPayload) =>
    http.post<ApiResponse<AuthData>>('/auth/register', payload),

  me: () =>
    http.get<ApiResponse<User>>('/auth/me'),

  // allowWeak：用户已确认使用简单密码的风险，后端只校验长度
  changePassword: (currentPassword: string, newPassword: string, allowWeak = false) =>
    http.post<ApiResponse<AuthData>>('/auth/password', { currentPassword, newPassword, ...(allowWeak ? { allowWeak: true } : {}) }),

  refresh: (refreshToken: string) =>
    http.post<ApiResponse<{ accessToken: string; refreshToken: string }>>('/auth/refresh', { refreshToken }),
}
