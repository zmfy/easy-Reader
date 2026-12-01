import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'opds-browse-'));
process.env.DATA_DIR = DATA;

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
const { getDb } = require('../../src/db');
/* eslint-enable @typescript-eslint/no-var-requires */

const FIX = path.join(__dirname, '../fixtures/opds-client');
const fixture = (n: string) => fs.readFileSync(path.join(FIX, n), 'utf8');

let upstream: http.Server;
let upBase = '';
let server: Server;
let base: string;
let sourceId = '';
let searchSeen: string[] = [];
let root = 'easyreader-books.xml';
let rootPrefix = '';

const ATOM = 'application/atom+xml';
beforeAll(async () => {
  upstream = http.createServer((req, res) => {
    const url = new URL(req.url || '/', upBase);
    const send = (body: string | Buffer, type: string, status = 200) => { res.writeHead(status, { 'content-type': type }); res.end(body); };
    if (url.pathname === '/opds') return send(rootPrefix + fixture(root).replace(/https:\/\/www\.example\.org/g, upBase), ATOM);
    if (url.pathname === '/opds/opensearch.xml') return send(fixture('opensearch.xml'), 'application/opensearchdescription+xml');
    if (url.pathname === '/opds/search') { searchSeen.push(req.url || ''); return send(fixture('calibre-books.xml'), ATOM); }
    if (url.pathname === '/ebooks/search.opds/') { searchSeen.push(req.url || ''); return send(fixture('calibre-books.xml'), ATOM); }
    if (url.pathname === '/img.jpg') return send(Buffer.from([1, 2, 3]), 'image/jpeg');
    if (url.pathname === '/not-img') return send('<html></html>', 'text/html');
    if (url.pathname === '/nosearch') return send('<feed xmlns="http://www.w3.org/2005/Atom"><title>无搜索</title></feed>', ATOM);
    if (url.pathname === '/tpl') return send('<feed xmlns="http://www.w3.org/2005/Atom"><title>模板</title><link rel="search" href="/opds/search?q={searchTerms}&amp;c={count}&amp;i={startIndex}&amp;p={startPage}&amp;l={language}&amp;e={inputEncoding}&amp;o={os:optional?}" type="application/atom+xml"/></feed>', ATOM);
    if (url.pathname === '/html') return send('<html></html>', 'text/html');
    if (url.pathname === '/secret-pw') {
      if (req.headers.authorization === 'Basic ' + Buffer.from('u:pw').toString('base64')) return send(fixture('easyreader-books.xml'), ATOM);
      return send('no', 'text/plain', 401);
    }
    if (url.pathname === '/secret') { if (req.headers.authorization) return send(fixture('easyreader-books.xml'), ATOM); return send('no', 'text/plain', 401); }
    send('nf', 'text/plain', 404);
  });
  await new Promise<void>(r => upstream.listen(0, '127.0.0.1', () => r()));
  upBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

  const app = express();
  app.use(express.json());
  app.use('/api/opds-sources', sourcesRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/opds-sources`;
});
afterAll(async () => {
  await new Promise<void>(r => server.close(() => r()));
  await new Promise<void>(r => upstream.close(() => r()));
});

const sourcesMod = require('../../src/services/opds-client/sources');
const db = getDb();
const hdr = (role: string) => ({ 'x-test-user': 'u', 'x-test-role': role });
const get = (url: string, role = 'admin') => fetch(base + url, { headers: hdr(role) });
const post = (url: string, role = 'admin') => fetch(base + url, { method: 'POST', headers: hdr(role) });

beforeEach(async () => {
  db.prepare('DELETE FROM opds_sources').run();
  db.prepare("DELETE FROM books WHERE id LIKE 'br-%'").run();
  searchSeen = [];
  root = 'easyreader-books.xml';
  rootPrefix = '';
  const r = await fetch(base, { method: 'POST', headers: { ...hdr('admin'), 'content-type': 'application/json' }, body: JSON.stringify({ name: 'up', url: `${upBase}/opds` }) });
  sourceId = (await r.json()).data.id;
});

describe('书源浏览', () => {
  it('feed 返回解析结果并标出已在书库', async () => {
    db.prepare("INSERT INTO books (id, title, author, file_path, file_format, file_size) VALUES ('br-1', '三体', '刘慈欣', '/a.epub', 'epub', 1)").run();
    const r = await get(`/${sourceId}/feed`);
    expect(r.status).toBe(200);
    const d = (await r.json()).data;
    expect(d.title).toBe('最近添加');
    expect(d.searchable).toBe(true);
    expect(d.next).toBeTruthy();
    const book = d.entries.find((e: { title: string }) => e.title === '三体');
    expect(book.inLibrary).toEqual({ bookId: 'br-1' });
  });

  it('feed 前面有空白 / BOM 也能解析', async () => {
    rootPrefix = '﻿\n  ';
    const r = await get(`/${sourceId}/feed`);
    expect(r.status).toBe(200);
    expect((await r.json()).data.title).toBe('最近添加');
  });

  it('feed 不是 OPDS → 502 不是 OPDS 目录', async () => {
    const r = await get(`/${sourceId}/feed?url=${encodeURIComponent(upBase + '/html')}`);
    expect(r.status).toBe(502);
    expect((await r.json()).message).toBe('不是 OPDS 目录');
  });

  it('局域网书源：第一次使用时自动判断并保存（127.0.0.1 → 局域网）', async () => {
    expect((await get(`/${sourceId}/feed`)).status).toBe(200);
    expect((db.prepare('SELECT is_lan FROM opds_sources WHERE id = ?').get(sourceId) as { is_lan: number }).is_lan).toBe(1);
  });

  it('已记为公网的书源，地址解析到内网时拦截（防 DNS 重绑定），不会请求到内网', async () => {
    db.prepare('UPDATE opds_sources SET is_lan = 0 WHERE id = ?').run(sourceId);
    const r = await get(`/${sourceId}/feed`);
    expect(r.status).toBe(502);
    expect((await r.json()).message).toBe('书源地址不合法');
    expect((await post(`/${sourceId}/test`)).status).toBe(200);
  });

  it('书源不存在 404；读者 403', async () => {
    expect((await get('/nope/feed')).status).toBe(404);
    expect((await get(`/${sourceId}/feed`, 'user')).status).toBe(403);
    expect((await get(`/${sourceId}/search?q=a`, 'user')).status).toBe(403);
    expect((await get(`/${sourceId}/image?url=x`, 'user')).status).toBe(403);
    expect((await post(`/${sourceId}/test`, 'user')).status).toBe(403);
  });

  it('search 用 OpenSearch 模板替换 searchTerms（URL 编码中文）', async () => {
    const r = await get(`/${sourceId}/search?q=${encodeURIComponent('三体 刘')}`);
    expect(r.status).toBe(200);
    expect(searchSeen).toHaveLength(1);
    expect(searchSeen[0]).toContain('q=' + encodeURIComponent('三体 刘'));
    expect(searchSeen[0]).not.toContain('{');
    expect((await r.json()).data.entries.length).toBeGreaterThan(0);
  });

  it('search：feed 里的 search 链接本身就是 Atom 模板时直接使用', async () => {
    root = 'open-access.xml';
    const r = await get(`/${sourceId}/search?q=${encodeURIComponent('狄更斯')}`);
    expect(r.status).toBe(200);
    expect(searchSeen[0]).toBe('/ebooks/search.opds/?query=' + encodeURIComponent('狄更斯'));
  });

  it('无搜索 422', async () => {
    db.prepare('UPDATE opds_sources SET url = ? WHERE id = ?').run(`${upBase}/nosearch`, sourceId);
    const feed = await get(`/${sourceId}/feed`);
    expect((await feed.json()).data.searchable).toBe(false);
    const r = await get(`/${sourceId}/search?q=a`);
    expect(r.status).toBe(422);
    expect((await r.json()).message).toBe('这个书源不支持搜索');
  });

  it('image 非图片 415，图片透传并带缓存头', async () => {
    const bad = await get(`/${sourceId}/image?url=${encodeURIComponent(upBase + '/not-img')}`);
    expect(bad.status).toBe(415);
    const ok = await get(`/${sourceId}/image?url=${encodeURIComponent(upBase + '/img.jpg')}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/jpeg');
    expect(ok.headers.get('cache-control')).toBe('private, max-age=86400');
    expect(Buffer.from(await ok.arrayBuffer())).toEqual(Buffer.from([1, 2, 3]));
  });

  it('test 成功返回标题', async () => {
    const r = await post(`/${sourceId}/test`);
    expect((await r.json()).data).toEqual({ ok: true, title: '最近添加' });
  });

  it('test 认证失败给中文原因', async () => {
    db.prepare('UPDATE opds_sources SET url = ? WHERE id = ?').run(`${upBase}/secret`, sourceId);
    const r = await post(`/${sourceId}/test`);
    expect((await r.json()).data).toEqual({ ok: false, reason: '用户名或密码不对' });
  });

  it('test 非 OPDS / HTTP 错误 / 连不上', async () => {
    db.prepare('UPDATE opds_sources SET url = ? WHERE id = ?').run(`${upBase}/html`, sourceId);
    expect((await (await post(`/${sourceId}/test`)).json()).data).toEqual({ ok: false, reason: '不是 OPDS 目录' });
    db.prepare('UPDATE opds_sources SET url = ? WHERE id = ?').run(`${upBase}/missing`, sourceId);
    const d = (await (await post(`/${sourceId}/test`)).json()).data;
    expect(d.ok).toBe(false);
    expect(typeof d.reason).toBe('string');
    db.prepare('UPDATE opds_sources SET url = ? WHERE id = ?').run('http://127.0.0.1:1/opds', sourceId);
    expect((await (await post(`/${sourceId}/test`)).json()).data).toEqual({ ok: false, reason: '连不上' });
  });

  describe('POST /test：不保存直接测试表单里的配置', () => {
    const postJson = (body: unknown, role = 'admin') => fetch(base + '/test', {
      method: 'POST', headers: { ...hdr(role), 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const rows = () => db.prepare('SELECT id, name, url, username, password FROM opds_sources ORDER BY id').all();

    it('成功返回标题，不写书源表', async () => {
      const before = rows();
      const r = await postJson({ url: `${upBase}/opds` });
      expect(r.status).toBe(200);
      expect((await r.json()).data).toEqual({ ok: true, title: '最近添加' });
      expect(rows()).toEqual(before);
    });

    it('认证失败给中文原因', async () => {
      const r = await postJson({ url: `${upBase}/secret-pw`, username: 'u', password: 'bad' });
      expect((await r.json()).data).toEqual({ ok: false, reason: '用户名或密码不对' });
      const ok = await postJson({ url: `${upBase}/secret-pw`, username: 'u', password: 'pw' });
      expect((await ok.json()).data).toEqual({ ok: true, title: '最近添加' });
    });

    it('带 id 且密码留空：用这个书源已保存的密码；响应不含密码；不改已保存的配置', async () => {
      sourcesMod.updateSource(db, sourceId, { url: `${upBase}/opds`, username: 'u', password: 'pw' });
      const before = rows();
      const r = await postJson({ id: sourceId, url: `${upBase}/secret-pw`, username: 'u', password: '' });
      const text = await r.text();
      expect(JSON.parse(text).data).toEqual({ ok: true, title: '最近添加' });
      expect(text).not.toContain('"pw"');
      expect((await (await postJson({ id: sourceId, url: `${upBase}/secret-pw`, username: 'u' })).json()).data.ok).toBe(true);
      // 不带 id 就没有已保存的密码可用
      expect((await (await postJson({ url: `${upBase}/secret-pw`, username: 'u' })).json()).data)
        .toEqual({ ok: false, reason: '用户名或密码不对' });
      // password: null = 按「清除密码」测试
      expect((await (await postJson({ id: sourceId, url: `${upBase}/secret-pw`, username: 'u', password: null })).json()).data)
        .toEqual({ ok: false, reason: '用户名或密码不对' });
      expect(rows()).toEqual(before);
    });

    it('带 id 但换了主机且密码留空：不把已保存的密码发给新主机', async () => {
      const seen: Array<string | undefined> = [];
      const other = http.createServer((req, res) => {
        seen.push(req.headers.authorization);
        res.writeHead(401, { 'content-type': 'text/plain' }); res.end('no');
      });
      await new Promise<void>(r => other.listen(0, '127.0.0.1', () => r()));
      try {
        sourcesMod.updateSource(db, sourceId, { url: `${upBase}/opds`, username: 'u', password: 'pw' });
        const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}/opds`;
        for (const body of [{ id: sourceId, url: otherUrl, username: 'u' }, { id: sourceId, url: otherUrl, username: 'u', password: '' }]) {
          const r = await postJson(body);
          expect((await r.json()).data).toEqual({ ok: false, reason: '用户名或密码不对' });
        }
        expect(seen.length).toBeGreaterThan(0);
        expect(seen.some(h => h === 'Basic ' + Buffer.from('u:pw').toString('base64'))).toBe(false);
        // 换主机但填了新密码：用新密码
        await postJson({ id: sourceId, url: otherUrl, username: 'u', password: 'neu' });
        expect(seen[seen.length - 1]).toBe('Basic ' + Buffer.from('u:neu').toString('base64'));
      } finally {
        await new Promise<void>(r => other.close(() => r()));
      }
    });

    it('地址不合法 422；书源 id 不存在 404；读者 403', async () => {
      expect((await postJson({ url: 'ftp://x/opds' })).status).toBe(422);
      expect((await postJson({ id: 'nope', url: `${upBase}/opds` })).status).toBe(404);
      expect((await postJson({ url: `${upBase}/opds` }, 'user')).status).toBe(403);
    });
  });

  it('OpenSearch 必选参数填默认值，URL 里没有花括号', async () => {
    db.prepare('UPDATE opds_sources SET url = ? WHERE id = ?').run(`${upBase}/tpl`, sourceId);
    const r = await get(`/${sourceId}/search?q=ab`);
    expect(r.status).toBe(200);
    expect(searchSeen).toHaveLength(1);
    expect(searchSeen[0]).not.toMatch(/[{}]|%7B/i);
    expect(searchSeen[0]).toContain('q=ab');
    expect(searchSeen[0]).toContain('i=1');
    expect(searchSeen[0]).toContain('l=*');
    expect(searchSeen[0]).toContain('e=UTF-8');
  });

  it('取书源出错（同步抛错或异步 reject）时返回 500 而不是挂起', async () => {
    const spy = jest.spyOn(sourcesMod, 'getSourceForFetch').mockImplementation(() => Promise.reject(new Error('boom')));
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      for (const [m, u] of [['GET', `/${sourceId}/feed`], ['GET', `/${sourceId}/search?q=a`], ['GET', `/${sourceId}/image?url=x`], ['POST', `/${sourceId}/test`]]) {
        const r = await fetch(base + u, { method: m, headers: hdr('admin'), signal: AbortSignal.timeout(3000) });
        expect(r.status).toBe(500);
        expect((await r.json()).code).toBe('INTERNAL_ERROR');
      }
    } finally { spy.mockRestore(); errSpy.mockRestore(); }
  });
});
