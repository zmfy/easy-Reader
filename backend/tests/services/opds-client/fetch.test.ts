import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { AddressInfo } from 'net';
import { opdsFetch, opdsDownloadToFile, sameOrigin, OpdsFetchError, _setLimitsForTesting, _resetLimitsForTesting, isBlockedAddress, makeGuardedLookup, _setLookupForTesting, _setFetchForTesting, resolveIsLan } from '../../../src/services/opds-client/fetch';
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
  return { id: 's1', name: 's', url: `${srcBase}/opds`, username: 'user', password: 'pass', isLan: true, ...extra };
}

beforeAll(async () => {
  cdnServer = http.createServer((req, res) => {
    cdnSeen.push(req.headers);
    if (req.url === '/back') {
      res.writeHead(302, { location: `${srcBase}/opds` });
      res.end();
      return;
    }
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
    } else if (url === '/aba') {
      res.writeHead(302, { location: `${cdnBase}/back` });
      res.end();
    } else if (url === '/to-file') {
      res.writeHead(302, { location: 'file:///etc/passwd' });
      res.end();
    } else if (url === '/to-ftp') {
      res.writeHead(302, { location: 'ftp://example.com/x' });
      res.end();
    } else if (url === '/to-localhost') {
      res.writeHead(302, { location: `${cdnBase.replace('127.0.0.1', 'localhost')}/x` });
      res.end();
    } else if (url === '/cl') {
      res.writeHead(200, { 'content-length': '99999' });
      res.flushHeaders();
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
  _setLookupForTesting(null);
  _setFetchForTesting(null);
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

  it('content-length 超过上限 → too_large（不读 body）', async () => {
    _setLimitsForTesting({ feed: 1024 });
    await expectCode(opdsFetch(mkSource(), `${srcBase}/cl`, { kind: 'feed' }), 'too_large');
  });

  it('A→B→A 重定向：A 两次都带认证，B 不带', async () => {
    const r = await opdsFetch(mkSource(), `${srcBase}/aba`, { kind: 'feed' });
    expect(r.body.toString()).toBe('<feed/>');
    expect(srcSeen).toHaveLength(2);
    expect(srcSeen[0].authorization).toBeDefined();
    expect(srcSeen[1].authorization).toBeDefined();
    expect(cdnSeen[0].authorization).toBeUndefined();
  });

  it('重定向到 file:/ftp: → bad_url', async () => {
    await expectCode(opdsFetch(mkSource(), `${srcBase}/to-file`, { kind: 'feed' }), 'bad_url');
    await expectCode(opdsFetch(mkSource(), `${srcBase}/to-ftp`, { kind: 'feed' }), 'bad_url');
  });

  it('同主机 http→https 重定向不带认证', async () => {
    const calls: Array<{ url: string; auth?: string }> = [];
    _setFetchForTesting((async (u: any, init: any) => {
      calls.push({ url: String(u), auth: init?.headers?.Authorization });
      if (calls.length === 1) return new Response(null, { status: 302, headers: { location: 'https://127.0.0.1:1/opds' } });
      return new Response('ok', { status: 200 });
    }) as any);
    await opdsFetch(mkSource({ url: 'http://127.0.0.1:1/opds' }), 'http://127.0.0.1:1/opds', { kind: 'feed' });
    expect(calls[0].auth).toBeDefined();
    expect(calls[1].auth).toBeUndefined();
  });

  it('重定向到不同主机名且解析为回环地址 → bad_url', async () => {
    await expectCode(opdsFetch(mkSource(), `${srcBase}/to-localhost`, { kind: 'feed' }), 'bad_url');
  });

  it('DNS 重绑定：连接时解析到回环地址 → bad_url', async () => {
    _setLookupForTesting(async () => [{ address: '127.0.0.1' }]);
    const u = `http://rebind.test:${new URL(srcBase).port}/opds`;
    await expectCode(opdsFetch(mkSource(), u, { kind: 'feed' }), 'bad_url');
    expect(srcSeen).toHaveLength(0);
  });

  it('与书源同主机名的内网地址放行（局域网书源）', async () => {
    const r = await opdsFetch(mkSource(), `${srcBase}/opds`, { kind: 'feed' });
    expect(r.body.toString()).toBe('<feed/>');
  });

  it('非 http(s) → bad_url', async () => {
    await expectCode(opdsFetch(mkSource(), 'file:///etc/passwd', { kind: 'feed' }), 'bad_url');
    await expectCode(opdsFetch(mkSource(), 'not a url', { kind: 'feed' }), 'bad_url');
  });

  it('连不上 → network', async () => {
    await expectCode(opdsFetch(mkSource(), 'http://127.0.0.1:1/x', { kind: 'feed' }), 'network');
  });
});

describe('公网书源不享受内网豁免（防 DNS 重绑定）', () => {
  it('书源记为公网时，即使就是书源自己的地址，解析 / 字面量是内网也拦截', async () => {
    await expect(opdsFetch(mkSource({ isLan: false }), `${srcBase}/opds`, { kind: 'feed' })).rejects.toMatchObject({ code: 'bad_url' });
  });
  it('局域网书源的地址字面量是 169.254.169.254 时拦截', async () => {
    const src = mkSource({ url: 'http://169.254.169.254/opds' });
    await expect(opdsFetch(src, 'http://169.254.169.254/opds', { kind: 'feed' })).rejects.toMatchObject({ code: 'bad_url' });
  });
});

describe('resolveIsLan', () => {
  afterEach(() => _setLookupForTesting(null));
  it('IP 字面量按地址判断', async () => {
    expect(await resolveIsLan('http://192.168.1.10:8083/opds')).toBe(true);
    expect(await resolveIsLan('http://127.0.0.1:3000/opds')).toBe(true);
    expect(await resolveIsLan('http://8.8.8.8/opds')).toBe(false);
    expect(await resolveIsLan('http://169.254.169.254/opds')).toBe(false);
  });
  it('域名：全部解析为内网才算局域网书源；解析失败按公网', async () => {
    _setLookupForTesting(async (h) => h === 'nas.lan' ? [{ address: '192.168.1.10', family: 4 }]
      : h === 'mix.test' ? [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]
      : h === 'pub.test' ? [{ address: '93.184.216.34', family: 4 }]
      : Promise.reject(new Error('ENOTFOUND')));
    expect(await resolveIsLan('http://nas.lan:8083/opds')).toBe(true);
    expect(await resolveIsLan('https://pub.test/opds')).toBe(false);
    expect(await resolveIsLan('https://mix.test/opds')).toBe(false);
    expect(await resolveIsLan('https://nope.test/opds')).toBe(false);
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

  it('首个数据块就超限 → destPath 不残留', async () => {
    _setLimitsForTesting({ book: 1 });
    const dest = path.join(dir, 'd.part');
    await expectCode(opdsDownloadToFile(mkSource(), `${srcBase}/big`, dest), 'too_large');
    await new Promise((r) => setTimeout(r, 100));
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('错误状态 → 抛错且不留文件', async () => {
    const dest = path.join(dir, 'c.part');
    await expectCode(opdsDownloadToFile(mkSource(), `${srcBase}/401`, dest), 'auth');
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('写文件失败（如目录不存在、没有权限）→ 抛出原来的文件错误，不当成网络错误', async () => {
    const dest = path.join(dir, 'no-such-dir', 'e.part');
    const err = await opdsDownloadToFile(mkSource(), `${srcBase}/to-cdn`, dest).catch((e) => e);
    expect(err).not.toBeInstanceOf(OpdsFetchError);
    expect(err.code).toBe('ENOENT');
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

describe('makeGuardedLookup', () => {
  const run = (guard: ReturnType<typeof makeGuardedLookup>, host: string, all = true) =>
    new Promise<{ err: any; res: any }>((resolve) => guard(host, { all }, (err: any, res: any) => resolve({ err, res })));

  it('公网地址放行（all 与单地址两种回调形式）', async () => {
    const guard = makeGuardedLookup('lan.test', async () => [{ address: '93.184.216.34', family: 4 }]);
    const r1 = await run(guard, 'cdn.test');
    expect(r1.err).toBeNull();
    expect(r1.res).toEqual([{ address: '93.184.216.34', family: 4 }]);
    const r2 = await new Promise<any>((resolve) => guard('cdn.test', {}, (err: any, a: any, f: any) => resolve({ err, a, f })));
    expect(r2).toEqual({ err: null, a: '93.184.216.34', f: 4 });
  });

  it('任一地址为内网 → 报 bad_url', async () => {
    const guard = makeGuardedLookup('lan.test', async () => [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]);
    const r = await run(guard, 'cdn.test');
    expect(r.err).toBeInstanceOf(OpdsFetchError);
    expect(r.err.code).toBe('bad_url');
  });

  it('书源同主机名的内网地址放行', async () => {
    const guard = makeGuardedLookup('lan.test', async () => [{ address: '192.168.1.5', family: 4 }]);
    expect((await run(guard, 'lan.test')).err).toBeNull();
  });

  it('局域网书源自己的主机名也不能解析到元数据 / 链路本地地址', async () => {
    for (const address of ['169.254.169.254', 'fe80::1']) {
      const guard = makeGuardedLookup('lan.test', async () => [{ address, family: address.includes(':') ? 6 : 4 }]);
      const r = await run(guard, 'lan.test');
      expect(r.err).toBeInstanceOf(OpdsFetchError);
      expect(r.err.code).toBe('bad_url');
    }
  });

  it('没有豁免主机（公网书源）时，书源自己的主机名解析到内网也拦截', async () => {
    const guard = makeGuardedLookup(null, async () => [{ address: '10.0.0.5', family: 4 }]);
    expect((await run(guard, 'pub.test')).err.code).toBe('bad_url');
  });
});

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1', '127.8.8.8', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '0.0.0.0', '100.64.0.1', '100.127.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe',
    '::127.0.0.1', '::7f00:1', '::a00:1', '64:ff9b::7f00:1', '64:ff9b::10.0.0.1', '64:ff9b:1::a00:1', '64:ff9b:1::808:808', '64:ff9b:1:ffff::1',
    '2002:7f00:1::1', '2002:a00:1::', '2002:c0a8:101::1', 'fec0::1', 'feff::1', 'ff02::1', 'ff00::',
    '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255', '198.18.0.1', '198.19.255.255',
  ])('拦截 %s', (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each([
    '8.8.8.8', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1',
    '2606:4700::1111', '::ffff:8.8.8.8', '::ffff:808:808',
    '2001:4860:4860::8888', '64:ff9b::808:808', '2002:808:808::1', '198.17.0.1', '198.20.0.1', '223.255.255.255',
  ])('放行 %s', (ip) => expect(isBlockedAddress(ip)).toBe(false));
});
