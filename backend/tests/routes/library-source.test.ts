import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'library-source-'));
process.env.DATA_DIR = DATA;

// 认证：x-test-user 指定当前用户，x-test-role 指定角色
jest.mock('../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../src/middleware/auth');
  const fake = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const user = req.header('x-test-user');
    if (!user) { res.status(401).json({ success: false }); return; }
    (req as unknown as { user: unknown }).user = { userId: user, role: req.header('x-test-role') || 'user', type: 'access' };
    next();
  };
  return { ...actual, authMiddleware: fake };
});

/* eslint-disable @typescript-eslint/no-var-requires */
const libraryRoutes = require('../../src/routes/library').default;
const { getDb } = require('../../src/db');
/* eslint-enable @typescript-eslint/no-var-requires */

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/library', libraryRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/library`;
});
afterAll(async () => { await new Promise<void>(r => server.close(() => r())); });

const db = getDb();
beforeEach(() => {
  db.prepare("DELETE FROM books WHERE id LIKE 'ls-%'").run();
  const ins = db.prepare('INSERT INTO books (id, title, file_path, file_format, file_size, import_source_id, import_source_name) VALUES (?, ?, ?, ?, 1, ?, ?)');
  ins.run('ls-local', 'local-book', '/l.epub', 'epub', null, null);
  ins.run('ls-a', 'a-book', '/a.epub', 'epub', 'sid-a', '书源甲');
  ins.run('ls-b', 'b-book', '/b.epub', 'epub', 'sid-b', '书源乙');
  ins.run('ls-b2', 'b2-book', '/b2.epub', 'epub', 'sid-b', '书源乙');
});

const get = (url: string, role: string) => fetch(base + url, { headers: { 'x-test-user': 'u', 'x-test-role': role } });
const ids = async (url: string, role: string) =>
  ((await (await get(url, role)).json()).data as Array<{ id: string }>).map(b => b.id).filter(i => i.startsWith('ls-')).sort();

describe('书库来源筛选', () => {
  it('管理员按 local / imported / 书源名筛选', async () => {
    expect(await ids('?pageSize=100&source=local', 'admin')).toEqual(['ls-local']);
    expect(await ids('?pageSize=100&source=imported', 'admin')).toEqual(['ls-a', 'ls-b', 'ls-b2']);
    expect(await ids('?pageSize=100&source=' + encodeURIComponent('书源乙'), 'admin')).toEqual(['ls-b', 'ls-b2']);
    expect(await ids('?pageSize=100', 'admin')).toEqual(['ls-a', 'ls-b', 'ls-b2', 'ls-local']);
  });

  it('读者列表与详情无 import_source 字段、source 参数无效', async () => {
    expect(await ids('?pageSize=100&source=local', 'user')).toEqual(['ls-a', 'ls-b', 'ls-b2', 'ls-local']);
    const list = (await (await get('?pageSize=100', 'user')).json()).data as Array<Record<string, unknown>>;
    for (const b of list) {
      expect(b).not.toHaveProperty('import_source_id');
      expect(b).not.toHaveProperty('import_source_name');
    }
    const detail = (await (await get('/ls-a', 'user')).json()).data;
    expect(detail).not.toHaveProperty('import_source_id');
    expect(detail).not.toHaveProperty('import_source_name');
    const adminDetail = (await (await get('/ls-a', 'admin')).json()).data;
    expect(adminDetail.import_source_name).toBe('书源甲');
  });

  it('GET /sources 已去掉（来源筛选改为搜索词「外部导入」）', async () => {
    expect((await get('/sources', 'admin')).status).not.toBe(200);
  });
});

describe('目录可能没切好（toc_suspect）', () => {
  beforeEach(() => {
    db.prepare("DELETE FROM books WHERE id LIKE 'ls-t%'").run();
    const ins = db.prepare("INSERT INTO books (id, title, file_path, file_format, file_size, toc_suspect, organized_from) VALUES (?, ?, ?, 'txt', 1, ?, ?)");
    ins.run('ls-t1', 't1', '/t1.txt', '整本没有识别出章节，按长度分成了 3 段', null);
    ins.run('ls-t2', 't2', '/t2.txt', '有一章占全书 60%', null);
    ins.run('ls-t3', 't3', '/t3.txt', null, null);
    ins.run('ls-t2o', 't2-org', '/t2o.txt', null, 'ls-t2');
  });
  const tIds = async (url: string) => (await ids(url, 'admin')).filter(i => i.startsWith('ls-t'));

  it('status=problems / toc_suspect 含可疑书；有整理版的原书不含', async () => {
    expect(await tIds('?pageSize=100&status=problems')).toEqual(['ls-t1']);
    expect(await tIds('?pageSize=100&status=toc_suspect')).toEqual(['ls-t1']);
  });

  it('非管理员列表 / 详情不返回 toc_suspect，管理员能看到', async () => {
    const list = (await (await get('?pageSize=100', 'user')).json()).data as Array<Record<string, unknown>>;
    expect(list.find(b => b.id === 'ls-t1')).toBeDefined();
    expect(list.every(b => !('toc_suspect' in b))).toBe(true);
    const detail = (await (await get('/ls-t1', 'user')).json()).data;
    expect('toc_suspect' in detail).toBe(false);
    expect((await (await get('/ls-t1', 'admin')).json()).data.toc_suspect).toMatch(/^整本没有/);
    expect((await (await get('/ls-t2', 'admin')).json()).data.toc_suspect).toBeNull();
  });
});
