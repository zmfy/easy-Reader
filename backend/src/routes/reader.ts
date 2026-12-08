import { Router, Request, Response } from 'express';
import { randomUUID as uuidv4 } from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { getDb } from '../db';
import { authMiddleware } from '../middleware/auth';
import { successResponse, errorResponse } from '../utils/response';
import { Book, ReadingProgress, Bookmark } from '../types';
import { listHighlights, createHighlight, updateHighlightNote, deleteHighlight } from '../services/highlights';
import { keepChain, deleteMindSubtree, addCustomNode, updateMindNode } from '../services/mind-nodes';
import { expandHighlight, AiBadOutputError, listMindNodesWithLater } from '../services/mind-expand';
import { checkBookHealth, REASON_PDF_PASSWORD } from '../services/book-health';
import { getReaderPlugin } from '../plugins/plugin-manager';
import { isAiConfigured } from '../ai/ai-manager';
import { generateRecap, answerQuestion } from '../services/ai-reading-run';
import { getTtsConfig, getSpeech, TTS_MAX_TEXT } from '../services/tts';
import { resolveBookRealPath } from '../services/book-file';
import { requestOrganize, getActiveOrganizeJob, getLastRejection, OrganizeRequestError, OrganizeRequestErrorCode } from '../services/txt-organize/job';
import { htmlToBlocks } from '../utils/content-blocks';
import { getLastReadBookId } from '../services/pwa';
import { getSafeChapterContent, bookVersion, replacedBy } from '../services/reader-content';

const router = Router();

// GET /api/reader/last-read — 最近读的书（PWA 从桌面图标打开时进入）；没有 → null
// 须注册在 /:bookId 路由之前
router.get('/last-read', authMiddleware, (req: Request, res: Response) => {
  const bookId = getLastReadBookId(getDb(), req.user!.userId);
  successResponse(res, bookId ? { bookId } : null);
});

// 读取书籍文件前，校验其真实路径（解析符号链接后）位于书库目录内（整理版：位于整理版目录内），
// 防止登记在库的路径指向书库外的文件（如数据库、密钥）而被读出。
// 待审核的整理版只有管理员能打开（审核时预览），其他人（含不需要登录的图片接口）当作不存在
function findReadableBook(bookId: string, req: Request, res: Response): Book | null {
  const book = getDb().prepare('SELECT * FROM books WHERE id = ?').get(bookId) as Book | undefined;
  if (!book || (book.status === 'pending_review' && req.user?.role !== 'admin')) {
    errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书籍不存在'); return null;
  }
  // 书籍记录在、文件暂时不在（如 NAS 未挂载）：用 FILE_UNAVAILABLE 与「书不存在」区分，客户端据此保留离线缓存
  const realPath = resolveBookRealPath(book);
  if (!realPath) {
    errorResponse(res, 404, 'FILE_UNAVAILABLE', '文件不存在');
    return null;
  }
  // 后续所有打开都用校验过的真实路径，避免校验后再跟随（被替换的）符号链接
  return { ...book, file_path: realPath };
}
// 损坏的书：提示原因与处理办法（HTTP 409）
function damagedMessage(reason: string | null | undefined): string {
  if (reason === REASON_PDF_PASSWORD) return '这本 PDF 需要打开密码，无法阅读。请用其他软件去掉打开密码后重新扫描';
  return `文件不完整或已损坏：${reason || '无法解析'}。请重新获取文件后重新扫描`;
}

// 被 AI 整理版取代的书（旧书已标 duplicate）：409 BOOK_REPLACED，带取代者 id，供客户端切换
function sendIfReplaced(book: Book, res: Response): boolean {
  const id = replacedBy(book);
  if (!id) return false;
  errorResponse(res, 409, 'BOOK_REPLACED', '这本书已被整理版取代', { replacedBy: id });
  return true;
}

// 状态正常的书打开失败时，用扫描时的健康检查判断原因；不是文件本身的问题（或分类不出）返回 null
async function classifyFailure(book: Book): Promise<string | null> {
  const h = await checkBookHealth(book.file_path, book.file_format);
  return h.status === 'damaged' && !h.timedOut ? h.reason : null;
}

// Resolve a relative path (src) against a base file path (chapterHref)
// GET /api/reader/:bookId/chapters
router.get('/:bookId/chapters', authMiddleware, async (req: Request, res: Response) => {
  const db = getDb();
  const book = findReadableBook(req.params.bookId, req, res);
  if (!book) return;
  if (sendIfReplaced(book, res)) return;
  if (book.status === 'damaged') { errorResponse(res, 409, 'BUSINESS_CONFLICT', damagedMessage(book.damage_reason)); return; }

  // PDF 默认在阅读器内逐页显示；仅当管理员明确关闭（'false'）时用浏览器原生打开，
  // 原生模式由浏览器直接渲染原文件，无需后端解析全书
  const isPdf = book.file_format.toLowerCase() === 'pdf';
  if (isPdf) {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'pdf_use_plugin'").get() as { value: string } | undefined;
    if (row?.value === 'false') {
      successResponse(res, { chapters: [], format: book.file_format, pdfUsePlugin: false, version: bookVersion(book.file_path) });
      return;
    }
  }

  try {
    const plugin = await getReaderPlugin(book);
    const rawChapters = await plugin.getChapters();
    // Apply AI-normalized title overrides if any
    const { getOverridesMap } = await import('../services/chapter-normalize');
    const overrides = getOverridesMap(req.params.bookId);
    const chapters = overrides.size > 0
      ? rawChapters.map(c => ({ ...c, title: overrides.get(c.index) ?? c.title }))
      : rawChapters;
    const extra: Record<string, unknown> = { chapters, format: book.file_format, version: bookVersion(book.file_path) };
    if (isPdf) extra.pdfUsePlugin = true;
    successResponse(res, extra);
  } catch (err) {
    // 底层异常可能含服务器路径（且 asset 路由无需登录），只记日志、不回显给客户端
    console.error(`[reader:chapters] book=${req.params.bookId}`, err);
    const reason = await classifyFailure(book);
    if (reason) { errorResponse(res, 409, 'BUSINESS_CONFLICT', damagedMessage(reason)); return; }
    errorResponse(res, 500, 'INTERNAL_ERROR', '无法读取章节');
  }
});

// Only serve raster image types — SVG is excluded because it can embed scripts,
// and text/* / application/* are excluded to prevent XSS via attacker-controlled manifest MIME types.
const ALLOWED_ASSET_MIME = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp',
]);

// GET /api/reader/:bookId/asset/* — serve embedded EPUB assets (images, etc.)
// No authMiddleware: browsers load <img src="..."> without Authorization headers.
// BookId is a UUID (unguessable), content is non-sensitive book images — acceptable for a personal NAS reader.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
router.get('/:bookId/asset/*', async (req: Request, res: Response) => {
  const book = findReadableBook(req.params.bookId, req, res);
  if (!book) return;

  const assetPath = (req.params as any)[0] as string;
  if (!assetPath) { errorResponse(res, 400, 'VALIDATION_ERROR', '资源路径不能为空'); return; }

  try {
    const plugin = await getReaderPlugin(book);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const epubPlugin = plugin as any;
    if (typeof epubPlugin.getAsset !== 'function') {
      errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '该格式不支持内嵌资源'); return;
    }
    const asset: { buffer: Buffer; mimeType: string } | null = await epubPlugin.getAsset(assetPath);
    if (!asset) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '资源不存在'); return; }

    // Reject any MIME type not on the allowlist — manifest values are attacker-controlled
    // and could carry text/html or application/xhtml+xml to achieve XSS on this origin.
    if (!ALLOWED_ASSET_MIME.has(asset.mimeType.toLowerCase())) {
      errorResponse(res, 415, 'UNSUPPORTED_MEDIA_TYPE', '不支持的资源类型'); return;
    }

    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(asset.buffer);
  } catch (err) {
    // 底层异常可能含服务器路径（且 asset 路由无需登录），只记日志、不回显给客户端
    console.error(`[reader:asset] book=${req.params.bookId}`, err);
    errorResponse(res, 500, 'INTERNAL_ERROR', '无法读取资源');
  }
});

// GET /api/reader/:bookId/raw — stream the original file (for PDF native rendering)
router.get('/:bookId/raw', authMiddleware, (req: Request, res: Response) => {
  const book = findReadableBook(req.params.bookId, req, res);
  if (!book) return;
  if (!fs.existsSync(book.file_path)) { errorResponse(res, 404, 'FILE_UNAVAILABLE', '文件不存在'); return; }

  const mimeMap: Record<string, string> = {
    pdf: 'application/pdf',
    epub: 'application/epub+zip',
  };
  const mime = mimeMap[book.file_format.toLowerCase()] || 'application/octet-stream';

  // sendFile 支持 Range（206 / 416）：前端 pdf.js 按需分段读取，大 PDF 不必整本下载
  res.sendFile(path.resolve(book.file_path), {
    dotfiles: 'allow',
    cacheControl: false,
    headers: { 'Content-Type': mime, 'Content-Disposition': 'inline' },
  }, (err: (Error & { status?: number }) | undefined) => {
    if (!err || res.headersSent) return;
    if (err.status === 416) {
      // 请求的范围超出文件大小：按规范告知实际大小
      res.setHeader('Content-Range', `bytes */${fs.statSync(book.file_path).size}`);
      res.status(416).end();
      return;
    }
    errorResponse(res, 500, 'INTERNAL_ERROR', '无法读取文件');
  });
});

// GET /api/reader/:bookId/chapter/:index[?format=html|blocks]
// format=blocks：返回结构化内容块（供第三方客户端排版），默认 html（网页版）
router.get('/:bookId/chapter/:index', authMiddleware, async (req: Request, res: Response) => {
  const format = req.query.format ?? 'html';
  if (format !== 'html' && format !== 'blocks') {
    errorResponse(res, 422, 'VALIDATION_ERROR', 'format 只能是 html 或 blocks'); return;
  }
  const book = findReadableBook(req.params.bookId, req, res);
  if (!book) return;

  const index = parseInt(req.params.index, 10);
  if (isNaN(index) || index < 0) { errorResponse(res, 422, 'VALIDATION_ERROR', '无效章节索引'); return; }
  if (book.status === 'damaged') { errorResponse(res, 409, 'BUSINESS_CONFLICT', damagedMessage(book.damage_reason)); return; }

  try {
    const safeContent = await getSafeChapterContent(book, index);
    if (format === 'blocks') {
      successResponse(res, { index, format, blocks: htmlToBlocks(safeContent) });
      return;
    }
    successResponse(res, { index, content: safeContent });
  } catch (err) {
    // 底层异常可能含服务器路径（且 asset 路由无需登录），只记日志、不回显给客户端
    console.error(`[reader:chapter] book=${req.params.bookId}`, err);
    const reason = await classifyFailure(book);
    if (reason) { errorResponse(res, 409, 'BUSINESS_CONFLICT', damagedMessage(reason)); return; }
    errorResponse(res, 500, 'INTERNAL_ERROR', '无法读取章节内容');
  }
});

// GET /api/reader/:bookId/offline?from=<int>&count=<1..100>
// 分批取整本章节正文（内容与单章接口一致），供客户端下载到本机离线阅读；PDF 不支持
const offlineQuerySchema = z.object({
  from: z.coerce.number().int().min(0).default(0),
  count: z.coerce.number().int().min(1).max(100).default(100),
});
router.get('/:bookId/offline', authMiddleware, async (req: Request, res: Response) => {
  const parsed = offlineQuerySchema.safeParse(req.query);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', 'from 须为不小于 0 的整数，count 须为 1 到 100 的整数'); return; }
  const { from, count } = parsed.data;
  const book = findReadableBook(req.params.bookId, req, res);
  if (!book) return;
  if (sendIfReplaced(book, res)) return;
  if (book.status === 'damaged') { errorResponse(res, 409, 'BUSINESS_CONFLICT', damagedMessage(book.damage_reason)); return; }
  if (book.file_format.toLowerCase() === 'pdf') { errorResponse(res, 409, 'BUSINESS_CONFLICT', 'PDF 暂不支持离线阅读'); return; }

  try {
    const version = bookVersion(book.file_path);
    const plugin = await getReaderPlugin(book);
    const total = (await plugin.getChapters()).length;
    const chapters: Array<{ index: number; content: string }> = [];
    for (let i = from; i < Math.min(total, from + count); i++) {
      chapters.push({ index: i, content: await getSafeChapterContent(book, i) });
    }
    successResponse(res, { version, total, chapters });
  } catch (err) {
    console.error(`[reader:offline] book=${req.params.bookId}`, err);
    const reason = await classifyFailure(book);
    if (reason) { errorResponse(res, 409, 'BUSINESS_CONFLICT', damagedMessage(reason)); return; }
    errorResponse(res, 500, 'INTERNAL_ERROR', '无法读取章节内容');
  }
});

// GET /api/reader/:bookId/progress
router.get('/:bookId/progress', authMiddleware, (req: Request, res: Response) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM reading_progress WHERE user_id = ? AND book_id = ?').get(req.user!.userId, req.params.bookId) as ReadingProgress | undefined;
  successResponse(res, row
    ? {
      hasProgress: true,
      chapterIndex: row.chapter_index,
      chapterTitle: row.chapter_title || '',
      scrollTop: row.scroll_top,
      paragraphIndex: row.paragraph_index ?? 0,
      paragraphOffset: row.paragraph_offset ?? 0,
      // 上次阅读时间：阅读器据此判断是否隔了几天，提示「前情提要」
      updatedAt: row.updated_at ?? null,
    }
    : { hasProgress: false, chapterIndex: 0, chapterTitle: '', scrollTop: 0, paragraphIndex: 0, paragraphOffset: 0, updatedAt: null }
  );
});

// POST /api/reader/:bookId/progress
router.post('/:bookId/progress', authMiddleware, (req: Request, res: Response) => {
  const schema = z.object({
    chapterIndex: z.number().min(0).transform(v => Math.floor(v)),
    chapterTitle: z.string().max(100).optional().default(''),
    scrollTop: z.number().min(0).transform(v => Math.floor(v)),
    paragraphIndex: z.number().int().min(0).max(1_000_000).optional().default(0),
    paragraphOffset: z.number().min(0).max(1).optional().default(0),
    readAt: z.string().datetime({ offset: true }).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }

  const db = getDb();
  // 只允许为真实存在的书写入，避免用随意的 bookId 写入无限孤儿数据（也绕过每书 10 个书签的上限）
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.bookId) as Book | undefined;
  if (!book) {
    errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书籍不存在');
    return;
  }
  if (sendIfReplaced(book, res)) return;
  const existing = db.prepare('SELECT id, updated_at FROM reading_progress WHERE user_id = ? AND book_id = ?').get(req.user!.userId, req.params.bookId) as { id: string; updated_at: string } | undefined;

  // 离线补传：readAt 早于服务器记录则不覆盖；readAt 比服务器当前时间晚 5 分钟以上按服务器当前时间
  let updatedAt: string | null = null;
  if (parsed.data.readAt) {
    const now = Date.now();
    const readMs = Math.min(Date.parse(parsed.data.readAt), now + 5 * 60_000);
    if (existing && readMs < Date.parse(existing.updated_at.replace(' ', 'T') + 'Z')) {
      const current = db.prepare('SELECT * FROM reading_progress WHERE user_id = ? AND book_id = ?').get(req.user!.userId, req.params.bookId);
      successResponse(res, { ...(current as object), stale: true }, '服务器上的进度更新，已忽略');
      return;
    }
    updatedAt = new Date(Math.min(readMs, now)).toISOString().slice(0, 19).replace('T', ' ');
  }

  if (existing) {
    db.prepare('UPDATE reading_progress SET chapter_index = ?, chapter_title = ?, scroll_top = ?, paragraph_index = ?, paragraph_offset = ?, updated_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE user_id = ? AND book_id = ?').run(
      parsed.data.chapterIndex, parsed.data.chapterTitle, parsed.data.scrollTop, parsed.data.paragraphIndex, parsed.data.paragraphOffset, updatedAt, req.user!.userId, req.params.bookId
    );
  } else {
    db.prepare('INSERT INTO reading_progress (id, user_id, book_id, chapter_index, chapter_title, scroll_top, paragraph_index, paragraph_offset, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))').run(
      uuidv4(), req.user!.userId, req.params.bookId, parsed.data.chapterIndex, parsed.data.chapterTitle, parsed.data.scrollTop, parsed.data.paragraphIndex, parsed.data.paragraphOffset, updatedAt
    );
  }

  // Update shelf last_read_at
  db.prepare('UPDATE shelf SET last_read_at = COALESCE(?, CURRENT_TIMESTAMP) WHERE user_id = ? AND book_id = ?').run(updatedAt, req.user!.userId, req.params.bookId);

  const progress = db.prepare('SELECT * FROM reading_progress WHERE user_id = ? AND book_id = ?').get(req.user!.userId, req.params.bookId);
  successResponse(res, progress, '进度已保存');
});

// ── TXT 目录 AI 整理 ──
const ORGANIZE_ERROR_MESSAGES: Record<OrganizeRequestErrorCode, string> = {
  NOT_TXT: '只有 TXT 可以整理目录',
  AI_NOT_CONFIGURED: '管理员尚未配置 AI',
  READERS_DISABLED: '管理员未开放此功能',
  DAILY_LIMIT: '今天的整理次数已用完，明天再试',
};

// 整理说明（AI 判定的备注）只给管理员看
function organizeJobView(job: ReturnType<typeof getActiveOrganizeJob>, req: Request) {
  if (!job || req.user!.role === 'admin') return job;
  const { notes: _notes, requested_by: requestedBy, ...rest } = job;
  // 发起人是谁只告诉发起人本人
  return requestedBy === req.user!.userId ? { ...rest, requested_by: requestedBy } : rest;
}

// 读者也能打开的书才能整理（待审核的整理版对读者不存在）
function findOrganizableBook(req: Request, res: Response): Book | null {
  const book = getDb().prepare('SELECT * FROM books WHERE id = ?').get(req.params.bookId) as Book | undefined;
  if (!book || (book.status === 'pending_review' && req.user!.role !== 'admin')) {
    errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书籍不存在'); return null;
  }
  return book;
}

// GET /api/reader/:bookId/organize — 能否发起整理、最近的整理任务、上次被拒绝的时间
router.get('/:bookId/organize', authMiddleware, (req: Request, res: Response) => {
  const book = findOrganizableBook(req, res);
  if (!book) return;
  const db = getDb();
  const allowReaders = (db.prepare("SELECT value FROM settings WHERE key = 'txt_organize_allow_readers'").get() as { value: string } | undefined)?.value !== '0';
  const available = book.file_format.toLowerCase() === 'txt' && isAiConfigured(db) && (req.user!.role === 'admin' || allowReaders);
  successResponse(res, {
    available,
    job: organizeJobView(getActiveOrganizeJob(book.id, db), req),
    lastRejectedAt: getLastRejection(book.id, db)?.rejected_at ?? null,
  });
});

// POST /api/reader/:bookId/organize — 发起整理（已有进行中 / 待审核的任务时返回它）
router.post('/:bookId/organize', authMiddleware, (req: Request, res: Response) => {
  const book = findOrganizableBook(req, res);
  if (!book) return;
  try {
    const job = requestOrganize(book.id, { userId: req.user!.userId, role: req.user!.role }, getDb());
    successResponse(res, { job: organizeJobView(job, req) });
  } catch (err) {
    if (err instanceof OrganizeRequestError) {
      errorResponse(res, 409, 'BUSINESS_CONFLICT', ORGANIZE_ERROR_MESSAGES[err.code]); return;
    }
    console.error(`[reader:organize] book=${book.id}`, err);
    errorResponse(res, 500, 'INTERNAL_ERROR', '发起整理失败');
  }
});

// ── 阅读器 AI：前情提要 / 问书（只用当前位置之前的内容，防剧透） ──
const aiPositionSchema = {
  chapterIndex: z.number().int().min(0).max(1_000_000),
  paragraphIndex: z.number().int().min(0).max(1_000_000).optional().default(0),
};
const AI_NOT_CONFIGURED_MSG = '未配置 AI 插件，请先在「AI 插件设置」中配置';

// POST /api/reader/:bookId/recap — 前情提要（同一位置有缓存直接返回）
router.post('/:bookId/recap', authMiddleware, async (req: Request, res: Response) => {
  const parsed = z.object(aiPositionSchema).safeParse(req.body ?? {});
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }
  const db = getDb();
  if (!isAiConfigured(db)) { errorResponse(res, 400, 'AI_NOT_CONFIGURED', AI_NOT_CONFIGURED_MSG); return; }
  const book = findReadableBook(req.params.bookId, req, res);
  if (!book) return;
  try {
    successResponse(res, await generateRecap(db, book, parsed.data.chapterIndex, parsed.data.paragraphIndex));
  } catch (err) {
    console.error(`[reader:recap] book=${book.id}`, err);
    errorResponse(res, 500, 'INTERNAL_ERROR', '生成前情提要失败: ' + (err instanceof Error ? err.message : '未知错误'));
  }
});

// POST /api/reader/:bookId/ask — 问书
router.post('/:bookId/ask', authMiddleware, async (req: Request, res: Response) => {
  const parsed = z.object({
    ...aiPositionSchema,
    question: z.string().trim().min(1).max(500),
    history: z.array(z.object({ q: z.string().max(500), a: z.string().max(2000) })).max(10).optional().default([]),
  }).safeParse(req.body ?? {});
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }
  const db = getDb();
  if (!isAiConfigured(db)) { errorResponse(res, 400, 'AI_NOT_CONFIGURED', AI_NOT_CONFIGURED_MSG); return; }
  const book = findReadableBook(req.params.bookId, req, res);
  if (!book) return;
  try {
    successResponse(res, await answerQuestion(db, book, parsed.data));
  } catch (err) {
    console.error(`[reader:ask] book=${book.id}`, err);
    errorResponse(res, 500, 'INTERNAL_ERROR', '问书失败: ' + (err instanceof Error ? err.message : '未知错误'));
  }
});

// POST /api/reader/:bookId/tts — 听书：合成一段文字的语音（mp3），按文本缓存
router.post('/:bookId/tts', authMiddleware, async (req: Request, res: Response) => {
  const parsed = z.object({ text: z.string().trim().min(1).max(TTS_MAX_TEXT) }).safeParse(req.body ?? {});
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }
  const db = getDb();
  if (!getTtsConfig(db).enabled) { errorResponse(res, 400, 'TTS_DISABLED', '听书功能未开启，请在「AI 插件设置 → MiniMax」中开启'); return; }
  if (!db.prepare('SELECT 1 FROM books WHERE id = ?').get(req.params.bookId)) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书籍不存在'); return; }
  try {
    const audio = await getSpeech(db, req.params.bookId, parsed.data.text);
    res.set({ 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=86400' }).send(audio);
  } catch (err) {
    console.error(`[reader:tts] book=${req.params.bookId}`, err);
    errorResponse(res, 500, 'INTERNAL_ERROR', '语音合成失败: ' + (err instanceof Error ? err.message : '未知错误'));
  }
});

// GET /api/reader/:bookId/prefs — 本书的阅读设置（按用户 × 书保存，多设备同步）；没设置过 → 默认值
router.get('/:bookId/prefs', authMiddleware, (req: Request, res: Response) => {
  if (!findReadableBook(req.params.bookId, req, res)) return;
  const row = getDb().prepare('SELECT toc_chapters_only FROM reader_book_prefs WHERE user_id = ? AND book_id = ?').get(req.user!.userId, req.params.bookId) as { toc_chapters_only: number } | undefined;
  successResponse(res, { tocChaptersOnly: row?.toc_chapters_only === 1 });
});

// PUT /api/reader/:bookId/prefs
router.put('/:bookId/prefs', authMiddleware, (req: Request, res: Response) => {
  if (!findReadableBook(req.params.bookId, req, res)) return;
  const parsed = z.object({ tocChaptersOnly: z.boolean() }).safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }
  getDb().prepare(
    `INSERT INTO reader_book_prefs (user_id, book_id, toc_chapters_only) VALUES (?, ?, ?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET toc_chapters_only = excluded.toc_chapters_only, updated_at = CURRENT_TIMESTAMP`
  ).run(req.user!.userId, req.params.bookId, parsed.data.tocChaptersOnly ? 1 : 0);
  successResponse(res, { tocChaptersOnly: parsed.data.tocChaptersOnly });
});

// GET /api/reader/:bookId/bookmarks
router.get('/:bookId/bookmarks', authMiddleware, (req: Request, res: Response) => {
  const db = getDb();
  const bookmarks = db.prepare('SELECT * FROM bookmarks WHERE user_id = ? AND book_id = ? ORDER BY created_at DESC').all(req.user!.userId, req.params.bookId) as Bookmark[];
  successResponse(res, bookmarks);
});

// POST /api/reader/:bookId/bookmarks
router.post('/:bookId/bookmarks', authMiddleware, (req: Request, res: Response) => {
  const schema = z.object({
    chapterIndex: z.number().int().min(0),
    scrollTop: z.number().int().min(0),
    note: z.string().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }

  const db = getDb();
  // 只允许为真实存在的书写入，避免用随意的 bookId 写入无限孤儿数据（也绕过每书 10 个书签的上限）
  if (!db.prepare('SELECT 1 FROM books WHERE id = ?').get(req.params.bookId)) {
    errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书籍不存在');
    return;
  }
  const id = uuidv4();
  db.prepare('INSERT INTO bookmarks (id, user_id, book_id, chapter_index, scroll_top, note) VALUES (?, ?, ?, ?, ?, ?)').run(
    id, req.user!.userId, req.params.bookId, parsed.data.chapterIndex, parsed.data.scrollTop, parsed.data.note || null
  );

  // Auto-prune: keep only the 10 most recent bookmarks per user per book
  db.prepare(`
    DELETE FROM bookmarks WHERE user_id = ? AND book_id = ? AND id NOT IN (
      SELECT id FROM bookmarks WHERE user_id = ? AND book_id = ?
      ORDER BY created_at DESC LIMIT 10
    )
  `).run(req.user!.userId, req.params.bookId, req.user!.userId, req.params.bookId);

  const bookmark = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id);
  successResponse(res, bookmark, '书签已添加', 201);
});

// DELETE /api/reader/:bookId/bookmarks/:id
router.delete('/:bookId/bookmarks/:id', authMiddleware, (req: Request, res: Response) => {
  const db = getDb();
  const result = db.prepare('DELETE FROM bookmarks WHERE id = ? AND user_id = ? AND book_id = ?').run(req.params.id, req.user!.userId, req.params.bookId);
  if (result.changes === 0) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书签不存在'); return; }
  successResponse(res, null, '书签已删除');
});

// GET /api/reader/:bookId/highlights
router.get('/:bookId/highlights', authMiddleware, (req: Request, res: Response) => {
  successResponse(res, listHighlights(getDb(), req.user!.userId, req.params.bookId));
});

// POST /api/reader/:bookId/highlights
router.post('/:bookId/highlights', authMiddleware, (req: Request, res: Response) => {
  const schema = z.object({
    chapterIndex: z.number().int().min(0),
    startOffset: z.number().int().min(0),
    endOffset: z.number().int().min(0),
    text: z.string().min(1).max(1000),
    note: z.string().max(2000).nullish(),
  }).refine(v => v.endOffset > v.startOffset);
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }

  const db = getDb();
  if (!db.prepare('SELECT 1 FROM books WHERE id = ?').get(req.params.bookId)) {
    errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书籍不存在');
    return;
  }
  const { note, ...rest } = parsed.data;
  const highlight = createHighlight(db, req.user!.userId, req.params.bookId, { ...rest, note: note ?? undefined });
  successResponse(res, highlight, '划线已添加', 201);
});

// PATCH /api/reader/:bookId/highlights/:id
router.patch('/:bookId/highlights/:id', authMiddleware, (req: Request, res: Response) => {
  const parsed = z.object({ note: z.string().max(2000).nullable() }).safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }
  const highlight = updateHighlightNote(getDb(), req.user!.userId, req.params.bookId, req.params.id, parsed.data.note);
  if (!highlight) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '划线不存在'); return; }
  successResponse(res, highlight, '批注已更新');
});

// DELETE /api/reader/:bookId/highlights/:id
router.delete('/:bookId/highlights/:id', authMiddleware, (req: Request, res: Response) => {
  if (!deleteHighlight(getDb(), req.user!.userId, req.params.bookId, req.params.id)) {
    errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '划线不存在');
    return;
  }
  successResponse(res, null, '划线已删除');
});

// POST /api/reader/:bookId/highlights/:id/expand — AI 展开划线（或其下某个知识点）
router.post('/:bookId/highlights/:id/expand', authMiddleware, async (req: Request, res: Response) => {
  const parsed = z.object({
    center: z.string().trim().min(1).max(60).optional(),
    path: z.array(z.string().max(60)).max(10).optional(),
    force: z.boolean().optional(),
  }).safeParse(req.body ?? {});
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }
  const db = getDb();
  if (!isAiConfigured(db)) { errorResponse(res, 400, 'AI_NOT_CONFIGURED', AI_NOT_CONFIGURED_MSG); return; }
  const book = findReadableBook(req.params.bookId, req, res);
  if (!book) return;
  try {
    const result = await expandHighlight(db, book, req.user!.userId, { highlightId: req.params.id, ...parsed.data });
    if (!result) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '划线不存在'); return; }
    successResponse(res, result);
  } catch (err) {
    if (err instanceof AiBadOutputError) {
      errorResponse(res, 422, 'AI_BAD_OUTPUT', 'AI 返回格式不正确，请重试');
      return;
    }
    console.error(`[reader:expand] book=${book.id}`, err);
    errorResponse(res, 500, 'INTERNAL_ERROR', 'AI 展开失败: ' + (err instanceof Error ? err.message : '未知错误'));
  }
});

// GET /api/reader/:bookId/mind-nodes?highlightId= — 每个节点附 source_later（出处在当前用户阅读边界之后）
router.get('/:bookId/mind-nodes', authMiddleware, async (req: Request, res: Response) => {
  const highlightId = typeof req.query.highlightId === 'string' && req.query.highlightId ? req.query.highlightId : undefined;
  const book = findReadableBook(req.params.bookId, req, res);
  if (!book) return;
  try {
    successResponse(res, await listMindNodesWithLater(getDb(), book, req.user!.userId, highlightId));
  } catch (err) {
    console.error(`[reader:mind-nodes] book=${book.id}`, err);
    errorResponse(res, 500, 'INTERNAL_ERROR', '读取导图节点失败');
  }
});

// POST /api/reader/:bookId/mind-nodes/keep — 保留一条知识点链
router.post('/:bookId/mind-nodes/keep', authMiddleware, (req: Request, res: Response) => {
  const parsed = z.object({
    highlightId: z.string().min(1),
    chain: z.array(z.object({
      label: z.string().min(1).max(60),
      kind: z.enum(['event', 'concept', 'person']),
      summary: z.string().max(200).optional(),
      source: z.object({
        chapterIndex: z.number().int().min(0),
        paragraphIndex: z.number().int().min(0),
      }).nullish(),
    })).min(1).max(10),
  }).safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }
  const nodes = keepChain(getDb(), req.user!.userId, req.params.bookId, parsed.data.highlightId, parsed.data.chain);
  if (!nodes) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '划线不存在'); return; }
  successResponse(res, nodes, '已保留到导图');
});

// POST /api/reader/:bookId/mind-nodes — 手动添加节点（parentId 与 chapterIndex 恰好给一个）
router.post('/:bookId/mind-nodes', authMiddleware, (req: Request, res: Response) => {
  const parsed = z.object({
    parentId: z.string().min(1).optional(),
    chapterIndex: z.number().int().min(0).optional(),
    label: z.string().trim().min(1).max(60),
    note: z.string().max(2000).optional(),
  }).refine(v => (v.parentId === undefined) !== (v.chapterIndex === undefined)).safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM books WHERE id = ?').get(req.params.bookId)) {
    errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书籍不存在');
    return;
  }
  const node = addCustomNode(db, req.user!.userId, req.params.bookId, parsed.data);
  if (!node) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '父节点不存在'); return; }
  successResponse(res, node, '节点已添加', 201);
});

// PATCH /api/reader/:bookId/mind-nodes/:id — 改名 / 批注
router.patch('/:bookId/mind-nodes/:id', authMiddleware, (req: Request, res: Response) => {
  const parsed = z.object({
    label: z.string().trim().min(1).max(60).optional(),
    note: z.string().max(2000).nullable().optional(),
  }).refine(v => v.label !== undefined || v.note !== undefined).safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '参数校验失败'); return; }
  const node = updateMindNode(getDb(), req.user!.userId, req.params.bookId, req.params.id, parsed.data);
  if (!node) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '节点不存在'); return; }
  if (node === 'FORBIDDEN') { errorResponse(res, 403, 'FORBIDDEN', '划线节点不能改名或写节点批注，批注请修改划线'); return; }
  successResponse(res, node, '节点已更新');
});

// DELETE /api/reader/:bookId/mind-nodes/:id — 删除节点及其子树
router.delete('/:bookId/mind-nodes/:id', authMiddleware, (req: Request, res: Response) => {
  const deleted = deleteMindSubtree(getDb(), req.user!.userId, req.params.bookId, req.params.id);
  if (deleted === 0) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '节点不存在'); return; }
  successResponse(res, { deleted }, '节点已删除');
});

export default router;
