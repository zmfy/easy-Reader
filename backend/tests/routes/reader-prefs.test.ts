import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import type Database from 'better-sqlite3';

// 临时 DATA_DIR / BOOKS_DIR：必须在首次 require 源码之前设好
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reader-prefs-')));
process.env.DATA_DIR = path.join(ROOT, 'data');
process.env.BOOKS_DIR = path.join(ROOT, 'books');
fs.mkdirSync(process.env.BOOKS_DIR, { recursive: true });
fs.mkdirSync(path.join(process.env.DATA_DIR, 'covers'), { recursive: true });

let mockUser = { userId: 'u1', role: 'user' };
jest.mock('../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../src/middleware/auth');
  return {
    ...actual,
    authMiddleware: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
      (req as unknown as { user: unknown }).user = mockUser;
      next();
    },
  };
});

/* eslint-disable @typescript-eslint/no-var-requires */
const db: Database.Database = require('../../src/db').getDb();
const readerRoutes = require('../../src/routes/reader').default;
const { deleteBookRelations, deleteUserData } = require('../../src/services/relation-cleanup');
/* eslint-enable @typescript-eslint/no-var-requires */

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/reader', readerRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/reader`;
});
afterAll(async () => {
  await new Promise<void>(r => server.close(() => r()));
  fs.rmSync(ROOT, { recursive: true, force: true });
});

beforeEach(() => {
  mockUser = { userId: 'u1', role: 'user' };
  db.exec('DELETE FROM reader_book_prefs; DELETE FROM books;');
  // getReadableBook 要求文件存在
  const file = path.join(process.env.BOOKS_DIR!, 'b1.txt');
  fs.writeFileSync(file, '第一章 开端\n内容');
  db.prepare("INSERT INTO books (id, title, file_path, file_format, status) VALUES ('b1', '书', ?, 'txt', 'normal')").run(file);
});

const get = (id = 'b1') => fetch(`${base}/${id}/prefs`);
const put = (body: unknown, id = 'b1') => fetch(`${base}/${id}/prefs`, {
  method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

describe('GET/PUT /api/reader/:bookId/prefs', () => {
  it('default false', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ tocChaptersOnly: false });
  });

  it('put then get true，再改回 false', async () => {
    const res = await put({ tocChaptersOnly: true });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ tocChaptersOnly: true });
    expect((await (await get()).json()).data).toEqual({ tocChaptersOnly: true });
    await put({ tocChaptersOnly: false });
    expect((await (await get()).json()).data).toEqual({ tocChaptersOnly: false });
    expect((db.prepare('SELECT COUNT(*) AS n FROM reader_book_prefs').get() as { n: number }).n).toBe(1);
  });

  it('prefs are per user', async () => {
    await put({ tocChaptersOnly: true });
    mockUser = { userId: 'u2', role: 'user' };
    expect((await (await get()).json()).data).toEqual({ tocChaptersOnly: false });
  });

  it('unknown book 404', async () => {
    expect((await get('nope')).status).toBe(404);
    expect((await put({ tocChaptersOnly: true }, 'nope')).status).toBe(404);
  });

  it('invalid body 422', async () => {
    expect((await put({})).status).toBe(422);
    expect((await put({ tocChaptersOnly: 'yes' })).status).toBe(422);
    expect((await put({}, 'nope')).status).toBe(404);
  });

  it('删书 / 删用户后记录消失', async () => {
    await put({ tocChaptersOnly: true });
    mockUser = { userId: 'u2', role: 'user' };
    await put({ tocChaptersOnly: true });
    const n = () => (db.prepare('SELECT COUNT(*) AS n FROM reader_book_prefs').get() as { n: number }).n;
    expect(n()).toBe(2);
    deleteUserData(db, 'u2');
    expect(n()).toBe(1);
    deleteBookRelations(db, ['b1']);
    expect(n()).toBe(0);
  });
});
