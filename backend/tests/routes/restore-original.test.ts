import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import type Database from 'better-sqlite3';

// 临时 DATA_DIR / BOOKS_DIR：必须在首次 require 源码之前设好
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'restore-route-')));
process.env.DATA_DIR = path.join(ROOT, 'data');
process.env.BOOKS_DIR = path.join(ROOT, 'books');
fs.mkdirSync(process.env.BOOKS_DIR, { recursive: true });
fs.mkdirSync(path.join(process.env.DATA_DIR, 'organized'), { recursive: true });
fs.mkdirSync(path.join(process.env.DATA_DIR, 'covers'), { recursive: true });

// 当前登录用户（各用例切换管理员 / 读者）
let mockUser = { userId: 'u-admin', role: 'admin' };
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
const libraryRoutes = require('../../src/routes/library').default;
/* eslint-enable @typescript-eslint/no-var-requires */

const BOOKS = process.env.BOOKS_DIR!;
const ADMIN = { userId: 'u-admin', role: 'admin' };
const READER = { userId: 'u-reader', role: 'user' };
const TEXT = ['第一章 开端', '内容一。', '第二章 发展', '内容二。'].join('\n');

let server: Server;
let base: string;
beforeAll(async () => {
  db.prepare("INSERT INTO users (id, username, password_hash, role) VALUES ('u-admin', 'boss', 'x', 'admin')").run();
  db.prepare("INSERT INTO users (id, username, password_hash, role) VALUES ('u-reader', 'reader', 'x', 'user')").run();
  const app = express();
  app.use(express.json());
  app.use('/api/library', libraryRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>(r => server.close(() => r()));
  fs.rmSync(ROOT, { recursive: true, force: true });
});

beforeEach(() => {
  mockUser = ADMIN;
  db.exec('DELETE FROM books; DELETE FROM txt_organize_jobs; DELETE FROM txt_organize_chapter_map;');
});

/** 采纳后的状态：整理版 normal，原书 duplicate 且指向整理版，原文件在 BOOKS_DIR */
function addAdopted(): void {
  const src = path.join(BOOKS, 'orig.txt');
  fs.writeFileSync(src, TEXT);
  const org = path.join(process.env.DATA_DIR!, 'organized', 'org1.epub');
  fs.writeFileSync(org, 'epub');
  db.prepare(
    `INSERT INTO books (id, title, author, file_path, file_format, status, file_size, duplicate_of)
     VALUES ('orig1', '测试书', '某人', ?, 'txt', 'duplicate', ?, 'org1')`
  ).run(src, fs.statSync(src).size);
  db.prepare(
    `INSERT INTO books (id, title, author, file_path, file_format, status, file_size, organized_from, organized_job_id)
     VALUES ('org1', '测试书（整理版）', '某人', ?, 'epub', 'normal', 4, 'orig1', 'org1')`
  ).run(org);
}

const call = (method: 'GET' | 'POST', id: string) =>
  fetch(`${base}/api/library/${id}/restore-original`, { method });

describe('restore-original routes', () => {
  it('GET returns status', async () => {
    addAdopted();
    const res = await call('GET', 'org1');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({ available: true, originalId: 'orig1', originalTitle: '测试书' });
  });

  it('GET on a non-organized book returns available:false', async () => {
    addAdopted();
    const res = await call('GET', 'orig1');
    expect(res.status).toBe(200);
    expect((await res.json()).data.available).toBe(false);
  });

  it('POST restores', async () => {
    addAdopted();
    const res = await call('POST', 'org1');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.message).toBe('已恢复原书');
    expect(body.data.originalId).toBe('orig1');
    expect(body.data.migrated).toEqual({ progress: 0, bookmarks: 0, shelf: 0, history: 0, prefs: 0, highlights: 0, mind_nodes: 0 });
    expect((db.prepare("SELECT status FROM books WHERE id = 'orig1'").get() as { status: string }).status).toBe('normal');
    expect(db.prepare("SELECT 1 FROM books WHERE id = 'org1'").get()).toBeUndefined();
  });

  it('POST 409 when unavailable', async () => {
    addAdopted();
    const res = await call('POST', 'orig1');
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('BUSINESS_CONFLICT');
  });

  it('404 unknown book', async () => {
    expect((await call('GET', 'nope')).status).toBe(404);
    expect((await call('POST', 'nope')).status).toBe(404);
  });

  it('403 for non-admin', async () => {
    addAdopted();
    mockUser = READER;
    expect((await call('GET', 'org1')).status).toBe(403);
    expect((await call('POST', 'org1')).status).toBe(403);
    expect(db.prepare("SELECT 1 FROM books WHERE id = 'org1'").get()).toBeDefined();
  });
});
