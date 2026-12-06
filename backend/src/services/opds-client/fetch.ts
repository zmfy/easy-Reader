import fs from 'fs';
import dns from 'dns';
import net from 'net';
import { Agent, fetch as undiciFetch, type Response as UndiciResponse } from 'undici';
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

type LookupResult = { address: string; family?: number };
type LookupFn = (hostname: string) => Promise<LookupResult[]>;
const defaultLookup: LookupFn = (hostname) => dns.promises.lookup(hostname, { all: true });
let lookupFn: LookupFn = defaultLookup;
export function _setLookupForTesting(fn: LookupFn | null) {
  lookupFn = fn || defaultLookup;
}
let fetchFn: typeof undiciFetch = undiciFetch;
export function _setFetchForTesting(fn: typeof undiciFetch | null) {
  fetchFn = fn || undiciFetch;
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
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 198 && (b === 18 || b === 19))
    || a >= 224; // 组播 224/4 与保留 240/4
}

const v4Of = (hi: number, lo: number) => isBlockedV4(hi >> 8, hi & 0xff) && lo >= 0;

// 回环 / 私网 / 链路本地 / 未指定 / CGNAT / 组播 / 保留 / 基准测试，以及各种内嵌 IPv4 的 IPv6 形式。
// 无法解析的一律拦截
export function isBlockedAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const o = ip.split('.').map(Number);
    return isBlockedV4(o[0], o[1]);
  }
  const g = net.isIPv6(ip) ? parseV6(ip) : null;
  if (!g) return true;
  const first6Zero = g.slice(0, 6).every((x) => x === 0);
  if (first6Zero) return true; // ::/96：:: ::1 及 IPv4 兼容地址一律拦截
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return v4Of(g[6], g[7]); // IPv4 映射
  if (g[0] === 0x64 && g[1] === 0xff9b) {
    if (g[2] === 1) return true; // 64:ff9b:1::/48 本地专用前缀（RFC 8215），整段拦截
    if (g.slice(2, 6).every((x) => x === 0)) return v4Of(g[6], g[7]); // NAT64 64:ff9b::/96
  }
  if (g[0] === 0x2002) return v4Of(g[1], g[2]); // 6to4
  return (g[0] & 0xfe00) === 0xfc00 // fc00::/7
    || (g[0] & 0xffc0) === 0xfe80 // fe80::/10
    || (g[0] & 0xffc0) === 0xfec0 // fec0::/10 site-local
    || (g[0] & 0xff00) === 0xff00; // ff00::/8 组播
}

// 云元数据（169.254.169.254 等）与链路本地地址：局域网书源也不允许
export function isAlwaysBlockedAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const o = ip.split('.').map(Number);
    return o[0] === 169 && o[1] === 254;
  }
  const g = net.isIPv6(ip) ? parseV6(ip) : null;
  if (!g) return true;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return (g[6] >> 8) === 169 && (g[6] & 0xff) === 254;
  return (g[0] & 0xffc0) === 0xfe80;
}

/**
 * 书源是不是局域网书源：地址解析出的全部地址都是内网（且不是元数据 / 链路本地）才算。
 * 只在添加或修改书源地址时判断一次并保存；以后同一个域名改解析到内网，公网书源也不会被放行（防 DNS 重绑定）。
 * 解析失败按公网处理（更严）。
 */
export async function resolveIsLan(url: string): Promise<boolean> {
  let host: string;
  try { host = new URL(url).hostname.replace(/^\[|\]$/g, ''); } catch { return false; }
  let addrs: string[];
  if (net.isIP(host)) addrs = [host];
  else {
    try { addrs = (await lookupFn(host)).map((r) => r.address); } catch { return false; }
  }
  return addrs.length > 0 && addrs.every((a) => isBlockedAddress(a) && !isAlwaysBlockedAddress(a));
}

// 连接时的 DNS 解析守卫：在「实际建连用的地址」上拦截内网，杜绝解析与连接之间被重绑定。
// exemptHost：局域网书源自己的主机名，允许内网地址（元数据 / 链路本地仍拦截）；公网书源传 null，不豁免。
export function makeGuardedLookup(exemptHost: string | null, lookup: LookupFn = lookupFn) {
  return (hostname: string, options: any, cb: (...args: any[]) => void) => {
    lookup(hostname).then((addrs) => {
      const list = addrs.map((r) => ({ address: r.address, family: r.family || (net.isIPv6(r.address) ? 6 : 4) }));
      const blocked = hostname === exemptHost ? isAlwaysBlockedAddress : isBlockedAddress;
      if (list.length === 0 || list.some((r) => blocked(r.address))) {
        cb(new OpdsFetchError('bad_url', `host not allowed: ${hostname}`));
      } else if (options && options.all) {
        cb(null, list);
      } else {
        cb(null, list[0].address, list[0].family);
      }
    }, (e) => cb(e));
  };
}

// IP 字面量 URL 不会走 DNS，在此直接检查；域名由连接时的 makeGuardedLookup 检查。
// 局域网书源自己的主机放行内网（元数据 / 链路本地仍拦截）。
function checkLiteralHost(exemptHost: string | null, url: string): void {
  const host = new URL(url).hostname;
  const bare = host.replace(/^\[|\]$/g, '');
  if (!net.isIP(bare)) return;
  const blocked = host === exemptHost ? isAlwaysBlockedAddress : isBlockedAddress;
  if (blocked(bare)) throw new OpdsFetchError('bad_url', `host not allowed: ${host}`);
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
  res: UndiciResponse;
  finalUrl: string;
}

// 自己跟重定向：每一跳重新判断是否与书源同源，同源才带认证
async function open(source: OpdsSource, url: string, signal: AbortSignal, dispatcher: Agent, rootHost: string | null): Promise<Opened> {
  let current = parseHttpUrl(url).toString();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    checkLiteralHost(rootHost, current);
    const headers: Record<string, string> = {};
    if (source.username && sameOrigin(current, source.url)) {
      headers.Authorization = 'Basic ' + Buffer.from(`${source.username}:${source.password || ''}`).toString('base64');
    }
    const res = await fetchFn(current, { redirect: 'manual', headers, signal, dispatcher });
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
async function run<T>(
  kind: OpdsFetchKind,
  source: OpdsSource,
  fn: (signal: AbortSignal, openUrl: (url: string) => Promise<Opened>) => Promise<T>,
): Promise<T> {
  // 只有记为局域网书源的，自己的主机才豁免内网检查；未判断（undefined/null）按公网处理
  let rootHost: string | null = null;
  if (source.isLan) {
    try { rootHost = new URL(source.url).hostname; } catch { /* 无效书源地址：不豁免任何主机 */ }
  }
  // 每次调用一个 Agent：连接时用守卫 lookup 校验实际建连地址，结束后销毁
  const dispatcher = new Agent({ connect: { lookup: makeGuardedLookup(rootHost) as any } });
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs(kind));
  try {
    return await fn(ctrl.signal, (url) => open(source, url, ctrl.signal, dispatcher, rootHost));
  } catch (e) {
    if (timedOut) throw new OpdsFetchError('timeout', 'timeout');
    if (e instanceof OpdsFetchError) throw e;
    // 写文件出错（没有权限、目录不存在、磁盘满）不是书源的问题：原样抛出，由调用方报「保存失败」并记日志
    const fsErr = e as NodeJS.ErrnoException;
    if (typeof fsErr?.syscall === 'string' && typeof fsErr.path === 'string') throw e;
    // 守卫 lookup 的错误被 fetch 包在 cause 里
    for (let c: any = (e as any)?.cause, i = 0; c && i < 3; c = c.cause, i++) {
      if (c instanceof OpdsFetchError) throw c;
    }
    throw new OpdsFetchError('network', (e as Error).message || 'network error');
  } finally {
    clearTimeout(timer);
    ctrl.abort(); // fn 已结束，释放所有未读完的响应体/连接
    await dispatcher.destroy().catch(() => {});
  }
}

function checkContentLength(res: UndiciResponse, max: number) {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) throw new OpdsFetchError('too_large', `content-length ${len} > ${max}`);
}

export async function opdsFetch(
  source: OpdsSource,
  url: string,
  opts: { kind: OpdsFetchKind },
): Promise<{ body: Buffer; contentType: string; finalUrl: string }> {
  const max = sizeLimit(opts.kind);
  return run(opts.kind, source, async (_signal, openUrl) => {
    const { res, finalUrl } = await openUrl(url);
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
    return await run('download', source, async (_signal, openUrl) => {
      const { res, finalUrl } = await openUrl(url);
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
