import fs from 'fs';
import Database from 'better-sqlite3';
import { resolveRealPathInsideRoot } from '../../utils/path-safe';
import { removeCoverFiles } from '../../utils/cover';
import { deleteBookRelations } from '../relation-cleanup';
import { writeAudit } from '../audit-log';
import type { OrganizedDuplicatePayload } from './job';
import { INHERITED_COLUMNS } from './apply';
import { PositionMapper, ReadingPos, TextRange } from './position-map';
import { organizedDir } from './writer';

/**
 * 整理版恢复原书（apply.ts keep_new_hide_old 的反向）：
 * 读者在整理版上的进度 / 书签 / 书架 / 历史 / 「只看章节」设置 / 划线（含批注）/ 导图节点迁回隐藏的原书，书目信息 / AI 书目信息复制回原书，原书恢复为正常书，整理版删除，
 * 整理任务记为 restored（之后可以重新整理）。原 TXT 文件不动。
 * 位置换算要解析原书（异步），所以先在事务外算好，事务里只写库；整理版 EPUB 和封面副本在提交后删除。
 */

const BOOKS_DIR = process.env.BOOKS_DIR || '/app/books';

export interface RestoreStatus {
  available: boolean;
  reason?: string;
  originalId?: string;
  originalTitle?: string;
}

export interface RestoreSummary {
  originalId: string;
  migrated: { progress: number; bookmarks: number; shelf: number; history: number; prefs: number; highlights: number; mind_nodes: number };
  /** 提交之后删文件失败等不影响结果的问题 */
  warnings: string[];
}

/** 不可恢复 / 状态已变；message 为中文原因 */
export class RestoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RestoreError';
  }
}

interface OrganizedRow {
  id: string;
  file_path: string;
  status: string;
  organized_from: string | null;
  organized_job_id: string | null;
}

interface OriginalRow {
  id: string;
  title: string;
  file_path: string;
  status: string;
  duplicate_of: string | null;
}

/** 可否恢复；可以时一并返回整理版和原书记录、原文件真实路径 */
function check(db: Database.Database, organizedId: string): {
  status: RestoreStatus;
  organized?: OrganizedRow;
  original?: OriginalRow;
  srcPath?: string;
} {
  const organized = db.prepare('SELECT id, file_path, status, organized_from, organized_job_id FROM books WHERE id = ?').get(organizedId) as
    | OrganizedRow
    | undefined;
  if (!organized?.organized_from) return { status: { available: false, reason: '这本书不是整理版' } };
  if (organized.status === 'pending_review') return { status: { available: false, reason: '整理版还在审核中，请在审核页处理' } };
  const original = db.prepare('SELECT id, title, file_path, status, duplicate_of FROM books WHERE id = ?').get(organized.organized_from) as
    | OriginalRow
    | undefined;
  // 只有审核时选「保留整理版、隐藏原书」的才有原书可恢复
  if (!original || original.status !== 'duplicate' || original.duplicate_of !== organizedId) {
    return { status: { available: false, reason: '原书记录已不存在（审核时选择了删除原书记录或文件）' } };
  }
  const ids = { originalId: original.id, originalTitle: original.title };
  const srcPath = resolveRealPathInsideRoot(BOOKS_DIR, original.file_path);
  if (!srcPath) return { status: { available: false, reason: '原书文件已不存在', ...ids } };
  return { status: { available: true, ...ids }, organized, original, srcPath };
}

export function getRestoreStatus(db: Database.Database, organizedId: string): RestoreStatus {
  return check(db, organizedId).status;
}

interface ProgressRow {
  id: string;
  user_id: string;
  chapter_index: number | null;
  paragraph_index: number | null;
  paragraph_offset: number | null;
  updated_at: string | null;
}

/** 事务外算好的划线 / 导图节点位置（同 apply.ts） */
interface StudyMapping {
  highlights: Map<string, TextRange>;
  /** 导图节点出处：键为 posKey */
  sources: Map<string, ReadingPos>;
}

const posKey = (r: { chapter_index: number | null; paragraph_index: number | null; paragraph_offset: number | null }) =>
  `${r.chapter_index ?? 0}|${r.paragraph_index ?? 0}|${r.paragraph_offset ?? 0}`;

/** 同一用户两本书都有记录时，时间较新的胜出（相同时保留原书上的） */
const newer = (a: string | null, b: string | null) => (a ?? '') > (b ?? '');

export async function restoreOriginal(db: Database.Database, organizedId: string, adminUserId: string): Promise<RestoreSummary> {
  const first = check(db, organizedId);
  if (!first.status.available) throw new RestoreError(first.status.reason!);
  const organized = first.organized!;
  const origId = first.original!.id;
  const jobId = organized.organized_job_id ?? organizedId;

  // ---- 事务外：算好进度换算 ----
  // 原文件在整理之后被改过（或任务记录不在了）：对照表的字节区间对不上，按章节比例换算
  const jobRow = db.prepare('SELECT src_size, src_mtime FROM txt_organize_jobs WHERE id = ?').get(jobId) as
    | { src_size: number | null; src_mtime: number | null }
    | undefined;
  const srcStat = fs.statSync(first.srcPath!);
  const changed = !jobRow || srcStat.size !== jobRow.src_size || srcStat.mtimeMs !== jobRow.src_mtime;
  const mapper = await PositionMapper.create(first.srcPath!, organizedId, db, { forceProportional: changed });
  const mappedProgress = new Map<string, ReadingPos>();
  const rows = db.prepare(
    'SELECT id, user_id, chapter_index, paragraph_index, paragraph_offset, updated_at FROM reading_progress WHERE book_id = ?'
  ).all(organizedId) as ProgressRow[];
  for (const r of rows) {
    const key = posKey(r);
    if (mappedProgress.has(key)) continue;
    mappedProgress.set(key, await mapper.mapProgressBack({
      chapterIndex: r.chapter_index ?? 0, paragraphIndex: r.paragraph_index ?? 0, paragraphOffset: r.paragraph_offset ?? 0,
    }));
  }
  // 划线：在原书章节全文里找回原文位置；导图节点出处按段落换算
  const study: StudyMapping = { highlights: new Map(), sources: new Map() };
  const highlights = db.prepare('SELECT id, chapter_index, start_offset, text FROM highlights WHERE book_id = ?').all(organizedId) as
    Array<{ id: string; chapter_index: number; start_offset: number; text: string }>;
  for (const h of highlights) study.highlights.set(h.id, await mapper.mapTextRangeBack(h.chapter_index, h.start_offset, h.text));
  const sources = db.prepare(
    'SELECT source_chapter, source_paragraph FROM mind_nodes WHERE book_id = ? AND source_chapter IS NOT NULL'
  ).all(organizedId) as Array<{ source_chapter: number; source_paragraph: number | null }>;
  for (const n of sources) {
    const key = posKey({ chapter_index: n.source_chapter, paragraph_index: n.source_paragraph, paragraph_offset: 0 });
    if (study.sources.has(key)) continue;
    study.sources.set(key, await mapper.mapProgressBack({ chapterIndex: n.source_chapter, paragraphIndex: n.source_paragraph ?? 0, paragraphOffset: 0 }));
  }
  // 原书目录（章节标题）：取整理时审核项里记下的；原文件改过之后序号可能对不上，不用
  const originalToc = changed ? [] : originalTocOf(db, jobId);

  const summary: RestoreSummary = {
    originalId: origId,
    migrated: { progress: 0, bookmarks: 0, shelf: 0, history: 0, prefs: 0, highlights: 0, mind_nodes: 0 },
    warnings: [],
  };

  // ---- 事务：只写库 ----
  db.transaction(() => {
    // 换算期间状态变了（原书被删 / 整理版已恢复等）：不做任何改动
    const again = check(db, organizedId);
    if (!again.status.available || again.original!.id !== origId) {
      throw new RestoreError(again.status.reason ?? '状态已变化，请刷新后重试');
    }
    migrateBack(db, organizedId, origId, mapper, mappedProgress, study, originalToc, summary);
    // 采纳时从原书复制到整理版的书目信息 / AI 书目信息复制回去（采纳后在整理版上的修改不丢）
    // 书名/作者/简介/分类也一并带回（采纳时整理版已改回原书名；封面不带：整理版封面副本随后删除）
    const inherited = [...INHERITED_COLUMNS, 'title', 'author', 'summary', 'category'].join(', ');
    db.prepare(`UPDATE books SET (${inherited}) = (SELECT ${inherited} FROM books WHERE id = ?) WHERE id = ?`).run(organizedId, origId);
    db.prepare(
      `INSERT OR REPLACE INTO book_ai_metadata (book_id, recommended_tags, similar_works, generated_by, generated_at, adaptations)
       SELECT ?, recommended_tags, similar_works, generated_by, generated_at, adaptations FROM book_ai_metadata WHERE book_id = ?`
    ).run(origId, organizedId);

    db.prepare("UPDATE books SET status = 'normal', duplicate_of = NULL WHERE id = ?").run(origId);
    // 原来指向整理版的副本改为指向原书
    db.prepare('UPDATE books SET duplicate_of = ? WHERE duplicate_of = ? AND id != ?').run(origId, organizedId, origId);
    deleteBookRelations(db, [organizedId]);
    db.prepare('DELETE FROM books WHERE id = ?').run(organizedId);
    db.prepare('DELETE FROM txt_organize_chapter_map WHERE book_id = ?').run(organizedId);
    db.prepare("UPDATE txt_organize_jobs SET status = 'restored', finished_at = CURRENT_TIMESTAMP WHERE id = ?").run(jobId);
    writeAudit({
      user_id: adminUserId,
      action: 'organize_restore',
      resource_id: organizedId,
      file_path: organized.file_path,
      details: { ...summary, job_id: jobId, original_book_id: origId },
    });
  })();

  // ---- 提交后：删整理版文件（只删整理版目录里的）和封面副本；出错只记警告 ----
  const warn = (message: string) => {
    console.warn(`[txt-organize ${jobId}] ${message}`);
    summary.warnings.push(message);
  };
  try {
    const real = resolveRealPathInsideRoot(organizedDir(), organized.file_path);
    if (real) fs.rmSync(real, { force: true });
  } catch (err) {
    warn(`删除整理版文件失败：${organized.file_path}：${(err as Error).message}`);
  }
  try {
    removeCoverFiles(organizedId);
  } catch (err) {
    warn(`删除整理版封面失败：${(err as Error).message}`);
  }
  return summary;
}

/** 整理任务审核项里记下的原书目录；找不到时为空 */
function originalTocOf(db: Database.Database, jobId: string): Array<{ title: string }> {
  const row = db.prepare(
    `SELECT i.payload FROM scan_batch_items i JOIN scan_batches b ON b.id = i.batch_id
     WHERE b.task_id = ? AND b.kind = 'organize' AND i.type = 'organized_duplicate' LIMIT 1`
  ).get(jobId) as { payload: string } | undefined;
  try {
    return row ? (JSON.parse(row.payload) as OrganizedDuplicatePayload).original.toc : [];
  } catch {
    return [];
  }
}

/** 整理版的进度 / 书签 / 书架 / 历史 / 「只看章节」设置 / 划线 / 导图节点迁回原书。在调用方事务内执行 */
function migrateBack(
  db: Database.Database,
  orgId: string,
  origId: string,
  mapper: PositionMapper,
  mappedProgress: Map<string, ReadingPos>,
  study: StudyMapping,
  originalToc: Array<{ title: string }>,
  summary: RestoreSummary,
): void {
  const m = summary.migrated;
  const chapterTitle = (i: number) => originalToc[i]?.title ?? null;

  // 阅读进度：位置换算（事务外算好；之后才写入的新进度按章节换算）
  const progress = db.prepare(
    'SELECT id, user_id, chapter_index, paragraph_index, paragraph_offset, updated_at FROM reading_progress WHERE book_id = ?'
  ).all(orgId) as ProgressRow[];
  for (const r of progress) {
    const existing = db.prepare('SELECT id, updated_at FROM reading_progress WHERE user_id = ? AND book_id = ?').get(r.user_id, origId) as
      | { id: string; updated_at: string | null }
      | undefined;
    if (existing && !newer(r.updated_at, existing.updated_at)) {
      db.prepare('DELETE FROM reading_progress WHERE id = ?').run(r.id);
      continue;
    }
    if (existing) db.prepare('DELETE FROM reading_progress WHERE id = ?').run(existing.id);
    const pos = mappedProgress.get(posKey(r))
      ?? { chapterIndex: mapper.mapChapterBack(r.chapter_index ?? 0), paragraphIndex: 0, paragraphOffset: 0 };
    db.prepare(
      `UPDATE reading_progress SET book_id = ?, chapter_index = ?, chapter_title = ?, paragraph_index = ?, paragraph_offset = ?, scroll_top = 0
       WHERE id = ?`
    ).run(origId, pos.chapterIndex, chapterTitle(pos.chapterIndex), pos.paragraphIndex, pos.paragraphOffset, r.id);
    m.progress++;
  }

  // 书签：全部迁移到所在章节，章内位置回到章首
  const bookmarks = db.prepare('SELECT id, chapter_index FROM bookmarks WHERE book_id = ?').all(orgId) as Array<{ id: string; chapter_index: number }>;
  const moveBookmark = db.prepare('UPDATE bookmarks SET book_id = ?, chapter_index = ?, scroll_top = 0 WHERE id = ?');
  for (const b of bookmarks) {
    moveBookmark.run(origId, mapper.mapChapterBack(b.chapter_index), b.id);
    m.bookmarks++;
  }

  // 划线（含批注）：位置事务外算好；找不到原文的保留在换算出的章节（阅读器定位不到时不画，批注照样在）；
  // 事务外之后才新建的划线按章节换算、偏移原样。updated_at 不变（批注没改）
  const highlights = db.prepare('SELECT id, chapter_index, start_offset, end_offset FROM highlights WHERE book_id = ?').all(orgId) as
    Array<{ id: string; chapter_index: number; start_offset: number; end_offset: number }>;
  const moveHighlight = db.prepare('UPDATE highlights SET book_id = ?, chapter_index = ?, start_offset = ?, end_offset = ? WHERE id = ?');
  const highlightChapter = new Map<string, number>();
  let unlocated = 0;
  for (const h of highlights) {
    const r = study.highlights.get(h.id)
      ?? { chapterIndex: mapper.mapChapterBack(h.chapter_index), start: h.start_offset, end: h.end_offset, located: true };
    if (!r.located) unlocated++;
    moveHighlight.run(origId, r.chapterIndex, r.start, r.end, h.id);
    highlightChapter.set(h.id, r.chapterIndex);
    m.highlights++;
  }
  if (unlocated > 0) summary.warnings.push(`${unlocated} 条划线在原书中没找到原文位置，已保留在对应章节（批注不受影响）`);

  // 导图节点：挂在已迁移划线下的跟划线同章，其余按章节换算；出处按段落换算（ai_expansions 是缓存，不迁移）
  const nodes = db.prepare('SELECT id, chapter_index, highlight_id, source_chapter, source_paragraph FROM mind_nodes WHERE book_id = ?').all(orgId) as
    Array<{ id: string; chapter_index: number; highlight_id: string | null; source_chapter: number | null; source_paragraph: number | null }>;
  const moveNode = db.prepare('UPDATE mind_nodes SET book_id = ?, chapter_index = ?, source_chapter = ?, source_paragraph = ? WHERE id = ?');
  for (const n of nodes) {
    const chapter = (n.highlight_id ? highlightChapter.get(n.highlight_id) : undefined) ?? mapper.mapChapterBack(n.chapter_index);
    let source: ReadingPos | null = null;
    if (n.source_chapter != null) {
      source = study.sources.get(posKey({ chapter_index: n.source_chapter, paragraph_index: n.source_paragraph, paragraph_offset: 0 }))
        ?? { chapterIndex: mapper.mapChapterBack(n.source_chapter), paragraphIndex: 0, paragraphOffset: 0 };
    }
    moveNode.run(origId, chapter, source ? source.chapterIndex : null, source ? source.paragraphIndex : null, n.id);
    m.mind_nodes++;
  }

  // 书架：以最近阅读（没有则加入时间）比较
  const shelf = db.prepare('SELECT id, user_id, COALESCE(last_read_at, added_at) AS t FROM shelf WHERE book_id = ?').all(orgId) as
    Array<{ id: string; user_id: string; t: string | null }>;
  for (const s of shelf) {
    const existing = db.prepare('SELECT id, COALESCE(last_read_at, added_at) AS t FROM shelf WHERE user_id = ? AND book_id = ?').get(s.user_id, origId) as
      | { id: string; t: string | null }
      | undefined;
    if (existing && !newer(s.t, existing.t)) {
      db.prepare('DELETE FROM shelf WHERE id = ?').run(s.id);
      continue;
    }
    if (existing) db.prepare('DELETE FROM shelf WHERE id = ?').run(existing.id);
    db.prepare('UPDATE shelf SET book_id = ? WHERE id = ?').run(origId, s.id);
    m.shelf++;
  }

  // 阅读历史
  const history = db.prepare('SELECT user_id, opened_at FROM reading_history WHERE book_id = ?').all(orgId) as
    Array<{ user_id: string; opened_at: string | null }>;
  for (const h of history) {
    const existing = db.prepare('SELECT opened_at FROM reading_history WHERE user_id = ? AND book_id = ?').get(h.user_id, origId) as
      | { opened_at: string | null }
      | undefined;
    if (existing && !newer(h.opened_at, existing.opened_at)) {
      db.prepare('DELETE FROM reading_history WHERE user_id = ? AND book_id = ?').run(h.user_id, orgId);
      continue;
    }
    if (existing) db.prepare('DELETE FROM reading_history WHERE user_id = ? AND book_id = ?').run(h.user_id, origId);
    db.prepare('UPDATE reading_history SET book_id = ? WHERE user_id = ? AND book_id = ?').run(origId, h.user_id, orgId);
    m.history++;
  }

  // 目录「只看章节」设置：整理版记录迁回原书；原书已有该用户记录时保留原书的，整理版的随整理版一起删
  m.prefs = db.prepare(
    `UPDATE reader_book_prefs SET book_id = ? WHERE book_id = ?
     AND user_id NOT IN (SELECT user_id FROM reader_book_prefs WHERE book_id = ?)`
  ).run(origId, orgId, origId).changes;
}
