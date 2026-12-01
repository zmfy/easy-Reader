import fs from 'fs';
import dns from 'dns';
import net from 'net';
import type { OpdsSource } from './sources';

export type OpdsFetchErrorCode = 'auth' | 'not_found' | 'timeout' | 'too_large' | 'network' | 'bad_url' | 'http';

export class OpdsFetchError extends Error {
  code: OpdsFetchErrorCode;
  status?: number;
  constructor(code: OpdsFetchErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'OpdsFetchError';
    this.code = code;
    this.status = status;
  }
}

export type OpdsFetchKind = 'feed' | 'image' | 'download';

const MAX_REDIRECTS = 5;

const DEFAULT_LIMITS = {
  feed: 10 * 1024 * 1024,
  image: 5 * 1024 * 1024,
  book: 500 * 1024 * 1024,
  feedTimeoutMs: 15000,
  imageTimeoutMs: 15000,
  downloadTimeoutMs: 600000,
};
let limits = { ...DEFAULT_LIMITS };

export function _setLimitsForTesting(patch: Partial<typeof DEFAULT_LIMITS>) {
  limits = { ...limits, ...patch };
}
export function _resetLimitsForTesting() {
  limits = { ...DEFAULT_LIMITS };
}

function sizeLimit(kind: OpdsFetchKind) {
  return kind === 'feed' ? limits.feed : kind === 'image' ? limits.image : limits.book;
}
function timeoutMs(kind: OpdsFetchKind) {
  return kind === 'feed' ? limits.feedTimeoutMs : kind === 'image' ? limits.imageTimeoutMs : limits.downloadTimeoutMs;
}

function originOf(u: string): string | null {
  try {
    const p = new URL(u);
    return `${p.protocol}//${p.host}`;
  } catch {
    return null;
  }
}

// 协议 + 主机 + 端口相同才算同源（URL.host 已把默认端口规整掉）
export function sameOrigin(a: string, b: string): boolean {
  const oa = originOf(a);
  const ob = originOf(b);
  return oa !== null && oa === ob;
}

type LookupFn = (hostname: string) => Promise<Array<{ address: string }>>;
const defaultLookup: LookupFn = (hostname) => dns.promises.lookup(hostname, { all: true });
let lookupFn: LookupFn = defaultLookup;
export function _setLookupForTesting(fn: LookupFn) {
  lookupFn = fn;
}
export function _resetLookupForTesting() {
  lookupFn = defaultLookup;
}

// 把 IPv6 文本展开成 8 个 16 位组；失败返回 null
function parseV6(ip: string): number[] | null {
  let s = ip.split('%')[0];
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const o = m[2].split('.').map(Number);
    s = m[1] + ((o[0] << 8) | o[1]).toString(16) + ':' + ((o[2] << 8) | o[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array(fill).fill('0'), ...tail].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}

function isBlockedV4(a: number, b: number): boolean {
  return a === 0 || a === 10 || a === 127
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127);
}

// 回环 / 私网 / 链路本地 / 未指定 / CGNAT（含 IPv4 映射的 IPv6）。无法解析的一律拦截
export function isBlockedAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const o = ip.split('.').map(Number);
    return isBlockedV4(o[0], o[1]);
  }
  const g = net.isIPv6(ip) ? parseV6(ip) : null;
  if (!g) return true;
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) {
    // ::ffff:a.b.c.d 或 ::（全 0）/ ::1
    if (g[5] === 0xffff) return isBlockedV4(g[6] >> 8, g[6] & 0xff);
    return g[6] === 0 && (g[7] === 0 || g[7] === 1);
  }
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80;
}

// 与书源同主机名的请求放行（局域网书源）；其余主机（含每一跳重定向）解析后若有内网地址则拒绝。
// 已知残留：未做 IP 固定，DNS 重绑定仍可绕过。
async function checkHostAllowed(source: OpdsSource, url: string): Promise<void> {
  const host = new URL(url).hostname;
  let rootHost: string | null = null;
  try { rootHost = new URL(source.url).hostname; } catch { /* ignore */ }
  if (host === rootHost) return;
  const bare = host.replace(/^\[|\]$/g, '');
  let addrs: string[];
  if (net.isIP(bare)) {
    addrs = [bare];
  } else {
    try {
      addrs = (await lookupFn(bare)).map((r) => r.address);
    } catch (e) {
      throw new OpdsFetchError('network', (e as Error).message || 'dns failed');
    }
  }
  if (addrs.length === 0 || addrs.some(isBlockedAddress)) {
    throw new OpdsFetchError('bad_url', `host not allowed: ${host}`);
  }
}

function parseHttpUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new OpdsFetchError('bad_url', `invalid url: ${url}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new OpdsFetchError('bad_url', `unsupported protocol: ${u.protocol}`);
  }
  return u;
}

interface Opened {
  res: Response;
  finalUrl: string;
}

// 自己跟重定向：每一跳重新判断是否与书源同源，同源才带认证
async function open(source: OpdsSource, url: string, signal: AbortSignal): Promise<Opened> {
  let current = parseHttpUrl(url).toString();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await checkHostAllowed(source, current);
    const headers: Record<string, string> = {};
    if (source.username && sameOrigin(current, source.url)) {
      headers.Authorization = 'Basic ' + Buffer.from(`${source.username}:${source.password || ''}`).toString('base64');
    }
    const res = await fetch(current, { redirect: 'manual', headers, signal });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!loc) throw new OpdsFetchError('network', 'redirect without location');
      current = parseHttpUrl(new URL(loc, current).toString()).toString();
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel().catch(() => {});
      throw new OpdsFetchError('auth', `auth failed (${res.status})`, res.status);
    }
    if (res.status === 404) {
      await res.body?.cancel().catch(() => {});
      throw new OpdsFetchError('not_found', 'not found', 404);
    }
    if (res.status < 200 || res.status >= 300) {
      await res.body?.cancel().catch(() => {});
      throw new OpdsFetchError('http', `http ${res.status}`, res.status);
    }
    return { res, finalUrl: current };
  }
  throw new OpdsFetchError('network', 'too many redirects');
}

// 统一计时 + 异常归类：超时 → timeout，其他非 OpdsFetchError → network
async function run<T>(kind: OpdsFetchKind, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs(kind));
  try {
    return await fn(ctrl.signal);
  } catch (e) {
    if (timedOut) throw new OpdsFetchError('timeout', 'timeout');
    if (e instanceof OpdsFetchError) throw e;
    throw new OpdsFetchError('network', (e as Error).message || 'network error');
  } finally {
    clearTimeout(timer);
    ctrl.abort(); // fn 已结束，释放所有未读完的响应体/连接

  }
}

function checkContentLength(res: Response, max: number) {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) throw new OpdsFetchError('too_large', `content-length ${len} > ${max}`);
}

export async function opdsFetch(
  source: OpdsSource,
  url: string,
  opts: { kind: OpdsFetchKind },
): Promise<{ body: Buffer; contentType: string; finalUrl: string }> {
  const max = sizeLimit(opts.kind);
  return run(opts.kind, async (signal) => {
    const { res, finalUrl } = await open(source, url, signal);
    checkContentLength(res, max);
    const chunks: Buffer[] = [];
    let total = 0;
    if (res.body) {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        total += chunk.length;
        if (total > max) {
          await res.body.cancel().catch(() => {});
          throw new OpdsFetchError('too_large', `body > ${max}`);
        }
        chunks.push(Buffer.from(chunk));
      }
    }
    return { body: Buffer.concat(chunks), contentType: res.headers.get('content-type') || '', finalUrl };
  });
}

// 流式落盘；任何失败（含超上限）都删除 destPath
export async function opdsDownloadToFile(
  source: OpdsSource,
  url: string,
  destPath: string,
): Promise<{ contentType: string; finalUrl: string }> {
  const max = limits.book;
  try {
    return await run('download', async (signal) => {
      const { res, finalUrl } = await open(source, url, signal);
      checkContentLength(res, max);
      const out = fs.createWriteStream(destPath);
      const done = new Promise<void>((resolve, reject) => {
        out.on('finish', resolve);
        out.on('error', reject);
      });
      done.catch(() => {});
      let total = 0;
      try {
        if (res.body) {
          for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
            total += chunk.length;
            if (total > max) {
              await res.body.cancel().catch(() => {});
              throw new OpdsFetchError('too_large', `body > ${max}`);
            }
            if (!out.write(chunk)) {
              await new Promise<void>((resolve, reject) => {
                out.once('drain', resolve);
                out.once('error', reject);
              });
            }
          }
        }
        out.end();
        await done;
      } catch (e) {
        out.destroy();
        // 等写流真正关闭，避免外层删文件后又被异步 open 重建
        await new Promise<void>((resolve) => (out.closed ? resolve() : out.once('close', () => resolve())));
        throw e;
      }
      return { contentType: res.headers.get('content-type') || '', finalUrl };
    });
  } catch (e) {
    fs.rmSync(destPath, { force: true });
    throw e;
  }
}
