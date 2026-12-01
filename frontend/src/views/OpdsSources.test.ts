// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, config, flushPromises } from '@vue/test-utils'

vi.mock('@/api/opds-sources', () => ({
  opdsSourcesApi: {
    list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), test: vi.fn(),
    feed: vi.fn(), search: vi.fn(), image: vi.fn(), startImport: vi.fn(), importJob: vi.fn(),
  },
}))
vi.mock('@/layouts/DefaultLayout.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }))
import { opdsSourcesApi } from '@/api/opds-sources'
import OpdsSources from './OpdsSources.vue'

config.global.stubs = { ...config.global.stubs, teleport: true, 'router-link': { props: ['to'], template: '<a><slot /></a>' } }

const api = opdsSourcesApi as unknown as Record<string, ReturnType<typeof vi.fn>>
const ok = <T>(data: T) => ({ data: { success: true, data } })
const NOTICE = '简单书房不内置、也不推荐书源：书的版权各国规定不同，是否有权下载由你自己判断。请只添加你有权使用的书源。'

// ElSelect / ElDropdown 在 happy-dom 里会无限递归更新，换成简单桩
const mountPage = () => mount(OpdsSources, {
  global: { stubs: { 'el-select': { template: '<div class="el-select-stub"><slot /></div>' }, 'el-option': true, 'el-dropdown': { template: '<div class="el-dropdown-stub"><slot /><slot name="dropdown" /></div>' }, 'el-dropdown-menu': { template: '<div><slot /></div>' }, 'el-dropdown-item': { template: '<div><slot /></div>' } } },
})

const source = { id: 's1', name: '我的书库', url: 'http://nas/opds', username: 'u', has_password: true, created_at: '', updated_at: '' }

describe('OpdsSources', () => {
  beforeEach(() => { Object.values(api).forEach(fn => fn.mockReset()) })

  it('无书源时显示不内置书源的说明和指南链接', async () => {
    api.list.mockResolvedValueOnce(ok([]))
    const w = mountPage()
    await flushPromises()
    expect(w.text()).toContain(NOTICE)
    expect(w.findAll('a').map(a => a.attributes('href'))).toContain('https://easyreader.ucool.uk/guides/opds-sources')
    expect(api.feed).not.toHaveBeenCalled()
  })

  it('已在书库的书不可勾选', async () => {
    api.list.mockResolvedValueOnce(ok([source]))
    api.feed.mockResolvedValueOnce(ok({
      title: '我的书库', searchable: false,
      entries: [
        { kind: 'book', id: 'a', title: '已有的书', authors: [], categories: [], download: { href: 'http://nas/a.epub', format: 'epub' }, inLibrary: { bookId: 'b1' } },
        { kind: 'book', id: 'b', title: '新书', authors: [], categories: [], download: { href: 'http://nas/b.epub', format: 'epub' } },
      ],
    }))
    const w = mountPage()
    await flushPromises()
    expect(api.feed).toHaveBeenCalledWith('s1', 'http://nas/opds')
    const cards = w.findAll('.opds-book')
    expect(cards).toHaveLength(2)
    expect(cards[0].text()).toContain('已在书库')
    expect(cards[0].find('input[type="checkbox"]').attributes('disabled')).toBeDefined()
    expect(cards[1].find('input[type="checkbox"]').attributes('disabled')).toBeUndefined()

    await cards[1].find('input[type="checkbox"]').setValue(true)
    await flushPromises()
    expect(w.text()).toContain('已选 1 本')
  })

  describe('导入进度读不到时不卡住', () => {
    const newBook = { kind: 'book', id: 'b', title: '新书', authors: [], categories: [], download: { href: 'http://nas/b.epub', format: 'epub' } }
    const running = { id: 'j1', sourceId: 's1', total: 1, done: 0, status: 'running', results: [] }

    const submitAndFail = async (pollError: unknown, times: number) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      api.list.mockResolvedValueOnce(ok([source]))
      api.feed.mockResolvedValue(ok({ title: '我的书库', searchable: false, entries: [newBook] }))
      api.startImport.mockResolvedValueOnce(ok(running))
      for (let i = 0; i < times; i++) api.importJob.mockRejectedValueOnce(pollError)
      const w = mountPage()
      await flushPromises()
      await w.find('.opds-book input[type="checkbox"]').setValue(true)
      await w.findAll('.selection-bar button').find(b => b.text() === '保存到书库')!.trigger('click')
      await flushPromises()
      expect(w.find('.import-job .spin').exists()).toBe(true)
      for (let i = 0; i < times; i++) {
        await vi.advanceTimersByTimeAsync(2000)
        await flushPromises()
      }
      return w
    }
    const expectUsable = async (w: ReturnType<typeof mountPage>) => {
      expect(w.find('.import-job .spin').exists()).toBe(false)
      expect(w.text()).toContain('无法获取导入进度，请到书库查看结果')
      await w.find('.opds-book input[type="checkbox"]').setValue(true)
      const btn = w.findAll('.selection-bar button').find(b => b.text() === '保存到书库')!
      expect(btn.attributes('disabled')).toBeUndefined()
    }

    afterEach(() => { vi.useRealTimers() })

    it('连续 3 次出错后不再显示运行中，可以继续保存', async () => {
      const w = await submitAndFail(new Error('Network Error'), 3)
      expect(api.importJob).toHaveBeenCalledTimes(3)
      await expectUsable(w)
    })

    it('出错 2 次后恢复：继续轮询', async () => {
      const w = await submitAndFail(new Error('Network Error'), 2)
      expect(w.find('.import-job .spin').exists()).toBe(true)
      expect(w.text()).not.toContain('无法获取导入进度')
    })

    it('任务不存在（404，服务重启）：立即结束', async () => {
      const w = await submitAndFail({ response: { status: 404, data: { message: '导入任务不存在' } } }, 1)
      expect(api.importJob).toHaveBeenCalledTimes(1)
      await expectUsable(w)
    })
  })
})
