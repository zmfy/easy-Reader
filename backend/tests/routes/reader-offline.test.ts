import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-offline-'));
const BOOKS = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-offline-books-'));
process.env.DATA_DIR = DATA;
process.env.BOOKS_DIR = BOOKS;

jest.mock('../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../src/middleware/auth');
  return {
    ...actual,
    authMiddleware: (req: express.Request, res: express.Response, next: express.NextFunction) => {
      (req as unknown as { user: unknown }).user = { userId: 'u1', role: 'admin' };
      next();
    },
  };
});

/* eslint-disable @typescript-eslint/no-var-requires */
const readerRoutes = require('../../src/routes/reader').default;
const { getDb } = require('../../src/db');
/* eslint-enable @typescript-eslint/no-var-requires */

const TXT_PATH = path.join(BOOKS, 't1.txt');
const TXT_BODY = ['第一章 开始', '这是第一章的正文。', '第二章 继续', '这是第二章的正文。', '第三章 结束', '这是第三章的正文。'].join('\n') + '\n';

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/reader', readerRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => { await new Promise<void>(r => server.close(() => r())); });

beforeEach(() => {
  const db = getDb();
  db.prepare('DELETE FROM books').run();
  fs.writeFileSync(TXT_PATH, TXT_BODY);
  fs.copyFileSync(path.join(__dirname, '../fixtures/pdf-tools/qpdf-user.pdf'), path.join(BOOKS, 'p1.pdf'));
  const ins = db.prepare('INSERT INTO books (id, title, file_path, file_format, status, duplicate_of) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run('t1', '正常', TXT_PATH, 'txt', 'normal', null);
  ins.run('p1', 'PDF', path.join(BOOKS, 'p1.pdf'), 'pdf', 'normal', null);
  ins.run('old', '被取代', TXT_PATH, 'txt', 'duplicate', 't1');
  ins.run('gone', '取代者不存在', TXT_PATH, 'txt', 'duplicate', 'nope');
});

describe('离线阅读后端', () => {
  it('chapters 返回 version，文件改动后 version 变化', async () => {
    const first = (await (await fetch(`${base}/reader/t1/chapters`)).json()).data;
    expect(first.chapters).toHaveLength(3);
    const v1 = first.version;
    expect(v1).toMatch(/^\d+:\d+$/);
    fs.appendFileSync(TXT_PATH, '\n补一行');
    const v2 = (await (await fetch(`${base}/reader/t1/chapters`)).json()).data.version;
    expect(v2).not.toBe(v1);
  });
  it('offline 分批返回章节，内容与单章接口一致', async () => {
    const r = (await (await fetch(`${base}/reader/t1/offline?from=1&count=2`)).json()).data;
    expect(r.total).toBe(3);
    expect(r.chapters.map((c: { index: number }) => c.index)).toEqual([1, 2]);
    const single = (await (await fetch(`${base}/reader/t1/chapter/1`)).json()).data.content;
    expect(r.chapters[0].content).toBe(single);
    expect(r.version).toMatch(/^\d+:\d+$/);
  });
  it('offline count 超过 100 → 422；from 越界 → 空数组', async () => {
    expect((await fetch(`${base}/reader/t1/offline?from=0&count=101`)).status).toBe(422);
    expect((await (await fetch(`${base}/reader/t1/offline?from=9`)).json()).data.chapters).toEqual([]);
  });
  it('PDF 请求 offline → 409', async () => {
    expect((await fetch(`${base}/reader/p1/offline`)).status).toBe(409);
  });
  it('被取代的书：chapters / offline → 409 BOOK_REPLACED 带 replacedBy', async () => {
    for (const url of ['/reader/old/chapters', '/reader/old/offline']) {
      const res = await fetch(base + url);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'BOOK_REPLACED', data: { replacedBy: 't1' } });
    }
  });
  it('duplicate 但取代者不存在 → 照常可读（不报 BOOK_REPLACED）', async () => {
    expect((await fetch(`${base}/reader/gone/chapters`)).status).toBe(200);
  });
  it('书籍文件暂时不在（如 NAS 未挂载）→ 404 FILE_UNAVAILABLE；书籍记录不存在仍是 RESOURCE_NOT_FOUND', async () => {
    fs.unlinkSync(TXT_PATH);
    for (const url of ['/reader/t1/chapters', '/reader/t1/chapter/0', '/reader/t1/offline', '/reader/t1/raw']) {
      const res = await fetch(base + url);
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ code: 'FILE_UNAVAILABLE', message: '文件不存在' });
    }
    const missing = await fetch(`${base}/reader/no-such-book/chapters`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });
});

describe('进度 readAt 先后判断', () => {
  const post = (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  beforeEach(() => { getDb().prepare('DELETE FROM reading_progress').run(); });

  it('readAt 早于服务器记录 → 不覆盖并返回 stale', async () => {
    await post('/reader/t1/progress', { chapterIndex: 10, scrollTop: 0, readAt: '2026-12-01T10:00:00Z' });
    const r = await (await post('/reader/t1/progress', { chapterIndex: 5, scrollTop: 0, readAt: '2026-12-01T09:00:00Z' })).json();
    expect(r.data).toMatchObject({ stale: true, chapter_index: 10 });
  });
  it('readAt 晚于服务器记录 → 覆盖，updated_at 写 readAt', async () => {
    await post('/reader/t1/progress', { chapterIndex: 5, scrollTop: 0, readAt: '2026-12-01T09:00:00Z' });
    const r = await (await post('/reader/t1/progress', { chapterIndex: 8, scrollTop: 0, readAt: '2026-12-01T09:30:00Z' })).json();
    expect(r.data).toMatchObject({ chapter_index: 8, updated_at: '2026-12-01 09:30:00' });
    expect(r.data.stale).toBeUndefined();
  });
  it('readAt 超前服务器 5 分钟以上 → 按服务器当前时间写入', async () => {
    const future = new Date(Date.now() + 3600_000).toISOString();
    const r = await (await post('/reader/t1/progress', { chapterIndex: 1, scrollTop: 0, readAt: future })).json();
    expect(Date.parse(r.data.updated_at.replace(' ', 'T') + 'Z')).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
  });
  it('不带 readAt 保持旧行为', async () => {
    const r = await (await post('/reader/t1/progress', { chapterIndex: 2, scrollTop: 0 })).json();
    expect(r.data.chapter_index).toBe(2);
  });
  it('被取代的书写进度 → 409 BOOK_REPLACED 且不写入', async () => {
    const res = await post('/reader/old/progress', { chapterIndex: 3, scrollTop: 0 });
    expect(res.status).toBe(409);
    expect(getDb().prepare("SELECT 1 FROM reading_progress WHERE book_id = 'old'").get()).toBeUndefined();
  });
  it('readAt 不是合法时间 → 422', async () => {
    expect((await post('/reader/t1/progress', { chapterIndex: 1, scrollTop: 0, readAt: 'abc' })).status).toBe(422);
  });
});
