// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/layouts/DefaultLayout.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('@/api/shelf', () => ({ shelfApi: { list: vi.fn(), remove: vi.fn() } }))
vi.mock('@/offline/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/offline/db')>()), listBooks: vi.fn() }))
import { shelfApi } from '@/api/shelf'
import { listBooks } from '@/offline/db'
import Bookshelf from './Bookshelf.vue'

const list = shelfApi.list as unknown as ReturnType<typeof vi.fn>
const local = listBooks as unknown as ReturnType<typeof vi.fn>
const netErr = () => Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' })
const shelfItem = (id: string) => ({ id: 's' + id, book_id: id, title: '书' + id, author: '作者', file_format: 'txt', chapter_index: null, last_read_at: null })
const lb = (o: Record<string, unknown>) => ({ author: '', format: 'txt', lastReadAt: 1, totalChapters: 10, downloadedChapters: 0, bytes: 0, ...o })

const mountPage = () => mount(Bookshelf, {
  global: { stubs: { 'el-skeleton': true, 'el-button': { template: '<button><slot /></button>' }, 'el-dropdown': true, 'el-dropdown-menu': true, 'el-dropdown-item': true, 'el-icon': true } },
})

describe('Bookshelf 离线', () => {
  beforeEach(() => { push.mockReset(); list.mockReset(); local.mockReset() })

  it('Bookshelf：断网 → 显示本机缓存的书和提示', async () => {
    list.mockRejectedValueOnce(netErr())
    local.mockResolvedValueOnce([
      lb({ bookId: 'a', title: '自动书', mode: 'auto', downloadedChapters: 3 }),
      lb({ bookId: 'b', title: '整本书', mode: 'full', fullStatus: 'done', downloadedChapters: 10 }),
      lb({ bookId: 'c', title: '没缓存', mode: 'auto', downloadedChapters: 0 }),
    ])
    const w = mountPage()
    await flushPromises()
    expect(w.find('.note').text()).toContain('没有网络连接，只显示本机已缓存的书')
    const rows = w.findAll('.book-row')
    expect(rows.map(r => r.find('.row-title').text())).toEqual(['自动书', '整本书'])
    await rows[0].trigger('click')
    expect(push).toHaveBeenCalledWith('/reader/a')
  })

  it('Bookshelf：联网时本机有缓存的书显示「可离线」', async () => {
    list.mockResolvedValueOnce({ data: { data: [shelfItem('a'), shelfItem('b'), shelfItem('c')] } })
    local.mockResolvedValueOnce([
      lb({ bookId: 'a', mode: 'auto', downloadedChapters: 2 }),
      lb({ bookId: 'b', mode: 'full', fullStatus: 'downloading', downloadedChapters: 5 }),
    ])
    const w = mountPage()
    await flushPromises()
    const rows = w.findAll('.book-row')
    expect(rows.map(r => r.find('.tag.offline').exists())).toEqual([true, false, false])
    expect(w.find('.note').exists()).toBe(false)
  })
})
