// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@/api/reader', () => ({
  readerApi: { saveProgress: vi.fn(), saveProgressOnHide: vi.fn() },
}))

// 本机存储写失败注入
const store = vi.hoisted(() => ({ fail: false }))
vi.mock('@/offline/db', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/offline/db')>()
  return {
    ...orig,
    putOutbox: async (...args: Parameters<typeof orig.putOutbox>) => {
      if (store.fail) throw new DOMException('full', 'QuotaExceededError')
      return orig.putOutbox(...args)
    },
  }
})

import { readerApi } from '@/api/reader'
import { saveProgressWithOutbox, flushOutbox, initOutboxSync } from '@/offline/outbox'
import { listOutbox, putOutbox, putChapter, getChapter, deleteUserDb } from '@/offline/db'

const saveProgress = readerApi.saveProgress as unknown as ReturnType<typeof vi.fn>
const saveOnHide = readerApi.saveProgressOnHide as unknown as ReturnType<typeof vi.fn>

const p = (o: Record<string, unknown> = {}) => ({
  chapterIndex: 3, chapterTitle: '', scrollTop: 0, paragraphIndex: 0, paragraphOffset: 0, ...o,
})
const netErr = () => ({ isAxiosError: true, code: 'ERR_NETWORK' })
const httpErr = (status: number, code: string, data?: unknown) => ({ isAxiosError: true, response: { status, data: { code, data } } })

beforeEach(async () => {
  localStorage.setItem('accessToken', `h.${btoa(JSON.stringify({ userId: 'u1' }))}.s`)
  await deleteUserDb('u1')
  saveProgress.mockReset()
  saveOnHide.mockReset()
  store.fail = false
})

describe('saveProgressWithOutbox', () => {
  it('本机存储写失败（空间满）→ 仍然发请求并返回 saved', async () => {
    store.fail = true
    saveProgress.mockResolvedValue({ data: { data: {} } })
    expect(await saveProgressWithOutbox('b1', p())).toBe('saved')
    expect(saveProgress).toHaveBeenCalledTimes(1)
  })
  it('本机存储写失败 + 页面关闭 → 仍然发 keepalive 请求', async () => {
    store.fail = true
    expect(await saveProgressWithOutbox('b1', p(), { onHide: true })).toBe('queued')
    expect(saveOnHide).toHaveBeenCalledTimes(1)
  })
  it('联网保存成功 → outbox 清空，请求带 readAt', async () => {
    saveProgress.mockResolvedValue({ data: { data: {} } })
    expect(await saveProgressWithOutbox('b1', p())).toBe('saved')
    expect(await listOutbox()).toEqual([])
    expect(saveProgress).toHaveBeenCalledWith('b1', 3, '', 0, expect.anything(), expect.stringMatching(/T.*Z$/))
  })
  it('stale 也算成功并清空', async () => {
    saveProgress.mockResolvedValue({ data: { data: { stale: true } } })
    expect(await saveProgressWithOutbox('b1', p())).toBe('stale')
    expect(await listOutbox()).toEqual([])
  })
  it('断网 → 返回 queued，outbox 保留一条', async () => {
    saveProgress.mockRejectedValue(netErr())
    expect(await saveProgressWithOutbox('b1', p())).toBe('queued')
    expect(await listOutbox()).toHaveLength(1)
  })
  it('同书多次断网保存只保留最新一条', async () => {
    saveProgress.mockRejectedValue(netErr())
    await saveProgressWithOutbox('b1', p({ chapterIndex: 1 }))
    await saveProgressWithOutbox('b1', p({ chapterIndex: 2 }))
    const list = await listOutbox()
    expect(list).toHaveLength(1)
    expect(list[0].chapterIndex).toBe(2)
  })
  it('401 后刷新也失败 → outbox 保留（不丢进度）并抛出', async () => {
    saveProgress.mockRejectedValue(httpErr(401, 'UNAUTHORIZED'))
    await expect(saveProgressWithOutbox('b1', p())).rejects.toBeTruthy()
    expect(await listOutbox()).toHaveLength(1)
  })
  it('onHide 保存：不等待结果，outbox 保留到下次 flush', async () => {
    saveOnHide.mockReturnValue(new Promise(() => {}))
    expect(await saveProgressWithOutbox('b1', p(), { onHide: true })).toBe('queued')
    expect(saveOnHide).toHaveBeenCalledTimes(1)
    expect(saveProgress).not.toHaveBeenCalled()
    expect(await listOutbox()).toHaveLength(1)
  })
  it('BOOK_REPLACED → replaced 并删除该书本机数据', async () => {
    await putChapter('b1', 0, 'x')
    saveProgress.mockRejectedValue(httpErr(409, 'BOOK_REPLACED', { replacedBy: 'b2' }))
    expect(await saveProgressWithOutbox('b1', p())).toBe('replaced')
    expect(await getChapter('b1', 0)).toBeUndefined()
    expect(await listOutbox()).toEqual([])
  })
})

describe('flushOutbox', () => {
  const entry = (bookId: string, o = {}) => ({ bookId, ...p(), readAt: '2026-12-03T00:00:00.000Z', ...o })

  it('成功 → 删除；stale 也删除', async () => {
    await putOutbox(entry('b1'))
    await putOutbox(entry('b2'))
    saveProgress.mockResolvedValueOnce({ data: { data: {} } }).mockResolvedValueOnce({ data: { data: { stale: true } } })
    await flushOutbox()
    expect(await listOutbox()).toEqual([])
    expect(saveProgress).toHaveBeenCalledWith('b1', 3, '', 0, { paragraphIndex: 0, paragraphOffset: 0 }, '2026-12-03T00:00:00.000Z')
  })
  it('BOOK_REPLACED / 404 → deleteBookData', async () => {
    await putOutbox(entry('b1'))
    await putOutbox(entry('b2'))
    await putChapter('b1', 0, 'x')
    await putChapter('b2', 0, 'y')
    saveProgress
      .mockRejectedValueOnce(httpErr(409, 'BOOK_REPLACED', { replacedBy: 'n' }))
      .mockRejectedValueOnce(httpErr(404, 'RESOURCE_NOT_FOUND'))
    await flushOutbox()
    expect(await getChapter('b1', 0)).toBeUndefined()
    expect(await getChapter('b2', 0)).toBeUndefined()
    expect(await listOutbox()).toEqual([])
  })
  it('网络失败停止本轮，后续条目不发送', async () => {
    await putOutbox(entry('b1'))
    await putOutbox(entry('b2'))
    saveProgress.mockRejectedValue(netErr())
    await flushOutbox()
    expect(saveProgress).toHaveBeenCalledTimes(1)
    expect(await listOutbox()).toHaveLength(2)
  })
  it('并发调用共用同一轮', async () => {
    await putOutbox(entry('b1'))
    saveProgress.mockResolvedValue({ data: { data: {} } })
    await Promise.all([flushOutbox(), flushOutbox()])
    expect(saveProgress).toHaveBeenCalledTimes(1)
  })
})

describe('initOutboxSync', () => {
  it('幂等：重复调用不重复注册 online 监听', async () => {
    const spy = vi.spyOn(window, 'addEventListener')
    initOutboxSync()
    initOutboxSync()
    expect(spy.mock.calls.filter(c => c[0] === 'online').length).toBeLessThanOrEqual(1)
    spy.mockRestore()
  })
})
