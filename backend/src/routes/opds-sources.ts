import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { successResponse, errorResponse } from '../utils/response';
import { listSources, createSource, updateSource, deleteSource, getSource, getSourceForFetch, PasswordRequiredError, type OpdsSource } from '../services/opds-client/sources';
import { opdsFetch, sameOrigin, resolveIsLan } from '../services/opds-client/fetch';
import { opdsErrorReason } from '../services/opds-client/errors';
import { parseFeed, parseOpenSearch, type ParsedFeed } from '../services/opds-client/parse';
import { annotateLibraryMatches } from '../services/opds-client/library-match';
import { startImport, getImportJob, ImportBusyError, ScanRunningError } from '../services/opds-client/import';

// 外部 OPDS 书源管理：仅管理员，且任何接口都不返回密码
const router = Router();
router.use(authMiddleware, adminMiddleware);

// 账号密码只能填在单独的栏里：写进地址会被原样存下并在列表接口里返回
const CREDS_IN_URL = '请把用户名和密码填在下面的栏里，不要写在地址里';
const httpUrl = z.string().max(2000).url()
  .refine(u => /^https?:\/\//i.test(u), 'url 必须是 http(s) 地址')
  .refine(u => { try { const p = new URL(u); return !p.username && !p.password; } catch { return true; } }, CREDS_IN_URL);
const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  url: httpUrl,
  username: z.string().max(200).nullable().optional(),
  password: z.string().max(500).nullable().optional(),
});
const updateSchema = createSchema.partial();

// 地址里带账号密码单独提示，其余用笼统的说法
function urlErrorMessage(error: z.ZodError, fallback: string): string {
  return error.issues.some(i => i.message === CREDS_IN_URL) ? CREDS_IN_URL : fallback;
}

// 不用 instanceof Error：jest 下 better-sqlite3 的 SqliteError 可能继承自别的测试文件的 Error，instanceof 会失败
export function isNameConflict(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const { code, message } = err as { code?: unknown; message?: unknown };
  return (code === undefined || code === 'SQLITE_CONSTRAINT_UNIQUE')
    && typeof message === 'string' && /UNIQUE constraint failed: opds_sources\.name/.test(message);
}

router.get('/', (_req: Request, res: Response) => {
  successResponse(res, listSources(getDb()));
});

router.post('/', (req: Request, res: Response) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', urlErrorMessage(parsed.error, '书源名称或地址不合法')); return; }
  try {
    successResponse(res, createSource(getDb(), parsed.data), '书源已添加', 201);
  } catch (err) {
    if (isNameConflict(err)) { errorResponse(res, 409, 'BUSINESS_CONFLICT', '书源名称已存在'); return; }
    throw err;
  }
});

router.put('/:id', (req: Request, res: Response) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', urlErrorMessage(parsed.error, '书源名称或地址不合法')); return; }
  try {
    const view = updateSource(getDb(), String(req.params.id), parsed.data);
    if (!view) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
    successResponse(res, view, '书源已更新');
  } catch (err) {
    if (err instanceof PasswordRequiredError) { errorResponse(res, 422, 'VALIDATION_ERROR', err.message); return; }
    if (isNameConflict(err)) { errorResponse(res, 409, 'BUSINESS_CONFLICT', '书源名称已存在'); return; }
    throw err;
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  if (!deleteSource(getDb(), String(req.params.id))) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  successResponse(res, null, '书源已删除');
});

// ---- 浏览 / 搜索 / 封面 / 连接测试 ----

// 书源出错统一转 502；其他异常（Express 4 不接 async 抛错）转 500
function sendUpstreamError(res: Response, err: unknown): void {
  const reason = opdsErrorReason(err);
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
  const source = await getSourceForFetch(db, String(req.params.id));
  if (!source) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  const url = typeof req.query.url === 'string' && req.query.url ? req.query.url : source.url;
  try {
    const feed = await loadFeed(source, url);
    successResponse(res, feedPayload(db, feed, !!feed.searchDescription || !!cachedTemplate(source)));
  } catch (err) { sendUpstreamError(res, err); }
}));

router.get('/:id/search', safe(async (req: Request, res: Response) => {
  const db = getDb();
  const source = await getSourceForFetch(db, String(req.params.id));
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
  const source = await getSourceForFetch(getDb(), String(req.params.id));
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

// 连接测试：取首页；书源出错以 { ok:false, reason } 返回
async function sendTestResult(res: Response, source: OpdsSource): Promise<void> {
  try {
    const feed = await loadFeed(source, source.url);
    successResponse(res, { ok: true, title: feed.title });
  } catch (err) {
    const reason = opdsErrorReason(err);
    if (!reason) { errorResponse(res, 500, 'INTERNAL_ERROR', '服务器内部错误'); return; }
    successResponse(res, { ok: false, reason });
  }
}

// 不保存，直接测试编辑弹窗里填的配置。带 id 且 password 为空串 / 缺省 = 用该书源已保存的密码（同 PUT 的「不改」），
// 但地址换到别的主机时不用旧密码（不把密码发给新主机）；null = 不用密码
const inlineTestSchema = z.object({
  id: z.string().max(100).optional(),
  url: httpUrl,
  username: z.string().max(200).nullable().optional(),
  password: z.string().max(500).nullable().optional(),
});

router.post('/test', safe(async (req: Request, res: Response) => {
  const parsed = inlineTestSchema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', urlErrorMessage(parsed.error, '书源地址不合法')); return; }
  const { id, url, username, password } = parsed.data;
  let stored: OpdsSource | undefined;
  if (id) {
    stored = getSource(getDb(), id);
    if (!stored) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  }
  const storedPassword = stored && sameOrigin(url, stored.url) ? stored.password : null;
  const usePassword = password === null ? null : (password || storedPassword || null);
  // 临时测试：按此刻的解析结果判断是不是局域网书源（不保存）
  const isLan = await resolveIsLan(url);
  await sendTestResult(res, { id: id ?? '', name: stored?.name ?? '', url, username: username || null, password: usePassword, isLan });
}));

router.post('/:id/test', safe(async (req: Request, res: Response) => {
  const source = await getSourceForFetch(getDb(), String(req.params.id));
  if (!source) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  await sendTestResult(res, source);
}));

// ---- 导入到书库（后台任务） ----

// 书源给的简介可能很长：超长截断，不因此拒绝整批
const SUMMARY_MAX = 20000;
const URL_MAX = 8192;
const importItemSchema = z.object({
  title: z.string().max(500),
  authors: z.array(z.string().max(200)).max(50),
  summary: z.string().transform(s => s.slice(0, SUMMARY_MAX)).optional(),
  categories: z.array(z.string().max(200)).max(50),
  cover: z.string().max(URL_MAX).optional(),
  download: z.object({ href: z.string().min(1).max(URL_MAX), format: z.enum(['epub', 'txt', 'pdf', 'umd']) }),
});
const importSchema = z.object({ items: z.array(importItemSchema).min(1).max(200) });

const IMPORT_FIELD_NAMES: Record<string, string> = {
  title: '书名', authors: '作者', summary: '简介', categories: '分类', cover: '封面地址', download: '下载地址',
};

// 说清楚是哪本书的哪一项不合法
function importErrorMessage(error: z.ZodError, body: unknown): string {
  const issue = error.issues[0];
  const [top, index, field] = issue?.path ?? [];
  if (top !== 'items' || typeof index !== 'number') return '一次只能导入 1–200 本';
  const items = (body as { items?: Array<{ title?: unknown }> }).items;
  const title = typeof items?.[index]?.title === 'string' ? `《${items[index].title}》` : '';
  const name = typeof field === 'string' ? IMPORT_FIELD_NAMES[field] : undefined;
  return `第 ${index + 1} 本${title}的${name ?? '信息'}不合法`;
}

router.post('/:id/import', safe(async (req: Request, res: Response) => {
  const parsed = importSchema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', importErrorMessage(parsed.error, req.body)); return; }
  const db = getDb();
  const source = await getSourceForFetch(db, String(req.params.id));
  if (!source) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  try {
    successResponse(res, startImport(db, source, parsed.data.items, req.user!.userId), '已开始导入');
  } catch (err) {
    if (err instanceof ImportBusyError) {
      res.status(409).json({ success: false, code: 'BUSINESS_CONFLICT', message: '已有导入任务在运行', data: { jobId: err.jobId } });
      return;
    }
    if (err instanceof ScanRunningError) { errorResponse(res, 409, 'BUSINESS_CONFLICT', err.message); return; }
    throw err;
  }
}));

router.get('/import-jobs/:jobId', (req: Request, res: Response) => {
  const job = getImportJob(String(req.params.jobId));
  if (!job) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '导入任务不存在'); return; }
  successResponse(res, job);
});

export default router;
