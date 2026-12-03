// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const replace = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ replace }) }))
vi.mock('@/api/reader', () => ({ readerApi: { lastRead: vi.fn() } }))
const listBooks = vi.fn()
vi.mock('@/offline/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/offline/db')>()), listBooks: () => listBooks() }))
import { readerApi } from '@/api/reader'
import ContinueReading from './ContinueReading.vue'

const lastRead = readerApi.lastRead as unknown as ReturnType<typeof vi.fn>

describe('ContinueReading', () => {
  beforeEach(() => { replace.mockReset(); lastRead.mockReset(); listBooks.mockReset() })

  it('ContinueReading opens the last read book page or falls back to the shelf', async () => {
    lastRead.mockResolvedValueOnce({ data: { success: true, data: { bookId: 'b1' } } })
    mount(ContinueReading)
    await flushPromises()
    expect(replace).toHaveBeenLastCalledWith('/book/b1')

    lastRead.mockResolvedValueOnce({ data: { success: true, data: null } })
    mount(ContinueReading)
    await flushPromises()
    expect(replace).toHaveBeenLastCalledWith('/shelf')

    lastRead.mockRejectedValueOnce(new Error('offline'))
    mount(ContinueReading)
    await flushPromises()
    expect(replace).toHaveBeenLastCalledWith('/shelf')
  })

  const netErr = () => Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' })

  it('ContinueReading：断网且本机有书 → 进入最近阅读那本的阅读器', async () => {
    lastRead.mockRejectedValueOnce(netErr())
    listBooks.mockResolvedValueOnce([{ bookId: 'local1', mode: 'auto', downloadedChapters: 1 }, { bookId: 'local2', mode: 'auto', downloadedChapters: 1 }])
    mount(ContinueReading)
    await flushPromises()
    expect(replace).toHaveBeenLastCalledWith('/reader/local1')
  })

  it('ContinueReading：断网时跳过本机还不能离线读的书（没缓存任何章 / 整本下载未完成）', async () => {
    lastRead.mockRejectedValueOnce(netErr())
    listBooks.mockResolvedValueOnce([
      { bookId: 'empty', mode: 'auto', downloadedChapters: 0 },
      { bookId: 'part', mode: 'full', fullStatus: 'downloading', downloadedChapters: 5 },
      { bookId: 'ok', mode: 'auto', downloadedChapters: 3 },
    ])
    mount(ContinueReading)
    await flushPromises()
    expect(replace).toHaveBeenLastCalledWith('/reader/ok')
  })

  it('ContinueReading：请求超时也按断网处理', async () => {
    lastRead.mockRejectedValueOnce(Object.assign(new Error('timeout'), { isAxiosError: true, code: 'ECONNABORTED' }))
    listBooks.mockResolvedValueOnce([{ bookId: 'ok', mode: 'auto', downloadedChapters: 3 }])
    mount(ContinueReading)
    await flushPromises()
    expect(replace).toHaveBeenLastCalledWith('/reader/ok')
  })

  it('ContinueReading：断网且本机没书 → /shelf', async () => {
    lastRead.mockRejectedValueOnce(netErr())
    listBooks.mockResolvedValueOnce([])
    mount(ContinueReading)
    await flushPromises()
    expect(replace).toHaveBeenLastCalledWith('/shelf')
  })
})
