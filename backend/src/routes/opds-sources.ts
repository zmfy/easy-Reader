import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { successResponse, errorResponse } from '../utils/response';
import { listSources, createSource, updateSource, deleteSource, getSource, type OpdsSource } from '../services/opds-client/sources';
import { opdsFetch, OpdsFetchError } from '../services/opds-client/fetch';
import { parseFeed, parseOpenSearch, OpdsParseError, type ParsedFeed } from '../services/opds-client/parse';
import { annotateLibraryMatches } from '../services/opds-client/library-match';

// 外部 OPDS 书源管理：仅管理员，且任何接口都不返回密码
const router = Router();
router.use(authMiddleware, adminMiddleware);

const httpUrl = z.string().max(2000).url().refine(u => /^https?:\/\//i.test(u), 'url 必须是 http(s) 地址');
const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  url: httpUrl,
  username: z.string().max(200).nullable().optional(),
  password: z.string().max(500).nullable().optional(),
});
const updateSchema = createSchema.partial();

function isNameConflict(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed: opds_sources\.name/.test(err.message);
}

router.get('/', (_req: Request, res: Response) => {
  successResponse(res, listSources(getDb()));
});

router.post('/', (req: Request, res: Response) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '书源名称或地址不合法'); return; }
  try {
    successResponse(res, createSource(getDb(), parsed.data), '书源已添加', 201);
  } catch (err) {
    if (isNameConflict(err)) { errorResponse(res, 409, 'BUSINESS_CONFLICT', '书源名称已存在'); return; }
    throw err;
  }
});

router.put('/:id', (req: Request, res: Response) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '书源名称或地址不合法'); return; }
  try {
    const view = updateSource(getDb(), String(req.params.id), parsed.data);
    if (!view) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
    successResponse(res, view, '书源已更新');
  } catch (err) {
    if (isNameConflict(err)) { errorResponse(res, 409, 'BUSINESS_CONFLICT', '书源名称已存在'); return; }
    throw err;
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  if (!deleteSource(getDb(), String(req.params.id))) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  successResponse(res, null, '书源已删除');
});

// ---- 浏览 / 搜索 / 封面 / 连接测试 ----

function fetchErrorReason(err: unknown): string | null {
  if (err instanceof OpdsParseError) return '不是 OPDS 目录';
  if (!(err instanceof OpdsFetchError)) return null;
  switch (err.code) {
    case 'auth': return '用户名或密码不对';
    case 'timeout': return '连接超时';
    case 'network': return '连不上';
    case 'not_found': return '书源里没有这个地址';
    case 'too_large': return '书源返回的内容太大';
    case 'bad_url': return '书源地址不合法';
    default: return `书源返回错误（HTTP ${err.status ?? '?'}）`;
  }
}

// 书源出错统一转 502；其他异常（Express 4 不接 async 抛错）转 500
function sendUpstreamError(res: Response, err: unknown): void {
  const reason = fetchErrorReason(err);
  if (!reason) { errorResponse(res, 500, 'INTERNAL_ERROR', '服务器内部错误'); return; }
  errorResponse(res, 502, 'UPSTREAM_ERROR', reason);
}

// 先 trim：带 BOM / 前导空白的 feed 也是合法的
async function loadFeed(source: OpdsSource, url: string): Promise<ParsedFeed> {
  const { body, finalUrl } = await opdsFetch(source, url, { kind: 'feed' });
  return parseFeed(body.toString('utf8').trim(), finalUrl);
}

const SEARCH_CACHE_MS = 10 * 60 * 1000;
const searchTemplateCache = new Map<string, { template: string; at: number }>();
const cacheKey = (s: OpdsSource) => `${s.id}|${s.url}`;
const hasPlaceholder = (u: string) => /\{searchTerms\}|%7BsearchTerms%7D/i.test(u);
const cachedTemplate = (s: OpdsSource): string | undefined => {
  const hit = searchTemplateCache.get(cacheKey(s));
  return hit && Date.now() - hit.at < SEARCH_CACHE_MS ? hit.template : undefined;
};

// searchDescription 可能是 OpenSearch 描述地址，也可能已经是 Atom 搜索模板
async function resolveSearchTemplate(source: OpdsSource, description: string): Promise<string | undefined> {
  if (hasPlaceholder(description)) return description.replace(/%7BsearchTerms%7D/gi, '{searchTerms}');
  const { body, finalUrl } = await opdsFetch(source, description, { kind: 'feed' });
  return parseOpenSearch(body.toString('utf8').trim(), finalUrl);
}

function fillTemplate(template: string, q: string): string {
  return template
    .replace(/\{searchTerms\}/g, encodeURIComponent(q))
    .replace(/\{(?:\w+:)?(?:startPage|startIndex)\??\}/g, '1')
    .replace(/\{(?:\w+:)?language\??\}/g, '*')
    .replace(/\{(?:\w+:)?(?:inputEncoding|outputEncoding)\??\}/g, 'UTF-8')
    .replace(/\{[^{}]*\}/g, '');
}

function feedPayload(db: ReturnType<typeof getDb>, feed: ParsedFeed, searchable: boolean) {
  const books = annotateLibraryMatches(db, feed.entries.filter(e => e.kind === 'book') as never[]);
  let i = 0;
  const entries = feed.entries.map(e => (e.kind === 'book' ? books[i++] : e));
  return { title: feed.title, entries, next: feed.next, prev: feed.prev, searchable };
}

// Express 4 不接 async 抛错：任何未捕获异常（含 getSource / DB）统一转 500，避免请求挂起
const safe = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) => {
  fn(req, res).catch(err => {
    if (!res.headersSent) errorResponse(res, 500, 'INTERNAL_ERROR', '服务器内部错误');
    console.error('[opds-sources]', err instanceof Error ? err.message : err);
  });
};

router.get('/:id/feed', safe(async (req: Request, res: Response) => {
  const db = getDb();
  const source = getSource(db, String(req.params.id));
  if (!source) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  const url = typeof req.query.url === 'string' && req.query.url ? req.query.url : source.url;
  try {
    const feed = await loadFeed(source, url);
    successResponse(res, feedPayload(db, feed, !!feed.searchDescription || !!cachedTemplate(source)));
  } catch (err) { sendUpstreamError(res, err); }
}));

router.get('/:id/search', safe(async (req: Request, res: Response) => {
  const db = getDb();
  const source = getSource(db, String(req.params.id));
  if (!source) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) { errorResponse(res, 422, 'VALIDATION_ERROR', '请输入搜索关键字'); return; }
  try {
    let template = cachedTemplate(source);
    if (!template) {
      const root = await loadFeed(source, source.url);
      template = root.searchDescription ? await resolveSearchTemplate(source, root.searchDescription) : undefined;
      if (template) searchTemplateCache.set(cacheKey(source), { template, at: Date.now() });
    }
    if (!template) { errorResponse(res, 422, 'VALIDATION_ERROR', '这个书源不支持搜索'); return; }
    const feed = await loadFeed(source, fillTemplate(template, q));
    successResponse(res, feedPayload(db, feed, true));
  } catch (err) { sendUpstreamError(res, err); }
}));

router.get('/:id/image', safe(async (req: Request, res: Response) => {
  const source = getSource(getDb(), String(req.params.id));
  if (!source) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  const url = typeof req.query.url === 'string' ? req.query.url : '';
  if (!url) { errorResponse(res, 422, 'VALIDATION_ERROR', '缺少图片地址'); return; }
  try {
    const { body, contentType } = await opdsFetch(source, url, { kind: 'image' });
    if (!/^image\//i.test(contentType)) { errorResponse(res, 415, 'UNSUPPORTED_MEDIA_TYPE', '这不是图片'); return; }
    res.set({
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.send(body);
  } catch (err) { sendUpstreamError(res, err); }
}));

router.post('/:id/test', safe(async (req: Request, res: Response) => {
  const source = getSource(getDb(), String(req.params.id));
  if (!source) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  try {
    const feed = await loadFeed(source, source.url);
    successResponse(res, { ok: true, title: feed.title });
  } catch (err) {
    const reason = fetchErrorReason(err);
    if (!reason) { errorResponse(res, 500, 'INTERNAL_ERROR', '服务器内部错误'); return; }
    successResponse(res, { ok: false, reason });
  }
}));

export default router;
