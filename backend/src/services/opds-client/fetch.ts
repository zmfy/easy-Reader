import fs from 'fs';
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
        throw e;
      }
      return { contentType: res.headers.get('content-type') || '', finalUrl };
    });
  } catch (e) {
    fs.rmSync(destPath, { force: true });
    throw e;
  }
}
