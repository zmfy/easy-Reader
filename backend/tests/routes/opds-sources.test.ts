import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'opds-sources-'));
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
const sourcesRoutes = require('../../src/routes/opds-sources').default;
const { isNameConflict } = require('../../src/routes/opds-sources');
const { getDb } = require('../../src/db');
/* eslint-enable @typescript-eslint/no-var-requires */

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/opds-sources', sourcesRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/opds-sources`;
});
afterAll(async () => { await new Promise<void>(r => server.close(() => r())); });

const db = getDb();
beforeEach(() => {
  db.prepare('DELETE FROM opds_sources').run();
  db.prepare("DELETE FROM books WHERE id = 'imp-book'").run();
});

const send = (method: string, url: string, role: string, body?: unknown) => fetch(base + url, {
  method,
  headers: { 'content-type': 'application/json', 'x-test-user': 'u', 'x-test-role': role },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const admin = (method: string, url: string, body?: unknown) => send(method, url, 'admin', body);

describe('书源管理', () => {
  it('管理员增删改查，响应里没有 password 字段', async () => {
    const c = await admin('POST', '', { name: '我的库', url: 'https://x.example/opds', username: 'bob', password: 'secret' });
    expect(c.status).toBe(201);
    const created = (await c.json()).data;
    expect(created).toMatchObject({ name: '我的库', url: 'https://x.example/opds', username: 'bob', has_password: true });
    expect(created).not.toHaveProperty('password');

    const list = (await (await admin('GET', '')).json()).data;
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty('password');
    expect(list[0].has_password).toBe(true);

    let u = (await (await admin('PUT', `/${created.id}`, { name: '改名', password: '' })).json()).data;
    expect(u.name).toBe('改名');
    expect(u.has_password).toBe(true);
    expect(u).not.toHaveProperty('password');
    expect((db.prepare('SELECT password FROM opds_sources WHERE id = ?').get(created.id) as { password: string }).password).toBe('secret');

    u = (await (await admin('PUT', `/${created.id}`, { password: null })).json()).data;
    expect(u.has_password).toBe(false);

    expect((await admin('PUT', '/nope', { name: 'x' })).status).toBe(404);
    expect((await admin('DELETE', `/${created.id}`)).status).toBe(200);
    expect((await admin('DELETE', `/${created.id}`)).status).toBe(404);
    expect((await (await admin('GET', '')).json()).data).toHaveLength(0);
  });

  it('读者 403', async () => {
    expect((await send('GET', '', 'user')).status).toBe(403);
    expect((await send('POST', '', 'user', { name: 'a', url: 'https://a.example' })).status).toBe(403);
    expect((await send('PUT', '/x', 'user', { name: 'a' })).status).toBe(403);
    expect((await send('DELETE', '/x', 'user')).status).toBe(403);
  });

  it('url 不是 http(s) 时 422', async () => {
    for (const url of ['ftp://x', 'javascript:alert(1)']) {
      const r = await admin('POST', '', { name: 'bad', url });
      expect(r.status).toBe(422);
      expect((await r.json()).code).toBe('VALIDATION_ERROR');
    }
    const ok = (await (await admin('POST', '', { name: 'ok', url: 'http://a.example/opds' })).json()).data;
    expect((await admin('PUT', `/${ok.id}`, { url: 'ftp://x' })).status).toBe(422);
  });

  it('换了书源地址（不同主机）且密码留空：422 要求重新输入；给新密码或 null 可以保存；同主机换路径照常', async () => {
    const c = (await (await admin('POST', '', { name: 'pw', url: 'https://a.example/opds', username: 'bob', password: 'secret' })).json()).data;
    const pw = () => (db.prepare('SELECT url, password FROM opds_sources WHERE id = ?').get(c.id) as { url: string; password: string | null });
    for (const body of [{ url: 'https://evil.example/opds' }, { url: 'https://evil.example/opds', password: '' }]) {
      const r = await admin('PUT', `/${c.id}`, body);
      expect(r.status).toBe(422);
      expect((await r.json()).message).toBe('换了书源地址，请重新输入密码（或勾选清除密码）');
      expect(pw()).toEqual({ url: 'https://a.example/opds', password: 'secret' });
    }
    // 同源换路径：留空 = 沿用
    expect((await admin('PUT', `/${c.id}`, { url: 'https://a.example/other' })).status).toBe(200);
    expect(pw()).toEqual({ url: 'https://a.example/other', password: 'secret' });
    expect((await admin('PUT', `/${c.id}`, { url: 'https://b.example/opds', password: 'new' })).status).toBe(200);
    expect(pw()).toEqual({ url: 'https://b.example/opds', password: 'new' });
    expect((await admin('PUT', `/${c.id}`, { url: 'https://c.example/opds', password: null })).status).toBe(200);
    expect(pw()).toEqual({ url: 'https://c.example/opds', password: null });
    // 没保存密码时换地址不受限
    expect((await admin('PUT', `/${c.id}`, { url: 'https://d.example/opds' })).status).toBe(200);
  });

  it('地址里带用户名或密码：422 并提示填到下面的栏里', async () => {
    const msg = '请把用户名和密码填在下面的栏里，不要写在地址里';
    for (const url of ['https://bob:secret@a.example/opds', 'https://bob@a.example/opds', 'https://:secret@a.example/opds']) {
      const r = await admin('POST', '', { name: 'cred', url });
      expect(r.status).toBe(422);
      expect((await r.json()).message).toBe(msg);
      const t = await admin('POST', '/test', { url });
      expect(t.status).toBe(422);
      expect((await t.json()).message).toBe(msg);
    }
    const ok = (await (await admin('POST', '', { name: 'ok', url: 'https://a.example/opds' })).json()).data;
    const r = await admin('PUT', `/${ok.id}`, { url: 'https://bob:secret@a.example/opds' });
    expect(r.status).toBe(422);
    expect((await r.json()).message).toBe(msg);
    expect(db.prepare('SELECT COUNT(*) AS n FROM opds_sources WHERE url LIKE ?').get('%@%')).toEqual({ n: 0 });
  });

  it('名称重复 409', async () => {
    await admin('POST', '', { name: 'dup', url: 'https://a.example' });
    const r = await admin('POST', '', { name: 'dup', url: 'https://b.example' });
    expect(r.status).toBe(409);
    expect((await r.json()).code).toBe('BUSINESS_CONFLICT');
    const other = (await (await admin('POST', '', { name: 'other', url: 'https://c.example' })).json()).data;
    expect((await admin('PUT', `/${other.id}`, { name: 'dup' })).status).toBe(409);
  });

  it('isNameConflict 不依赖 instanceof Error（jest 下 SqliteError 可能来自别的 realm）', () => {
    expect(isNameConflict({ code: 'SQLITE_CONSTRAINT_UNIQUE', message: 'UNIQUE constraint failed: opds_sources.name' })).toBe(true);
    expect(isNameConflict({ code: 'SQLITE_CONSTRAINT_UNIQUE', message: 'UNIQUE constraint failed: books.id' })).toBe(false);
    expect(isNameConflict({ message: 'something else' })).toBe(false);
    expect(isNameConflict(null)).toBe(false);
    expect(isNameConflict('UNIQUE constraint failed: opds_sources.name')).toBe(false);
  });

  it('删除书源不删已导入的书', async () => {
    const s = (await (await admin('POST', '', { name: 'src', url: 'https://a.example' })).json()).data;
    db.prepare("INSERT INTO books (id, title, file_path, file_format, file_size, import_source_id, import_source_name) VALUES ('imp-book', 't', '/x.epub', 'epub', 1, ?, 'src')").run(s.id);
    expect((await admin('DELETE', `/${s.id}`)).status).toBe(200);
    const row = db.prepare("SELECT import_source_id, import_source_name FROM books WHERE id = 'imp-book'").get() as { import_source_id: string; import_source_name: string };
    expect(row).toEqual({ import_source_id: s.id, import_source_name: 'src' });
  });
});

describe('导入接口', () => {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const importSvc = require('../../src/services/opds-client/import');
  /* eslint-enable @typescript-eslint/no-var-requires */
  const book = { title: 't', authors: [], categories: [], download: { href: 'https://a.example/b.epub', format: 'epub' } };
  afterEach(() => jest.restoreAllMocks());

  it('提交导入返回任务；参数不合法 422；书源不存在 404；读者 403', async () => {
    const s = (await (await admin('POST', '', { name: 'src', url: 'https://a.example' })).json()).data;
    const job = { id: 'j1', sourceId: s.id, total: 1, done: 0, status: 'running', results: [] };
    const start = jest.spyOn(importSvc, 'startImport').mockReturnValue(job);
    const r = await admin('POST', `/${s.id}/import`, { items: [book] });
    expect(r.status).toBe(200);
    expect((await r.json()).data).toEqual(job);
    expect(start).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: s.id }), [book], 'u');
    expect((await admin('POST', `/${s.id}/import`, { items: [] })).status).toBe(422);
    expect((await admin('POST', `/${s.id}/import`, { items: Array(201).fill(book) })).status).toBe(422);
    expect((await admin('POST', `/${s.id}/import`, { items: [{ ...book, download: { href: 'x', format: 'mobi' } }] })).status).toBe(422);
    expect((await admin('POST', '/nope/import', { items: [book] })).status).toBe(404);
    expect((await send('POST', `/${s.id}/import`, 'user', { items: [book] })).status).toBe(403);
  });

  it('简介过长截断而不是整批拒绝；长下载地址可以；不合法时说清楚是哪本哪项', async () => {
    const s = (await (await admin('POST', '', { name: 'src', url: 'https://a.example' })).json()).data;
    const start = jest.spyOn(importSvc, 'startImport').mockReturnValue({ id: 'j', sourceId: s.id, total: 1, done: 0, status: 'running', results: [] });
    const longHref = 'https://a.example/' + 'x'.repeat(5000) + '.epub';
    const r = await admin('POST', `/${s.id}/import`, { items: [{ ...book, summary: '简'.repeat(30000), cover: longHref, download: { href: longHref, format: 'epub' } }] });
    expect(r.status).toBe(200);
    const passed = start.mock.calls[0][2] as Array<{ summary: string; download: { href: string } }>;
    expect(passed[0].summary).toHaveLength(20000);
    expect(passed[0].download.href).toBe(longHref);

    const tooMany = await admin('POST', `/${s.id}/import`, { items: Array(201).fill(book) });
    expect((await tooMany.json()).message).toBe('一次只能导入 1–200 本');
    const badFormat = await admin('POST', `/${s.id}/import`, { items: [book, { ...book, download: { href: 'x', format: 'mobi' } }] });
    expect((await badFormat.json()).message).toBe('第 2 本《t》的下载地址不合法');
    const hugeHref = await admin('POST', `/${s.id}/import`, { items: [{ ...book, download: { href: 'h'.repeat(9000), format: 'epub' } }] });
    expect(hugeHref.status).toBe(422);
    expect((await hugeHref.json()).message).toBe('第 1 本《t》的下载地址不合法');
  });

  it('已有任务 409 带 jobId；查任务进度，不存在 404', async () => {
    const s = (await (await admin('POST', '', { name: 'src', url: 'https://a.example' })).json()).data;
    jest.spyOn(importSvc, 'startImport').mockImplementation(() => { throw new importSvc.ImportBusyError('j9'); });
    const r = await admin('POST', `/${s.id}/import`, { items: [book] });
    expect(r.status).toBe(409);
    expect((await r.json()).data).toEqual({ jobId: 'j9' });
    const job = { id: 'j9', sourceId: s.id, total: 1, done: 1, status: 'finished', results: [] };
    jest.spyOn(importSvc, 'getImportJob').mockImplementation((id: unknown) => (id === 'j9' ? job : undefined));
    expect((await (await admin('GET', '/import-jobs/j9')).json()).data).toEqual(job);
    jest.spyOn(importSvc, 'startImport').mockImplementation(() => { throw new importSvc.ScanRunningError(); });
    const busy = await admin('POST', `/${s.id}/import`, { items: [book] });
    expect(busy.status).toBe(409);
    expect((await busy.json()).message).toBe('正在扫描书库或批量补全，请稍后再导入');
    expect((await admin('GET', '/import-jobs/zz')).status).toBe(404);
  });
});
