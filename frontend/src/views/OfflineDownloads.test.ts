// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref } from 'vue'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }), RouterLink: { props: ['to'], template: '<a><slot /></a>' } }))
vi.mock('@/layouts/DefaultLayout.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('@/offline/db', () => ({ listBooks: vi.fn(), deleteBookData: vi.fn() }))
const removeMocks = new Map<string, ReturnType<typeof vi.fn>>()
vi.mock('@/offline/download', () => ({
  useDownload: (id: string) => {
    if (!removeMocks.has(id)) removeMocks.set(id, vi.fn())
    return { state: ref({ bookId: id, status: 'idle', done: 0, total: 0, bytes: 0 }), remove: removeMocks.get(id), start: vi.fn(), pause: vi.fn(), refresh: vi.fn() }
  },
}))
import { listBooks, deleteBookData } from '@/offline/db'
import OfflineDownloads from './OfflineDownloads.vue'

const list = listBooks as unknown as ReturnType<typeof vi.fn>
const del = deleteBookData as unknown as ReturnType<typeof vi.fn>

const book = (o: Record<string, unknown>) => ({ author: '', format: 'txt', lastReadAt: 1, totalChapters: 10, downloadedChapters: 10, bytes: 1024 * 1024 * 2.5, ...o })
const full = book({ bookId: 'f1', title: '整本书', mode: 'full', fullStatus: 'done' })
const auto1 = book({ bookId: 'a1', title: '自动一', mode: 'auto', downloadedChapters: 3, bytes: 512 * 1024 })
const auto2 = book({ bookId: 'a2', title: '自动二', mode: 'auto', downloadedChapters: 5, bytes: 1024 * 1024 })

const mountPage = () => mount(OfflineDownloads, {
  global: {
    stubs: {
      PageHeader: { props: ['title'], template: '<h1>{{ title }}</h1>' },
      'el-button': { emits: ['click'], template: '<button @click="$emit(\'click\')"><slot /></button>' },
    },
  },
})
const btn = (w: ReturnType<typeof mountPage>, text: string, i = 0) => w.findAll('button').filter(b => b.text() === text)[i]

describe('OfflineDownloads', () => {
  beforeEach(() => { list.mockReset(); del.mockReset().mockResolvedValue(undefined); removeMocks.clear() })

  it('管理页按 full / auto 分组列出并显示占用', async () => {
    list.mockResolvedValue([full, auto1])
    const w = mountPage()
    await flushPromises()
    const t = w.text()
    expect(t).toContain('已下载')
    expect(t).toContain('整本书')
    expect(t).toContain('已完成')
    expect(t).toContain('2.5 MB')
    expect(t).toContain('自动缓存')
    expect(t).toContain('自动一')
    expect(t).toContain('已缓存 3 章')
    expect(t).toContain('0.5 MB')
    expect(t).toContain('本机共占用约')
  })

  it('没有离线书时显示空状态', async () => {
    list.mockResolvedValue([])
    const w = mountPage()
    await flushPromises()
    expect(w.find('.empty-state').text()).toContain('还没有离线的书')
  })

  it('删除单本后列表刷新', async () => {
    list.mockResolvedValueOnce([full, auto1]).mockResolvedValueOnce([full])
    const w = mountPage()
    await flushPromises()
    await btn(w, '删除', 1).trigger('click')
    await flushPromises()
    expect(del).toHaveBeenCalledWith('a1')
    expect(w.text()).not.toContain('自动一')
    expect(w.text()).toContain('整本书')
  })

  it('清空自动缓存只删 auto 书', async () => {
    list.mockResolvedValueOnce([full, auto1, auto2]).mockResolvedValueOnce([full])
    const w = mountPage()
    await flushPromises()
    await btn(w, '清空自动缓存').trigger('click')
    await flushPromises()
    expect(del.mock.calls.map(c => c[0]).sort()).toEqual(['a1', 'a2'])
    expect(removeMocks.get('f1')).not.toHaveBeenCalled()
  })
})
