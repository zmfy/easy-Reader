// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, config, flushPromises } from '@vue/test-utils'

const push = vi.fn()
vi.mock('@/api/library', () => ({ libraryApi: { list: vi.fn() } }))
vi.mock('@/composables/useBookDelete', () => ({ deleteBookWithPrompts: vi.fn() }))
vi.mock('@/layouts/DefaultLayout.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push, back: vi.fn() }) }))
import { libraryApi } from '@/api/library'
import ProblemBooks from './ProblemBooks.vue'

config.global.stubs = { ...config.global.stubs, teleport: true, 'router-link': { props: ['to'], template: '<a><slot /></a>' } }

const list = libraryApi.list as unknown as ReturnType<typeof vi.fn>
const base = { file_path: '/b/x.txt', file_size: 1, format: 'txt' }
const pageOf = (data: unknown[]) => ({ data: { data, pagination: { page: 1, pageSize: 50, total: data.length, totalPages: 1 } } })

describe('ProblemBooks', () => {
  beforeEach(() => { list.mockReset(); push.mockReset() })

  it('toc_suspect 行显示「目录」标签、原因和「去整理」', async () => {
    list.mockResolvedValue(pageOf([
      { ...base, id: 'b1', title: '目录书', status: 'normal', toc_suspect: '只切出 3 章' },
      { ...base, id: 'b2', title: '损坏书', status: 'damaged', damage_reason: '读不出' },
    ]))
    const w = mount(ProblemBooks)
    await flushPromises()
    const rows = w.findAll('tr.el-table__row')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('目录')
    expect(rows[0].text()).toContain('只切出 3 章')
    const btn = rows[0].findAll('button').find(b => b.text() === '去整理')
    expect(btn).toBeTruthy()
    await btn!.trigger('click')
    expect(push).toHaveBeenCalledWith('/book/b1')
    expect(rows[1].text()).not.toContain('去整理')
    expect(rows[1].text()).toContain('损坏')
  })
})
