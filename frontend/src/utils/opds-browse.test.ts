import { describe, it, expect, vi } from 'vitest'
import { pushCrumb, popTo, selectable, imageProxyUrl, toImportItem, createCoverLoader, type Crumb } from './opds-browse'
import type { OpdsBookEntry } from '@/types'

const book = (over: Partial<OpdsBookEntry> = {}): OpdsBookEntry => ({
  kind: 'book', id: 'b1', title: '书', authors: [], categories: [],
  download: { href: 'http://x/b1.epub', format: 'epub' }, ...over,
})

describe('pushCrumb / popTo', () => {
  const root: Crumb = { title: '首页', url: 'http://x/opds' }
  it('进入新 feed：追加到末尾，不改原数组', () => {
    const crumbs = [root]
    const next = pushCrumb(crumbs, { title: '分类', url: 'http://x/opds/cat' })
    expect(next.map(c => c.title)).toEqual(['首页', '分类'])
    expect(crumbs).toHaveLength(1)
  })
  it('再次进入路径里已有的地址：截断到它', () => {
    const crumbs = [root, { title: '分类', url: 'http://x/opds/cat' }, { title: '玄幻', url: 'http://x/opds/cat/1' }]
    expect(pushCrumb(crumbs, { title: '首页', url: 'http://x/opds' })).toEqual([root])
    expect(pushCrumb(crumbs, { title: '分类', url: 'http://x/opds/cat' }).map(c => c.title)).toEqual(['首页', '分类'])
  })
  it('搜索项（只有 query）总是追加', () => {
    const next = pushCrumb([root], { title: '搜索「三体」', query: '三体' })
    expect(next[1]).toEqual({ title: '搜索「三体」', query: '三体' })
  })
  it('popTo：保留到指定位置（含）', () => {
    const crumbs = [root, { title: 'a', url: 'a' }, { title: 'b', url: 'b' }]
    expect(popTo(crumbs, 0)).toEqual([root])
    expect(popTo(crumbs, 1).map(c => c.title)).toEqual(['首页', 'a'])
  })
})

describe('selectable', () => {
  it('有下载链接且不在书库：可选', () => {
    expect(selectable(book())).toBe(true)
  })
  it('书库里只有同名书：仍可选', () => {
    expect(selectable(book({ sameName: { bookId: 'x', title: '书' } }))).toBe(true)
  })
  it('已在书库或没有可用格式：不可选', () => {
    expect(selectable(book({ inLibrary: { bookId: 'x' } }))).toBe(false)
    expect(selectable(book({ download: undefined, unsupported: '只有 MOBI 格式' }))).toBe(false)
  })
})

describe('imageProxyUrl', () => {
  it('拼出书源图片代理的接口路径，图片地址编码', () => {
    expect(imageProxyUrl('s1', 'http://x/c.jpg?a=1&b=2')).toBe('/opds-sources/s1/image?url=http%3A%2F%2Fx%2Fc.jpg%3Fa%3D1%26b%3D2')
  })
  it('没有图片地址：undefined', () => {
    expect(imageProxyUrl('s1')).toBeUndefined()
    expect(imageProxyUrl('s1', '')).toBeUndefined()
  })
})

describe('toImportItem', () => {
  it('只取导入需要的字段，封面优先大图', () => {
    const item = toImportItem(book({
      authors: ['甲'], summary: '简介', categories: ['小说'], cover: 'http://x/c.jpg', thumbnail: 'http://x/t.jpg',
      sameName: { bookId: 'x', title: '书' },
    }))
    expect(item).toEqual({
      title: '书', authors: ['甲'], summary: '简介', categories: ['小说'], cover: 'http://x/c.jpg',
      download: { href: 'http://x/b1.epub', format: 'epub' },
    })
  })
})

describe('createCoverLoader', () => {
  const deferred = () => {
    let resolve!: (b: Blob) => void
    let reject!: (e: unknown) => void
    const promise = new Promise<Blob>((res, rej) => { resolve = res; reject = rej })
    return { promise, resolve, reject }
  }

  const tick = () => new Promise(r => setTimeout(r, 0))

  it('最多同时请求 4 个，完成一个再发下一个', async () => {
    const pending: ReturnType<typeof deferred>[] = []
    const fetchBlob = vi.fn(() => { const d = deferred(); pending.push(d); return d.promise })
    let n = 0
    const loader = createCoverLoader(fetchBlob, { createUrl: () => `blob:${++n}`, revokeUrl: () => {} })
    const results = ['a', 'b', 'c', 'd', 'e', 'f'].map(p => loader.load(p))
    expect(fetchBlob).toHaveBeenCalledTimes(4)
    pending[0].resolve(new Blob(['x']))
    await tick()
    expect(fetchBlob).toHaveBeenCalledTimes(5)
    pending.slice(1).forEach(d => d.resolve(new Blob(['x'])))
    await tick()
    expect(fetchBlob).toHaveBeenCalledTimes(6)
    pending[5].resolve(new Blob(['x']))
    expect(await Promise.all(results)).toEqual(['blob:1', 'blob:2', 'blob:3', 'blob:4', 'blob:5', 'blob:6'])
  })

  it('clear：排队中还没发出的请求不再发出，返回 null', async () => {
    const pending: ReturnType<typeof deferred>[] = []
    const fetchBlob = vi.fn(() => { const d = deferred(); pending.push(d); return d.promise })
    const loader = createCoverLoader(fetchBlob, { max: 1, createUrl: () => 'blob:1', revokeUrl: () => {} })
    loader.load('a')
    const queued = loader.load('b')
    loader.clear()
    expect(await queued).toBeNull()
    pending[0].resolve(new Blob(['x']))
    await tick()
    expect(fetchBlob).toHaveBeenCalledTimes(1)
  })

  it('同一地址只请求一次；失败返回 null', async () => {
    const fetchBlob = vi.fn((p: string) => (p === 'bad' ? Promise.reject(new Error('404')) : Promise.resolve(new Blob(['x']))))
    const loader = createCoverLoader(fetchBlob, { createUrl: () => 'blob:1', revokeUrl: () => {} })
    const [a, b] = await Promise.all([loader.load('ok'), loader.load('ok')])
    expect(a).toBe('blob:1')
    expect(b).toBe('blob:1')
    expect(fetchBlob).toHaveBeenCalledTimes(1)
    expect(await loader.load('bad')).toBeNull()
  })

  it('clear：释放已生成的地址；清理前发出、清理后才完成的请求也立即释放且不返回', async () => {
    const revokeUrl = vi.fn()
    const late = deferred()
    const fetchBlob = vi.fn((p: string) => (p === 'late' ? late.promise : Promise.resolve(new Blob(['x']))))
    let n = 0
    const loader = createCoverLoader(fetchBlob, { createUrl: () => `blob:${++n}`, revokeUrl })
    expect(await loader.load('a')).toBe('blob:1')
    const pendingLate = loader.load('late')
    loader.clear()
    expect(revokeUrl).toHaveBeenCalledWith('blob:1')
    late.resolve(new Blob(['x']))
    expect(await pendingLate).toBeNull()
    expect(revokeUrl).toHaveBeenCalledWith('blob:2')
  })
})
