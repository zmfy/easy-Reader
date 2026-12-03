import { openDB, deleteDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Bookmark, Chapter } from '@/types'

export interface OfflineBook {
  bookId: string
  title: string
  author?: string
  format: string
  version: string
  chapters: Chapter[]
  totalChapters: number
  downloadedChapters: number
  bytes: number
  mode: 'auto' | 'full'
  fullStatus?: 'downloading' | 'paused' | 'done' | 'outdated'
  lastReadAt: number
  /** 本机最后阅读位置（outbox 补传成功后被删，离线打开时靠它恢复位置） */
  lastProgress?: Omit<OutboxEntry, 'bookId'>
}

/** 本机能离线读：整本下载已完成，或自动缓存里至少有一章 */
export function isReadableOffline(b: OfflineBook): boolean {
  return b.mode === 'full' ? b.fullStatus === 'done' : b.downloadedChapters > 0
}

export interface OutboxEntry {
  bookId: string
  chapterIndex: number
  chapterTitle: string
  scrollTop: number
  paragraphIndex: number
  paragraphOffset: number
  readAt: string
}

interface ChapterRecord {
  bookId: string
  index: number
  content: string
  bytes: number
}

interface BookmarksRecord {
  bookId: string
  list: Bookmark[]
}

interface OfflineSchema extends DBSchema {
  books: { key: string; value: OfflineBook }
  chapters: { key: [string, number]; value: ChapterRecord; indexes: { bookId: string } }
  outbox: { key: string; value: OutboxEntry }
  bookmarks: { key: string; value: BookmarksRecord }
}

const dbName = (userId: string) => `easyreader-offline-${userId}`

export function currentUserId(): string | null {
  try {
    // accessToken 缺失时（只剩 refreshToken）也能从它的 payload 取 userId
    const token = localStorage.getItem('accessToken') || localStorage.getItem('refreshToken')
    if (!token) return null
    const payload = JSON.parse(atob(token.split('.')[1]))
    return payload.userId ? String(payload.userId) : null
  } catch {
    return null
  }
}

const connections = new Map<string, Promise<IDBPDatabase<OfflineSchema>>>()

export function openOfflineDb(userId?: string): Promise<IDBPDatabase<OfflineSchema> | null> {
  const uid = userId ?? currentUserId()
  if (!uid) return Promise.resolve(null)
  let conn = connections.get(uid)
  if (!conn) {
    conn = openDB<OfflineSchema>(dbName(uid), 1, {
      upgrade(db) {
        db.createObjectStore('books', { keyPath: 'bookId' })
        const chapters = db.createObjectStore('chapters', { keyPath: ['bookId', 'index'] })
        chapters.createIndex('bookId', 'bookId')
        db.createObjectStore('outbox', { keyPath: 'bookId' })
        db.createObjectStore('bookmarks', { keyPath: 'bookId' })
      },
      blocking() {
        // 其他标签页要删库 / 升级：放开连接
        connections.delete(uid)
        conn!.then(db => db.close()).catch(() => {})
      },
      terminated() {
        connections.delete(uid)
      },
    })
    connections.set(uid, conn)
    conn.catch(() => connections.delete(uid))
  }
  return conn
}

// 新建一本书的本机记录（阅读器自动缓存与整本下载共用，计数从 0 开始，由 putChapter 累加）
export function newOfflineBook(
  b: Pick<OfflineBook, 'bookId' | 'title' | 'author' | 'format' | 'version' | 'chapters' | 'mode' | 'lastReadAt'>,
): OfflineBook {
  return { ...b, totalChapters: b.chapters.length, downloadedChapters: 0, bytes: 0 }
}

export async function getBook(bookId: string): Promise<OfflineBook | undefined> {
  const db = await openOfflineDb()
  return db ? db.get('books', bookId) : undefined
}

export async function putBook(book: OfflineBook): Promise<void> {
  const db = await openOfflineDb()
  if (db) await db.put('books', book)
}

// 只改部分字段：与 putChapter 同在事务内读改写，避免覆盖并发写入的 bytes / downloadedChapters
export async function patchBook(bookId: string, patch: Partial<Omit<OfflineBook, 'bookId'>>): Promise<boolean> {
  const db = await openOfflineDb()
  if (!db) return false
  const tx = db.transaction('books', 'readwrite')
  const cur = await tx.store.get(bookId)
  if (cur) await tx.store.put({ ...cur, ...patch })
  await tx.done
  return !!cur
}

export async function listBooks(): Promise<OfflineBook[]> {
  const db = await openOfflineDb()
  if (!db) return []
  const all = await db.getAll('books')
  return all.sort((a, b) => b.lastReadAt - a.lastReadAt)
}

export async function getChapter(bookId: string, index: number): Promise<string | undefined> {
  const db = await openOfflineDb()
  if (!db) return undefined
  return (await db.get('chapters', [bookId, index]))?.content
}

export async function putChapter(bookId: string, index: number, content: string): Promise<void> {
  const db = await openOfflineDb()
  if (!db) return
  const bytes = new Blob([content]).size
  const tx = db.transaction(['books', 'chapters'], 'readwrite')
  const old = await tx.objectStore('chapters').get([bookId, index])
  await tx.objectStore('chapters').put({ bookId, index, content, bytes })
  const book = await tx.objectStore('books').get(bookId)
  if (book) {
    book.bytes += bytes - (old?.bytes ?? 0)
    if (!old) book.downloadedChapters += 1
    await tx.objectStore('books').put(book)
  }
  await tx.done
}

export async function hasChapter(bookId: string, index: number): Promise<boolean> {
  const db = await openOfflineDb()
  if (!db) return false
  return (await db.getKey('chapters', [bookId, index])) !== undefined
}

export async function cachedIndexes(bookId: string): Promise<Set<number>> {
  const db = await openOfflineDb()
  if (!db) return new Set()
  const keys = await db.getAllKeysFromIndex('chapters', 'bookId', bookId)
  return new Set(keys.map(k => k[1]))
}

export async function deleteBookData(bookId: string): Promise<void> {
  const db = await openOfflineDb()
  if (!db) return
  const tx = db.transaction(['books', 'chapters', 'outbox', 'bookmarks'], 'readwrite')
  await Promise.all([
    tx.objectStore('books').delete(bookId),
    tx.objectStore('chapters').delete(IDBKeyRange.bound([bookId, -Infinity], [bookId, Infinity])),
    tx.objectStore('outbox').delete(bookId),
    tx.objectStore('bookmarks').delete(bookId),
    tx.done,
  ])
}

export async function evictAutoBooks(max = 30): Promise<string[]> {
  const autos = (await listBooks()).filter(b => b.mode === 'auto')
  if (autos.length <= max) return []
  const victims = autos.slice(max).map(b => b.bookId)  // listBooks 已按 lastReadAt 降序，尾部最旧
  for (const id of victims) await deleteBookData(id)
  return victims
}

export async function putOutbox(e: OutboxEntry): Promise<void> {
  const db = await openOfflineDb()
  if (db) await db.put('outbox', e)
}

export async function listOutbox(): Promise<OutboxEntry[]> {
  const db = await openOfflineDb()
  return db ? db.getAll('outbox') : []
}

export async function deleteOutbox(bookId: string, readAt?: string): Promise<void> {
  const db = await openOfflineDb()
  if (!db) return
  if (readAt === undefined) {
    await db.delete('outbox', bookId)
    return
  }
  const tx = db.transaction('outbox', 'readwrite')
  const cur = await tx.store.get(bookId)
  if (cur && cur.readAt === readAt) await tx.store.delete(bookId)
  await tx.done
}

export async function putBookmarksSnapshot(bookId: string, list: Bookmark[]): Promise<void> {
  const db = await openOfflineDb()
  if (db) await db.put('bookmarks', { bookId, list })
}

export async function getBookmarksSnapshot(bookId: string): Promise<Bookmark[] | undefined> {
  const db = await openOfflineDb()
  if (!db) return undefined
  return (await db.get('bookmarks', bookId))?.list
}

export async function deleteUserDb(userId: string): Promise<void> {
  const conn = connections.get(userId)
  connections.delete(userId)
  if (conn) {
    try { (await conn).close() } catch { /* 连接已失败，忽略 */ }
  }
  await deleteDB(dbName(userId))
}
