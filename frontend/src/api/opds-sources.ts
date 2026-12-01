import http from './http'
import type { ApiResponse, OpdsSource, OpdsFeed, OpdsImportItem, OpdsImportJob } from '@/types'

export interface OpdsSourceForm {
  name: string
  url: string
  username?: string | null
  /** 编辑时：空串 / 不传 = 不改，null = 清除已保存的密码 */
  password?: string | null
}

/** 外部 OPDS 书源（仅管理员）：书源管理、浏览、搜索、导入到书库 */
export const opdsSourcesApi = {
  list: () => http.get<ApiResponse<OpdsSource[]>>('/opds-sources'),
  create: (data: OpdsSourceForm) => http.post<ApiResponse<OpdsSource>>('/opds-sources', data),
  update: (id: string, data: Partial<OpdsSourceForm>) => http.put<ApiResponse<OpdsSource>>(`/opds-sources/${id}`, data),
  remove: (id: string) => http.delete<ApiResponse<null>>(`/opds-sources/${id}`),

  /** 连接测试：用已保存的书源配置取首页 */
  test: (id: string) =>
    http.post<ApiResponse<{ ok: true; title: string } | { ok: false; reason: string }>>(`/opds-sources/${id}/test`),

  /** 不保存，直接测试表单里的配置；带 id 且不传密码 = 用该书源已保存的密码 */
  testInline: (data: { id?: string; url: string; username?: string | null; password?: string | null }) =>
    http.post<ApiResponse<{ ok: true; title: string } | { ok: false; reason: string }>>('/opds-sources/test', data),

  feed: (id: string, url?: string) =>
    http.get<ApiResponse<OpdsFeed>>(`/opds-sources/${id}/feed`, { params: url ? { url } : undefined }),
  search: (id: string, q: string) =>
    http.get<ApiResponse<OpdsFeed>>(`/opds-sources/${id}/search`, { params: { q } }),

  /** 封面代理要带登录令牌，不能直接放进 <img src>；path 由 utils/opds-browse 的 imageProxyUrl 生成 */
  image: (path: string) => http.get<Blob>(path, { responseType: 'blob' }),

  /** 409：已有导入任务（data.jobId）或书库正在扫描 */
  startImport: (id: string, items: OpdsImportItem[]) =>
    http.post<ApiResponse<OpdsImportJob>>(`/opds-sources/${id}/import`, { items }),
  importJob: (jobId: string) => http.get<ApiResponse<OpdsImportJob>>(`/opds-sources/import-jobs/${jobId}`),
}
