// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, config, flushPromises } from '@vue/test-utils'

const auth = { isAdmin: true }
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('@/api/library', () => ({
  libraryApi: { get: vi.fn(), getAiMetadata: vi.fn(), getRestoreStatus: vi.fn(), lookupByTitles: vi.fn(), categories: vi.fn() },
}))
vi.mock('@/api/reader', () => ({ readerApi: { getProgress: vi.fn() } }))
vi.mock('@/api/settings', () => ({ settingsApi: { getAiStatus: vi.fn() } }))
vi.mock('@/composables/useShelfToggle', async () => {
  const { ref } = await import('vue')
  return { useShelfToggle: () => ({ onShelf: ref(false), busy: ref(false), refresh: vi.fn(), toggle: vi.fn() }) }
})
vi.mock('@/layouts/DefaultLayout.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { bookId: 'b1' }, query: {} }),
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}))
import { libraryApi } from '@/api/library'
import { readerApi } from '@/api/reader'
import { settingsApi } from '@/api/settings'
import BookDetail from './BookDetail.vue'

config.global.stubs = { ...config.global.stubs, teleport: true, 'router-link': { props: ['to'], template: '<a><slot /></a>' } }

const lib = libraryApi as unknown as Record<string, ReturnType<typeof vi.fn>>
const book = { id: 'b1', title: '某书', format: 'txt', status: 'normal', file_path: '/b/x.txt', file_size: 1 }

async function mountWith(extra: Record<string, unknown>, isAdmin: boolean) {
  auth.isAdmin = isAdmin
  lib.get.mockResolvedValue({ data: { data: { ...book, ...extra } } })
  const w = mount(BookDetail)
  await flushPromises()
  return w
}

describe('BookDetail toc_suspect 提示', () => {
  beforeEach(() => {
    Object.values(lib).forEach(fn => fn.mockReset())
    lib.getAiMetadata.mockResolvedValue(null)
    lib.getRestoreStatus.mockResolvedValue(null)
    lib.categories.mockResolvedValue({ data: { data: { tree: [] } } })
    ;(readerApi.getProgress as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    ;(settingsApi.getAiStatus as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { data: { configured: true } } })
  })

  it('管理员 + toc_suspect 显示提示', async () => {
    const w = await mountWith({ toc_suspect: '只切出 3 章' }, true)
    expect(w.text()).toContain('目录可能没切好（只切出 3 章）。建议 AI 整理。')
  })

  it('普通用户不显示', async () => {
    const w = await mountWith({ toc_suspect: '只切出 3 章' }, false)
    expect(w.text()).not.toContain('目录可能没切好')
  })

  it('无 toc_suspect 不显示', async () => {
    const w = await mountWith({ toc_suspect: null }, true)
    expect(w.text()).not.toContain('目录可能没切好')
  })
})
