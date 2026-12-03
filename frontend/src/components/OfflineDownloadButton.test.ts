// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import ElementPlus from 'element-plus'
import type { DownloadState } from '@/offline/download'

const mocks = vi.hoisted(() => ({
  state: null as unknown as import('vue').Ref<DownloadState>,
  start: vi.fn(async () => {}),
  pause: vi.fn(),
  remove: vi.fn(async () => {}),
  refresh: vi.fn(async () => {}),
}))
vi.mock('@/offline/download', () => ({
  useDownload: () => ({ state: mocks.state, start: mocks.start, pause: mocks.pause, remove: mocks.remove, refresh: mocks.refresh }),
}))

import OfflineDownloadButton from './OfflineDownloadButton.vue'

let compactMatches = false
beforeEach(() => {
  mocks.state = ref<DownloadState>({ bookId: 'b1', status: 'idle', done: 0, total: 0, bytes: 0 })
  vi.clearAllMocks()
  compactMatches = false
  window.matchMedia = ((q: string) => ({
    matches: compactMatches, media: q, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
})

const mountBtn = () => mount(OfflineDownloadButton, { props: { bookId: 'b1', title: '书', author: '人' }, attrs: { class: 'half-btn' }, global: { plugins: [ElementPlus] } })

describe('OfflineDownloadButton', () => {
  it('根元素就是按钮，并透传 class；挂载时读取本机状态', async () => {
    const w = mountBtn()
    expect(w.element.tagName).toBe('BUTTON')
    expect(w.classes()).toContain('half-btn')
    expect(w.text()).toBe('下载到本机')
    expect(mocks.refresh).toHaveBeenCalled()
  })

  it('各状态的完整文案', async () => {
    const w = mountBtn()
    const cases: Array<[Partial<DownloadState>, string]> = [
      [{ status: 'downloading', done: 640, total: 1324 }, '已下载 640 / 1324 章'],
      [{ status: 'paused', done: 640, total: 1324 }, '继续下载（640 / 1324）'],
      [{ status: 'paused', done: 640, total: 1324, error: 'quota' }, '继续下载（640 / 1324） · 手机存储空间不足'],
      [{ status: 'paused', done: 640, total: 1324, error: 'network' }, '继续下载（640 / 1324） · 网络中断'],
      [{ status: 'done', bytes: 13.2 * 1024 * 1024 }, '已下载 · 13.2 MB'],
      [{ status: 'outdated' }, '书已更新，重新下载'],
    ]
    for (const [patch, text] of cases) {
      mocks.state.value = { ...mocks.state.value, error: undefined, ...patch }
      await nextTick()
      expect(w.text()).toBe(text)
      expect(w.attributes('title')).toBe(text)
    }
  })

  it('手机宽度用短文案，完整文案放 title', async () => {
    compactMatches = true
    const w = mountBtn()
    await nextTick()
    const cases: Array<[Partial<DownloadState>, string]> = [
      [{ status: 'idle' }, '下载'],
      [{ status: 'downloading', done: 640, total: 1324 }, '640/1324'],
      [{ status: 'paused', done: 640, total: 1324 }, '继续下载'],
      [{ status: 'done', bytes: 100 }, '已下载'],
      [{ status: 'outdated' }, '需重新下载'],
    ]
    for (const [patch, text] of cases) {
      mocks.state.value = { ...mocks.state.value, ...patch }
      await nextTick()
      expect(w.text()).toBe(text)
    }
    expect(w.attributes('title')).toBe('书已更新，重新下载')
  })

  it('点击：未下载 → start，下载中 → pause', async () => {
    const w = mountBtn()
    await w.trigger('click')
    expect(mocks.start).toHaveBeenCalledTimes(1)
    mocks.state.value = { ...mocks.state.value, status: 'downloading' }
    await nextTick()
    await w.trigger('click')
    expect(mocks.pause).toHaveBeenCalledTimes(1)
  })
})
