// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach } from 'vitest'
import {
  currentUserId, openOfflineDb, getBook, putBook, listBooks, getChapter, putChapter, hasChapter,
  cachedIndexes, deleteBookData, evictAutoBooks, putOutbox, listOutbox, deleteOutbox,
  putBookmarksSnapshot, getBookmarksSnapshot, deleteUserDb,
  type OfflineBook, type OutboxEntry,
} from '@/offline/db'

function jwt(userId: string) {
  return `h.${btoa(JSON.stringify({ userId }))}.s`
}
function login(userId: string) {
  localStorage.setItem('accessToken', jwt(userId))
}
function book(o: Partial<OfflineBook> = {}): OfflineBook {
  return {
    bookId: 'b1', title: 't', format: 'txt', version: 'v1', chapters: [], totalChapters: 10,
    downloadedChapters: 0, bytes: 0, mode: 'auto', lastReadAt: 1, ...o,
  }
}
function entry(o: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    bookId: 'b1', chapterIndex: 0, chapterTitle: 'c', scrollTop: 0,
    paragraphIndex: 0, paragraphOffset: 0, readAt: 'T1', ...o,
  }
}

beforeEach(async () => {
  for (const u of ['A', 'B']) {
    login(u)
    await deleteUserDb(u)
  }
  login('A')
})

describe('offline db', () => {
  it('currentUserId 解析 JWT，失败返回 null', () => {
    expect(currentUserId()).toBe('A')
    localStorage.setItem('accessToken', 'garbage')
    expect(currentUserId()).toBeNull()
    localStorage.removeItem('accessToken')
    expect(currentUserId()).toBeNull()
    // 只剩 refreshToken 时也能取到 userId
    localStorage.setItem('refreshToken', jwt('R'))
    expect(currentUserId()).toBe('R')
    localStorage.removeItem('refreshToken')
  })

  it('按用户分库：A 的数据 B 看不到', async () => {
    await putBook(book())
    login('B')
    expect(await listBooks()).toEqual([])
    login('A')
    expect(await listBooks()).toHaveLength(1)
  })

  it('putChapter 累加 bytes / downloadedChapters，覆盖同章不重复累加', async () => {
    await putBook(book({ bookId: 'b1' }))
    await putChapter('b1', 0, '你好')
    await putChapter('b1', 0, '你好')
    expect((await getBook('b1'))!.downloadedChapters).toBe(1)
    expect((await getBook('b1'))!.bytes).toBe(6)
    expect(await getChapter('b1', 0)).toBe('你好')
    expect(await hasChapter('b1', 0)).toBe(true)
    expect(await hasChapter('b1', 1)).toBe(false)
    await putChapter('b1', 2, 'abc')
    expect([...(await cachedIndexes('b1'))].sort()).toEqual([0, 2])
    expect((await getBook('b1'))!.bytes).toBe(9)
  })

  it('listBooks 按 lastReadAt 降序', async () => {
    await putBook(book({ bookId: 'x', lastReadAt: 1 }))
    await putBook(book({ bookId: 'y', lastReadAt: 5 }))
    expect((await listBooks()).map(b => b.bookId)).toEqual(['y', 'x'])
  })

  it('evictAutoBooks 只淘汰最旧的 auto，不动 full', async () => {
    for (let i = 1; i <= 31; i++) await putBook(book({ bookId: `auto-${i}`, lastReadAt: i }))
    await putBook(book({ bookId: 'full-0', mode: 'full', lastReadAt: 0 }))
    expect(await evictAutoBooks(30)).toEqual(['auto-1'])
    expect(await getBook('auto-1')).toBeUndefined()
    expect(await getBook('full-0')).toBeDefined()
  })

  it('deleteBookData 清掉书、章节、outbox、书签快照', async () => {
    await putBook(book())
    await putBook(book({ bookId: 'b2' }))
    await putChapter('b1', 0, 'x')
    await putChapter('b2', 0, 'y')
    await putOutbox(entry())
    await putBookmarksSnapshot('b1', [{ id: 1 } as any])
    await deleteBookData('b1')
    expect(await getBook('b1')).toBeUndefined()
    expect(await getChapter('b1', 0)).toBeUndefined()
    expect(await listOutbox()).toEqual([])
    expect(await getBookmarksSnapshot('b1')).toBeUndefined()
    expect(await getChapter('b2', 0)).toBe('y')
  })

  it('putOutbox 每书一条覆盖；deleteOutbox 带 readAt 时只删相同的', async () => {
    await putOutbox(entry({ readAt: 'T1' }))
    await putOutbox(entry({ readAt: 'T2' }))
    expect(await listOutbox()).toHaveLength(1)
    await deleteOutbox('b1', 'T1')
    expect(await listOutbox()).toHaveLength(1)
    await deleteOutbox('b1', 'T2')
    expect(await listOutbox()).toHaveLength(0)
    await putOutbox(entry())
    await deleteOutbox('b1')
    expect(await listOutbox()).toHaveLength(0)
  })

  it('书签快照读写', async () => {
    await putBookmarksSnapshot('b1', [{ id: 1 } as any])
    expect(await getBookmarksSnapshot('b1')).toEqual([{ id: 1 }])
  })

  it('无登录 token 时 openOfflineDb 返回 null，读写函数安全地什么都不做', async () => {
    localStorage.removeItem('accessToken')
    expect(await openOfflineDb()).toBeNull()
    expect(await getBook('x')).toBeUndefined()
    expect(await listBooks()).toEqual([])
    await putBook(book())
    await putChapter('b1', 0, 'x')
    expect(await evictAutoBooks()).toEqual([])
    expect(await cachedIndexes('b1')).toEqual(new Set())
  })

  it('deleteUserDb 后该用户数据为空', async () => {
    await putBook(book())
    await deleteUserDb('A')
    expect(await listBooks()).toEqual([])
  })
})
