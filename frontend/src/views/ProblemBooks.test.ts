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
    // 「去整理」在原因行里，操作列仍是原来的 2 个按钮
    expect(rows[0].find('.toc-suspect-reason').text()).toContain('去整理')
    const opBtns = rows[0].findAll('button').filter(b => b.text() !== '去整理')
    expect(opBtns.map(b => b.text())).toEqual(['仅删书库记录', '彻底删除'])
    expect(rows[1].text()).not.toContain('去整理')
    expect(rows[1].text()).toContain('损坏')
  })

  it('status 为 null / encoding_fixed 的 toc 行也显示「目录」', async () => {
    list.mockResolvedValue(pageOf([
      { ...base, id: 'b1', title: 'A', status: null, toc_suspect: '原因甲' },
      { ...base, id: 'b2', title: 'B', status: 'encoding_fixed', toc_suspect: '原因乙' },
    ]))
    const w = mount(ProblemBooks)
    await flushPromises()
    const rows = w.findAll('tr.el-table__row')
    for (const r of rows) {
      expect(r.text()).toContain('目录')
      expect(r.text()).not.toContain('重复')
      expect(r.text()).toContain('去整理')
    }
  })

  it('损坏行即使带 toc_suspect 也保持原样', async () => {
    list.mockResolvedValue(pageOf([
      { ...base, id: 'b1', title: 'C', status: 'damaged', damage_reason: '读不出', toc_suspect: '不该显示' },
    ]))
    const w = mount(ProblemBooks)
    await flushPromises()
    const row = w.find('tr.el-table__row')
    expect(row.text()).toContain('损坏')
    expect(row.text()).not.toContain('不该显示')
    expect(row.text()).not.toContain('去整理')
  })
})
