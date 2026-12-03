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
});
