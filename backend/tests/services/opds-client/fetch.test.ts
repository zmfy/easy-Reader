import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { AddressInfo } from 'net';
import { opdsFetch, opdsDownloadToFile, sameOrigin, OpdsFetchError, _setLimitsForTesting, _resetLimitsForTesting } from '../../../src/services/opds-client/fetch';
import type { OpdsSource } from '../../../src/services/opds-client/sources';

let srcServer: http.Server;
let cdnServer: http.Server;
let srcBase = '';
let cdnBase = '';
const srcSeen: http.IncomingHttpHeaders[] = [];
const cdnSeen: http.IncomingHttpHeaders[] = [];

const listen = (s: http.Server) => new Promise<string>((resolve) => {
  s.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
});

function mkSource(extra: Partial<OpdsSource> = {}): OpdsSource {
  return { id: 's1', name: 's', url: `${srcBase}/opds`, username: 'user', password: 'pass', ...extra };
}

beforeAll(async () => {
  cdnServer = http.createServer((req, res) => {
    cdnSeen.push(req.headers);
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('from-cdn');
  });
  cdnBase = await listen(cdnServer);
  srcServer = http.createServer((req, res) => {
    srcSeen.push(req.headers);
    const url = req.url || '';
    if (url === '/opds') {
      res.writeHead(200, { 'content-type': 'application/atom+xml' });
      res.end('<feed/>');
    } else if (url === '/to-cdn') {
      res.writeHead(302, { location: `${cdnBase}/file` });
      res.end();
    } else if (url === '/loop') {
      res.writeHead(302, { location: '/loop' });
      res.end();
    } else if (url === '/401') {
      res.writeHead(401);
      res.end();
    } else if (url === '/404') {
      res.writeHead(404);
      res.end();
    } else if (url === '/500') {
      res.writeHead(500);
      res.end();
    } else if (url === '/big') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.write(Buffer.alloc(4096, 1));
      res.end(Buffer.alloc(4096, 1));
    } else if (url === '/hang') {
      // never respond
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  srcBase = await listen(srcServer);
});

afterAll(async () => {
  srcServer.closeAllConnections();
  await new Promise((r) => srcServer.close(r));
  await new Promise((r) => cdnServer.close(r));
});

beforeEach(() => {
  srcSeen.length = 0;
  cdnSeen.length = 0;
  _resetLimitsForTesting();
});

const expectCode = async (p: Promise<unknown>, code: string, status?: number) => {
  const err: any = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(OpdsFetchError);
  expect(err.code).toBe(code);
  if (status !== undefined) expect(err.status).toBe(status);
};

describe('opdsFetch', () => {
  it('同源带 Basic 认证', async () => {
    const r = await opdsFetch(mkSource(), `${srcBase}/opds`, { kind: 'feed' });
    expect(r.body.toString()).toBe('<feed/>');
    expect(r.contentType).toContain('atom');
    expect(srcSeen[0].authorization).toBe('Basic ' + Buffer.from('user:pass').toString('base64'));
  });

  it('无用户名时不带认证', async () => {
    await opdsFetch(mkSource({ username: null, password: null }), `${srcBase}/opds`, { kind: 'feed' });
    expect(srcSeen[0].authorization).toBeUndefined();
  });

  it('302 到另一端口不带认证且成功', async () => {
    const r = await opdsFetch(mkSource(), `${srcBase}/to-cdn`, { kind: 'feed' });
    expect(r.body.toString()).toBe('from-cdn');
    expect(r.finalUrl).toBe(`${cdnBase}/file`);
    expect(srcSeen[0].authorization).toBeDefined();
    expect(cdnSeen[0].authorization).toBeUndefined();
  });

  it('401 → code auth', async () => {
    await expectCode(opdsFetch(mkSource(), `${srcBase}/401`, { kind: 'feed' }), 'auth');
  });

  it('404 → not_found，500 → http 带 status', async () => {
    await expectCode(opdsFetch(mkSource(), `${srcBase}/404`, { kind: 'feed' }), 'not_found');
    await expectCode(opdsFetch(mkSource(), `${srcBase}/500`, { kind: 'feed' }), 'http', 500);
  });

  it('超过上限 → too_large', async () => {
    _setLimitsForTesting({ feed: 1024 });
    await expectCode(opdsFetch(mkSource(), `${srcBase}/big`, { kind: 'feed' }), 'too_large');
  });

  it('超时 → timeout', async () => {
    _setLimitsForTesting({ feedTimeoutMs: 50 });
    await expectCode(opdsFetch(mkSource(), `${srcBase}/hang`, { kind: 'feed' }), 'timeout');
  });

  it('重定向超过 5 次 → network', async () => {
    await expectCode(opdsFetch(mkSource(), `${srcBase}/loop`, { kind: 'feed' }), 'network');
  });

  it('非 http(s) → bad_url', async () => {
    await expectCode(opdsFetch(mkSource(), 'file:///etc/passwd', { kind: 'feed' }), 'bad_url');
    await expectCode(opdsFetch(mkSource(), 'not a url', { kind: 'feed' }), 'bad_url');
  });

  it('连不上 → network', async () => {
    await expectCode(opdsFetch(mkSource(), 'http://127.0.0.1:1/x', { kind: 'feed' }), 'network');
  });
});

describe('opdsDownloadToFile', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opds-dl-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('流式写入文件（含跨主机重定向）', async () => {
    const dest = path.join(dir, 'a.part');
    const r = await opdsDownloadToFile(mkSource(), `${srcBase}/to-cdn`, dest);
    expect(fs.readFileSync(dest, 'utf8')).toBe('from-cdn');
    expect(r.finalUrl).toBe(`${cdnBase}/file`);
    expect(cdnSeen[0].authorization).toBeUndefined();
  });

  it('超过上限 → too_large 且 destPath 不存在', async () => {
    _setLimitsForTesting({ book: 1024 });
    const dest = path.join(dir, 'b.part');
    await expectCode(opdsDownloadToFile(mkSource(), `${srcBase}/big`, dest), 'too_large');
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('错误状态 → 抛错且不留文件', async () => {
    const dest = path.join(dir, 'c.part');
    await expectCode(opdsDownloadToFile(mkSource(), `${srcBase}/401`, dest), 'auth');
    expect(fs.existsSync(dest)).toBe(false);
  });
});

describe('sameOrigin', () => {
  it('协议+主机+端口都相同才同源', () => {
    expect(sameOrigin('http://a.com/x', 'http://a.com/y')).toBe(true);
    expect(sameOrigin('http://a.com:80/x', 'http://a.com/y')).toBe(true);
    expect(sameOrigin('http://a.com/x', 'https://a.com/x')).toBe(false);
    expect(sameOrigin('http://a.com:81/x', 'http://a.com/x')).toBe(false);
    expect(sameOrigin('http://a.com/x', 'http://b.com/x')).toBe(false);
    expect(sameOrigin('bad', 'http://b.com/x')).toBe(false);
  });
});
