import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import Database from 'better-sqlite3';
import pLimit from 'p-limit';
import type { OpdsSource } from './sources';
import type { BookFormat } from './parse';
import { opdsDownloadToFile, opdsFetch } from './fetch';
import { opdsErrorReason } from './errors';
import { processFile } from '../scan-walker';
import { checkBookHealth, HEALTH_CHECK_VERSION, HEALTH_FORMATS } from '../book-health';
import { FINGERPRINT_VERSION } from '../scan-versions';
import { markFieldsAsEdited } from '../ai-batch-fill';
import { writeAudit } from '../audit-log';
import { saveCoverFile } from '../../utils/cover';
import { getCategoryTree, CATEGORY_SEPARATOR, type CategoryNode } from '../../utils/category-tree';

// 从外部 OPDS 书源下载选中的书并直接入库（不走扫描审核）

const BOOKS_DIR = process.env.BOOKS_DIR || '/app/books';
export const IMPORT_ROOT_NAME = '外部书源';
const PART_EXT = '.part';
const CONCURRENCY = 2;
const KEEP_FINISHED_JOBS = 20;

export interface ImportItem {
  title: string;
  authors: string[];
  summary?: string;
  categories: string[];
  cover?: string;
  download: { href: string; format: BookFormat };
}

export type ImportResult =
  | { title: string; status: 'imported'; bookId: string }
  | { title: string; status: 'exists'; bookId: string }
  | { title: string; status: 'failed'; reason: string };

export interface ImportJob {
  id: string;
  sourceId: string;
  total: number;
  done: number;
  status: 'running' | 'finished';
  results: ImportResult[];
}

export class ImportBusyError extends Error {
  jobId: string;
  constructor(jobId: string) {
    super('已有导入任务在运行');
    this.name = 'ImportBusyError';
    this.jobId = jobId;
  }
}

/** OPDS 分类与分类树完整路径相等，或与唯一一个叶子名相等时，返回完整路径 */
export function matchCategory(tree: CategoryNode[], categories: string[]): string | null {
  const paths: string[] = [];
  const leafPaths = new Map<string, string[]>();
  const walk = (nodes: CategoryNode[], prefix: string): void => {
    for (const n of nodes) {
      const p = prefix ? `${prefix}${CATEGORY_SEPARATOR}${n.name}` : n.name;
      paths.push(p);
      if (n.children && n.children.length > 0) walk(n.children, p);
      else leafPaths.set(n.name, [...(leafPaths.get(n.name) ?? []), p]);
    }
  };
  walk(tree, '');
  const wanted = categories.map(c => c.trim()).filter(Boolean);
  for (const c of wanted) if (paths.includes(c)) return c;
  for (const c of wanted) {
    const hit = leafPaths.get(c);
    if (hit && hit.length === 1) return hit[0];
  }
  return null;
}

// 去掉文件名非法字符；过长时截断（文件名上限 255 字节，中文 3 字节一个）
function cleanName(s: string, max: number): string {
  return s.replace(/[/\\:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

/** 删 books/外部书源 下所有 .part（服务重启时没下完的临时文件） */
export function cleanupPartialDownloads(booksDir = BOOKS_DIR): number {
  const root = path.join(booksDir, IMPORT_ROOT_NAME);
  let removed = 0;
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const fp = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(fp);
      else if (e.isFile() && e.name.endsWith(PART_EXT)) {
        try { fs.rmSync(fp, { force: true }); removed++; } catch { /* 下次启动再删 */ }
      }
    }
  }
  return removed;
}

// 占一个不重名的文件名：最终文件不存在，且 .part 用 wx 独占创建成功（并发导入同名书也不会撞）
function reserveTarget(dir: string, base: string, ext: string): { finalPath: string; partPath: string } {
  for (let n = 1; ; n++) {
    const finalPath = path.join(dir, `${base}${n === 1 ? '' : ` (${n})`}.${ext}`);
    const partPath = finalPath + PART_EXT;
    if (fs.existsSync(finalPath)) continue;
    try {
      fs.closeSync(fs.openSync(partPath, 'wx'));
      return { finalPath, partPath };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw e;
    }
  }
}

const IMAGE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

async function saveCover(db: Database.Database, source: OpdsSource, bookId: string, url: string): Promise<void> {
  try {
    const { body, contentType } = await opdsFetch(source, url, { kind: 'image' });
    const ext = IMAGE_EXT[contentType.split(';')[0].trim().toLowerCase()];
    if (!ext || body.length === 0) return;
    db.prepare('UPDATE books SET cover_url = ? WHERE id = ?').run(saveCoverFile(bookId, body, ext), bookId);
  } catch { /* 封面失败不影响入库，cover_url 留空 */ }
}

class ImportFailure extends Error {}

export async function importOne(db: Database.Database, source: OpdsSource, item: ImportItem): Promise<ImportResult> {
  const title = item.title.trim();
  const authors = item.authors.map(a => a.trim()).filter(Boolean);
  const summary = item.summary?.trim() || null;
  const ext = item.download.format;
  let partPath: string | null = null;
  let finalPath: string | null = null;
  try {
    // 1. 目标路径：books/外部书源/<书源名>/<书名> 作者：<作者>.<扩展名>
    const dir = path.join(BOOKS_DIR, IMPORT_ROOT_NAME, cleanName(source.name, 60) || 'source');
    fs.mkdirSync(dir, { recursive: true });
    const author = cleanName(authors.join('、'), 40);
    const base = `${cleanName(title, 60) || 'book'}${author ? ` 作者：${author}` : ''}`;
    ({ finalPath, partPath } = reserveTarget(dir, base, ext));

    // 2. 下载到 .part → 改名
    await opdsDownloadToFile(source, item.download.href, partPath);
    fs.renameSync(partPath, finalPath);
    partPath = null;

    // 3. 健康检查 + 编码 / 指纹（与扫描同一套处理）
    let healthVersion: number | null = null;
    if (HEALTH_FORMATS.includes(ext)) {
      const h = await checkBookHealth(finalPath, ext);
      if (h.status === 'damaged') throw new ImportFailure(`文件损坏：${h.reason}`);
      if (h.status !== 'unreadable') healthVersion = HEALTH_CHECK_VERSION;
    }
    const st = fs.statSync(finalPath);
    const r = await processFile(finalPath, { mode: 'review', ai_fill: false, full_rescan: false }, st);
    if (!r.scanned) throw new ImportFailure('无法识别编码');
    const s = r.scanned;

    // 4. 指纹重复：已在书库
    const same = db.prepare('SELECT id FROM books WHERE fingerprint = ? LIMIT 1').get(s.fingerprint) as { id: string } | undefined;
    if (same) {
      fs.rmSync(finalPath, { force: true });
      return { title, status: 'exists', bookId: same.id };
    }

    // 5. 入库：扫描写的全部文件字段 + OPDS 书目，OPDS 给了值的字段锁定
    const id = randomUUID();
    const category = matchCategory(getCategoryTree(db), item.categories);
    const locked: Array<'title' | 'author' | 'summary'> = [];
    if (title) locked.push('title');
    if (authors.length > 0) locked.push('author');
    if (summary) locked.push('summary');
    db.transaction(() => {
      db.prepare(
        `INSERT INTO books (id, title, author, summary, category, file_path, file_format, file_size, status, fingerprint, first_chapter_hash, chapter_count, encoding_detected, file_mtime, fingerprint_version, health_check_version, import_source_id, import_source_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id, title || s.title, authors.join('、') || null, summary, category,
        s.file_path, s.file_format, s.file_size, s.status, s.fingerprint ?? null, s.first_chapter_hash ?? null,
        s.chapter_count ?? null, s.encoding_detected, s.file_mtime, FINGERPRINT_VERSION, healthVersion,
        source.id, source.name,
      );
      if (locked.length > 0) markFieldsAsEdited(id, locked, db);
    })();
    finalPath = null;

    // 6. 封面：有才下载，失败忽略
    if (item.cover) await saveCover(db, source, id, item.cover);
    return { title, status: 'imported', bookId: id };
  } catch (err) {
    if (partPath) fs.rmSync(partPath, { force: true });
    if (finalPath) fs.rmSync(finalPath, { force: true });
    const reason = err instanceof ImportFailure ? err.message : opdsErrorReason(err) ?? '保存失败';
    if (!(err instanceof ImportFailure) && !opdsErrorReason(err)) {
      console.error('[opds-import]', err instanceof Error ? err.message : err);
    }
    return { title, status: 'failed', reason };
  }
}

// ---- 后台任务：同一时间只跑一个，任务内 2 本并发；状态只存内存 ----

const jobs = new Map<string, { job: ImportJob; promise: Promise<void> }>();
let runningJobId: string | null = null;

export function getImportJob(id: string): ImportJob | undefined {
  return jobs.get(id)?.job;
}

export async function waitImportJob(id: string): Promise<void> {
  await jobs.get(id)?.promise;
}

export function startImport(db: Database.Database, source: OpdsSource, items: ImportItem[], userId: string): ImportJob {
  if (runningJobId) throw new ImportBusyError(runningJobId);
  const job: ImportJob = { id: randomUUID(), sourceId: source.id, total: items.length, done: 0, status: 'running', results: [] };
  runningJobId = job.id;
  for (const old of [...jobs.keys()].slice(0, Math.max(0, jobs.size - KEEP_FINISHED_JOBS + 1))) jobs.delete(old);

  const limit = pLimit(CONCURRENCY);
  const promise = Promise.all(items.map(item => limit(async () => {
    const r = await importOne(db, source, item);
    job.results.push(r);
    job.done++;
  }))).then(() => {
    const count = (s: ImportResult['status']) => job.results.filter(r => r.status === s).length;
    try {
      writeAudit({
        user_id: userId,
        action: 'opds_import',
        details: { source: source.name, imported: count('imported'), exists: count('exists'), failed: count('failed') },
      });
    } catch (err) {
      console.error('[opds-import] 写审计失败', err instanceof Error ? err.message : err);
    }
  }).catch(err => {
    console.error('[opds-import]', err instanceof Error ? err.message : err);
  }).finally(() => {
    job.status = 'finished';
    runningJobId = null;
  });
  jobs.set(job.id, { job, promise });
  return job;
}
