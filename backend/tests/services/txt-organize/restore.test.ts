import fs from 'fs';
import os from 'os';
import path from 'path';
import type Database from 'better-sqlite3';

// 临时 DATA_DIR / BOOKS_DIR：必须在首次 require 源码之前设好
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'txt-organize-restore-'));
process.env.DATA_DIR = path.join(ROOT, 'data');
process.env.BOOKS_DIR = path.join(ROOT, 'books');
fs.mkdirSync(process.env.BOOKS_DIR, { recursive: true });
fs.mkdirSync(path.join(process.env.DATA_DIR, 'covers'), { recursive: true });

// requestOrganize 要求已配置 AI；worker 不会真跑（测试里新建的任务立刻删掉）
jest.mock('../../../src/ai/ai-manager', () => ({
  isAiConfigured: () => true,
  aiManager: { isWebSearchEnabled: () => false, chat: async () => { throw new Error('不应调用 AI'); } },
}));

/* eslint-disable @typescript-eslint/no-var-requires */
const db: Database.Database = require('../../../src/db').getDb();
const { applyOrganizeDecision } = require('../../../src/services/txt-organize/apply') as typeof import('../../../src/services/txt-organize/apply');
const { getRestoreStatus, restoreOriginal, RestoreError } = require('../../../src/services/txt-organize/restore') as typeof import('../../../src/services/txt-organize/restore');
const { getActiveOrganizeJob, requestOrganize } = require('../../../src/services/txt-organize/job') as typeof import('../../../src/services/txt-organize/job');
const { PositionMapper } = require('../../../src/services/txt-organize/position-map') as typeof import('../../../src/services/txt-organize/position-map');
const { readTxtLines } = require('../../../src/services/txt-organize/lines') as typeof import('../../../src/services/txt-organize/lines');
const { buildStructure } = require('../../../src/services/txt-organize/structure') as typeof import('../../../src/services/txt-organize/structure');
const { writeOrganizedEpub } = require('../../../src/services/txt-organize/writer') as typeof import('../../../src/services/txt-organize/writer');
const { TxtParser } = require('../../../src/plugins/parser-txt') as typeof import('../../../src/plugins/parser-txt');
const { EpubParser } = require('../../../src/plugins/parser-epub') as typeof import('../../../src/plugins/parser-epub');
const { decodeHtmlEntities } = require('../../../src/utils/html') as typeof import('../../../src/utils/html');
/* eslint-enable @typescript-eslint/no-var-requires */
import type { Candidate } from '../../../src/services/txt-organize/candidates';
import type { Label } from '../../../src/services/txt-organize/judge';
import type { OrganizedDuplicatePayload } from '../../../src/services/txt-organize/job';

const BOOKS = process.env.BOOKS_DIR!;
const COVERS = path.join(process.env.DATA_DIR!, 'covers');

// 同 apply.test.ts：原书 前言 + 四章（第 2 章是夹在第二章里的「第七章」）；整理版 = 前言、第一章、第二章、第三章
const TEXT = [
  '书名：青牛记', '作者：某人', '',
  '第一章 开端', '　　a1', 'a2',
  '第二章 青牛镇', 'b1', '', 'b2', '第七章', 'b3', 'b4',
  '第三章 结局', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6',
].join('\r\n');
type L = Omit<Label, 'id'>;
const LABELS: Record<number, L> = {
  3: { type: 'chapter' },
  6: { type: 'chapter' },
  10: { type: 'noise', noiseKind: 'stray_number' },
  13: { type: 'chapter' },
};

let seq = 0;

interface Fixture {
  origId: string;
  orgId: string;
  jobId: string;
  src: string;
  orgFile: string;
  coverFile: string;
  payload: OrganizedDuplicatePayload;
}

/** 照 job.ts 的入库方式造一份待审核的整理结果（同 apply.test.ts） */
async function makeOrganized(): Promise<Fixture> {
  const n = seq++;
  const origId = `orig${n}`;
  const jobId = `job${n}`;
  const src = path.join(BOOKS, `青牛记${n}.txt`);
  fs.writeFileSync(src, TEXT);
  const st = fs.statSync(src);
  db.prepare(
    `INSERT INTO books (id, title, author, file_path, file_format, status, file_size, file_mtime, chapter_count)
     VALUES (?, '青牛记', '某人', ?, 'txt', 'normal', ?, ?, 4)`
  ).run(origId, src, st.size, st.mtimeMs);

  const candidates: Candidate[] = [];
  const labels: Label[] = [];
  for await (const line of readTxtLines(src)) {
    const lab = LABELS[line.lineNo];
    if (!lab) continue;
    const cid = candidates.length;
    candidates.push({
      id: cid, lineNo: line.lineNo, byteStart: line.byteStart, byteEnd: line.byteEnd, text: line.text.trim(),
      bodyChars: 1, bodyLines: 1, prevSnippet: '', nextSnippet: '', ruleHint: 'none',
    });
    labels.push({ id: cid, ...lab });
  }
  const structure = buildStructure(candidates, labels, st.size);
  const { filePath, chapterMap } = await writeOrganizedEpub({ newBookId: jobId, sourcePath: src, structure, title: '青牛记（整理版）' });
  const coverFile = path.join(COVERS, `${jobId}-x.png`);
  fs.writeFileSync(coverFile, 'png');
  db.prepare(
    `INSERT INTO books (id, title, author, cover_url, file_path, file_format, status, file_size, chapter_count, organized_from, organized_job_id)
     VALUES (?, '青牛记（整理版）', '某人', ?, ?, 'epub', 'pending_review', ?, ?, ?, ?)`
  ).run(jobId, `/covers/${jobId}-x.png`, filePath, fs.statSync(filePath).size, chapterMap.length, origId, jobId);
  const insertMap = db.prepare('INSERT INTO txt_organize_chapter_map (book_id, chapter_index, src_start, src_end) VALUES (?, ?, ?, ?)');
  for (const m of chapterMap) insertMap.run(jobId, m.chapterIndex, m.srcStart, m.srcEnd);
  db.prepare(
    `INSERT INTO txt_organize_jobs (id, book_id, requested_by, status, src_size, src_mtime, result_book_id, finished_at)
     VALUES (?, ?, 'u1', 'review', ?, ?, ?, CURRENT_TIMESTAMP)`
  ).run(jobId, origId, st.size, st.mtimeMs, jobId);

  const toc = ['前言', '第一章 开端', '第二章 青牛镇', '第三章 结局'].map(title => ({ title, level: 0 }));
  const payload: OrganizedDuplicatePayload = {
    job_id: jobId,
    original: { book_id: origId, title: '青牛记', file_path: src, chapter_count: 4, toc },
    organized: { book_id: jobId, title: '青牛记（整理版）', file_path: filePath, chapter_count: 4, toc },
    notes: [], batches: 1, candidate_count: 4,
    requested_by: { user_id: 'u1', username: 'reader' },
  };
  db.prepare("INSERT INTO scan_batches (id, task_id, status, summary_counts, kind) VALUES (?, ?, 'pending', ?, 'organize')")
    .run(`batch${n}`, jobId, JSON.stringify({ organized_duplicate: 1 }));
  db.prepare("INSERT INTO scan_batch_items (id, batch_id, type, payload) VALUES (?, ?, 'organized_duplicate', ?)")
    .run(`item${n}`, `batch${n}`, JSON.stringify(payload));
  return { origId, orgId: jobId, jobId, src, orgFile: filePath, coverFile, payload };
}

/** 造整理版并按「保留整理版、隐藏原书」采纳；beforeAdopt 在采纳前往原书写读者数据 */
async function makeAdopted(beforeAdopt?: (fx: Fixture) => void): Promise<Fixture> {
  const fx = await makeOrganized();
  beforeAdopt?.(fx);
  await applyOrganizeDecision({ payload: fx.payload }, 'keep_new_hide_old', 'admin1', db);
  return fx;
}

// 阅读器划线偏移 = .chapter-content 的 textContent：去标签、解码实体（同 apply.test.ts）
const plain = (html: string) => decodeHtmlEntities(html.replace(/<[^>]*>/g, ''));
async function originalText(src: string, c: number): Promise<string> {
  const t = new TxtParser();
  await t.load(src);
  return plain(await t.getChapterContent(c));
}
async function organizedText(file: string, k: number): Promise<string> {
  const e = new EpubParser();
  await e.load(file);
  return plain(await e.getChapterContent(k));
}

/** 学习版数据（同 apply.test.ts）：u1 两条划线（一条带批注）、一个挂在划线下的导图节点（带出处）、一个不挂划线的导图节点 */
async function addStudyData(fx: Fixture): Promise<void> {
  const hl = db.prepare(
    `INSERT INTO highlights (id, user_id, book_id, chapter_index, start_offset, end_offset, text, note, updated_at)
     VALUES (?, 'u1', ?, ?, ?, ?, ?, ?, '2026-11-20 10:00:00')`
  );
  const c4 = (await originalText(fx.src, 3)).indexOf('c4');
  const b3 = (await originalText(fx.src, 2)).indexOf('b3');
  hl.run('h1', fx.origId, 3, c4, c4 + 2, 'c4', '批注一');
  hl.run('h2', fx.origId, 2, b3, b3 + 2, 'b3', null);
  const node = db.prepare(
    `INSERT INTO mind_nodes (id, user_id, book_id, parent_id, chapter_index, highlight_id, label, kind, source_chapter, source_paragraph)
     VALUES (?, 'u1', ?, NULL, ?, ?, ?, ?, ?, ?)`
  );
  node.run('n1', fx.origId, 3, 'h1', 'c4', 'highlight', 2, 1);
  node.run('n2', fx.origId, 1, null, '自建', 'custom', null, null);
}

/** 造整理版、写学习版数据后采纳（keep_new_hide_old） */
async function makeAdoptedWithStudy(): Promise<Fixture> {
  const fx = await makeOrganized();
  await addStudyData(fx);
  await applyOrganizeDecision({ payload: fx.payload }, 'keep_new_hide_old', 'admin1', db);
  return fx;
}

const book = (id: string) => db.prepare('SELECT * FROM books WHERE id = ?').get(id) as Record<string, unknown> | undefined;
const rowsOf = (table: string, bookId: string, order = 'user_id') =>
  db.prepare(`SELECT * FROM ${table} WHERE book_id = ? ORDER BY ${order}`).all(bookId) as Array<Record<string, unknown>>;
const job = (id: string) => db.prepare('SELECT * FROM txt_organize_jobs WHERE id = ?').get(id) as Record<string, unknown>;

afterAll(() => {
  fs.rmSync(ROOT, { recursive: true, force: true });
});

beforeEach(() => {
  db.exec(`
    DELETE FROM txt_organize_jobs; DELETE FROM txt_organize_chapter_map; DELETE FROM txt_organize_rejections;
    DELETE FROM scan_batch_items; DELETE FROM scan_batches; DELETE FROM books;
    DELETE FROM reading_progress; DELETE FROM bookmarks; DELETE FROM shelf; DELETE FROM reading_history; DELETE FROM reader_book_prefs;
    DELETE FROM book_ai_metadata; DELETE FROM audit_log; DELETE FROM highlights; DELETE FROM mind_nodes;
  `);
  for (const f of fs.readdirSync(BOOKS)) fs.rmSync(path.join(BOOKS, f), { force: true });
});

describe('getRestoreStatus', () => {
  it('status available for hidden original', async () => {
    const fx = await makeAdopted();
    expect(getRestoreStatus(db, fx.orgId)).toEqual({ available: true, originalId: fx.origId, originalTitle: '青牛记' });
  });

  it('status unavailable when original record deleted', async () => {
    const fx = await makeOrganized();
    await applyOrganizeDecision({ payload: fx.payload }, 'keep_new_delete_record', 'admin1', db);
    const s = getRestoreStatus(db, fx.orgId);
    expect(s.available).toBe(false);
    expect(s.reason).toContain('原书记录已不存在');
  });

  it('status unavailable when original is not hidden as duplicate of the organized book', async () => {
    const fx = await makeAdopted();
    db.prepare("UPDATE books SET status = 'normal', duplicate_of = NULL WHERE id = ?").run(fx.origId);
    expect(getRestoreStatus(db, fx.orgId)).toMatchObject({ available: false, reason: expect.stringContaining('原书记录已不存在') });
  });

  it('status unavailable when original file missing', async () => {
    const fx = await makeAdopted();
    fs.rmSync(fx.src);
    expect(getRestoreStatus(db, fx.orgId)).toMatchObject({ available: false, reason: '原书文件已不存在', originalId: fx.origId });
  });

  it('status unavailable while organized book is still pending review', async () => {
    const fx = await makeOrganized();
    expect(getRestoreStatus(db, fx.orgId)).toEqual({ available: false, reason: '整理版还在审核中，请在审核页处理' });
  });

  it('status unavailable for non-organized book', async () => {
    const fx = await makeAdopted();
    expect(getRestoreStatus(db, fx.origId)).toEqual({ available: false, reason: '这本书不是整理版' });
    expect(getRestoreStatus(db, 'nope')).toEqual({ available: false, reason: '这本书不是整理版' });
  });
});

describe('restoreOriginal', () => {
  it('restores original and deletes organized', async () => {
    const fx = await makeAdopted();
    const before = fs.readFileSync(fx.src);
    const mtime = fs.statSync(fx.src).mtimeMs;

    const summary = await restoreOriginal(db, fx.orgId, 'admin1');
    expect(summary).toEqual({ originalId: fx.origId, migrated: { progress: 0, bookmarks: 0, shelf: 0, history: 0, prefs: 0, highlights: 0, mind_nodes: 0 }, warnings: [] });

    expect(book(fx.origId)).toMatchObject({ status: 'normal', duplicate_of: null, title: '青牛记' });
    expect(book(fx.orgId)).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) AS n FROM txt_organize_chapter_map WHERE book_id = ?').get(fx.orgId)).toEqual({ n: 0 });
    expect(fs.existsSync(fx.orgFile)).toBe(false);
    expect(fs.existsSync(fx.coverFile)).toBe(false);
    expect(fs.readFileSync(fx.src).equals(before)).toBe(true);
    expect(fs.statSync(fx.src).mtimeMs).toBe(mtime);
    expect(job(fx.jobId)).toMatchObject({ status: 'restored' });

    const audit = db.prepare("SELECT * FROM audit_log WHERE action = 'organize_restore'").all() as Array<Record<string, unknown>>;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ user_id: 'admin1', resource_id: fx.orgId });
    expect(JSON.parse(audit[0].details as string)).toMatchObject({ original_book_id: fx.origId, job_id: fx.jobId });
  });

  it('migrates progress back to same paragraph', async () => {
    const original = [['u1', 3, 5, 0.4], ['u2', 2, 1, 0], ['u3', 1, 1, 0.25]];
    const fx = await makeAdopted(f => {
      const ins = db.prepare(
        `INSERT INTO reading_progress (id, user_id, book_id, chapter_index, chapter_title, scroll_top, paragraph_index, paragraph_offset, updated_at)
         VALUES (?, ?, ?, ?, 't', 300, ?, ?, '2026-11-20 10:00:00')`
      );
      for (const [u, c, p, o] of original) ins.run(`p-${u}`, u, f.origId, c, p, o);
    });
    // 采纳后进度确实已在整理版上
    expect(rowsOf('reading_progress', fx.orgId)).toHaveLength(3);

    const summary = await restoreOriginal(db, fx.orgId, 'admin1');
    expect(summary.migrated.progress).toBe(3);
    const rows = rowsOf('reading_progress', fx.origId);
    expect(rows.map(r => [r.user_id, r.chapter_index, r.paragraph_index, r.paragraph_offset])).toEqual(original);
    expect(rows.every(r => r.scroll_top === 0)).toBe(true);
    // 章节标题取原书目录
    expect(rows[0].chapter_title).toBe(fx.payload.original.toc[3].title);
  });

  it('migrates bookmarks shelf history prefs', async () => {
    const fx = await makeAdopted(f => {
      const bm = db.prepare('INSERT INTO bookmarks (id, user_id, book_id, chapter_index, scroll_top, note) VALUES (?, ?, ?, ?, ?, ?)');
      bm.run('bm1', 'u1', f.origId, 1, 300, '一');
      bm.run('bm2', 'u2', f.origId, 3, 120, '二');
      for (const u of ['u1', 'u2']) {
        db.prepare("INSERT INTO shelf (id, user_id, book_id, added_at, last_read_at) VALUES (?, ?, ?, '2026-11-01 00:00:00', '2026-11-20 10:00:00')")
          .run(`s-${u}`, u, f.origId);
        db.prepare("INSERT INTO reading_history (user_id, book_id, opened_at) VALUES (?, ?, '2026-11-20 10:00:00')").run(u, f.origId);
        db.prepare('INSERT INTO reader_book_prefs (user_id, book_id, toc_chapters_only) VALUES (?, ?, 1)').run(u, f.origId);
      }
    });
    const mapper = await PositionMapper.create(fx.src, fx.orgId, db);
    const orgBookmarks = rowsOf('bookmarks', fx.orgId, 'id');
    const expectedChapters = orgBookmarks.map(b => mapper.mapChapterBack(b.chapter_index as number));

    // 采纳后的新数据：u1 在整理版上新加了书签；u2 之后在原书上（隐藏期间不可能，这里模拟两边都有）有更新的书架 / 历史；
    // u2 原书上已有「只看章节」设置 → 保留原书的；u3 只在整理版上有
    db.prepare("INSERT INTO bookmarks (id, user_id, book_id, chapter_index, scroll_top, note) VALUES ('bm3', 'u1', ?, 3, 50, '新')").run(fx.orgId);
    db.prepare("INSERT INTO shelf (id, user_id, book_id, added_at, last_read_at) VALUES ('s-u2-orig', 'u2', ?, '2026-11-01 00:00:00', '2026-11-29 10:00:00')").run(fx.origId);
    db.prepare("INSERT INTO reading_history (user_id, book_id, opened_at) VALUES ('u2', ?, '2026-11-29 10:00:00')").run(fx.origId);
    db.prepare('UPDATE reader_book_prefs SET toc_chapters_only = 1 WHERE book_id = ?').run(fx.orgId);
    db.prepare("INSERT INTO reader_book_prefs (user_id, book_id, toc_chapters_only) VALUES ('u2', ?, 0)").run(fx.origId);
    db.prepare("INSERT INTO reader_book_prefs (user_id, book_id, toc_chapters_only) VALUES ('u3', ?, 1)").run(fx.orgId);

    const summary = await restoreOriginal(db, fx.orgId, 'admin1');
    expect(summary.migrated).toEqual({ progress: 0, bookmarks: 3, shelf: 1, history: 1, prefs: 2, highlights: 0, mind_nodes: 0 });

    expect(rowsOf('bookmarks', fx.origId, 'id').map(r => [r.id, r.user_id, r.chapter_index, r.scroll_top, r.note])).toEqual([
      ['bm1', 'u1', expectedChapters[0], 0, '一'],
      ['bm2', 'u2', expectedChapters[1], 0, '二'],
      ['bm3', 'u1', mapper.mapChapterBack(3), 0, '新'],
    ]);
    expect(rowsOf('shelf', fx.origId).map(r => [r.id, r.user_id])).toEqual([['s-u1', 'u1'], ['s-u2-orig', 'u2']]);
    expect(rowsOf('reading_history', fx.origId).map(r => [r.user_id, r.opened_at])).toEqual([
      ['u1', '2026-11-20 10:00:00'], ['u2', '2026-11-29 10:00:00'],
    ]);
    expect(rowsOf('reader_book_prefs', fx.origId).map(r => [r.user_id, r.toc_chapters_only])).toEqual([['u1', 1], ['u2', 0], ['u3', 1]]);
    for (const t of ['bookmarks', 'shelf', 'reading_history', 'reader_book_prefs', 'reading_progress']) expect(rowsOf(t, fx.orgId)).toEqual([]);
  });

  it('keeps the newer progress when both books have one', async () => {
    const fx = await makeAdopted(f => {
      db.prepare(
        `INSERT INTO reading_progress (id, user_id, book_id, chapter_index, paragraph_index, paragraph_offset, updated_at)
         VALUES ('p-old', 'u1', ?, 3, 5, 0, '2026-11-20 10:00:00')`
      ).run(f.origId);
    });
    db.prepare(
      `INSERT INTO reading_progress (id, user_id, book_id, chapter_index, paragraph_index, paragraph_offset, updated_at)
       VALUES ('p-orig-newer', 'u1', ?, 1, 1, 0, '2026-11-29 10:00:00')`
    ).run(fx.origId);
    const summary = await restoreOriginal(db, fx.orgId, 'admin1');
    expect(summary.migrated.progress).toBe(0);
    expect(rowsOf('reading_progress', fx.origId).map(r => [r.id, r.chapter_index, r.paragraph_index])).toEqual([['p-orig-newer', 1, 1]]);
  });

  it('copies book metadata and AI metadata back to original', async () => {
    const fx = await makeAdopted(f => {
      db.prepare("UPDATE books SET tags = '[\"旧\"]', rating = 2, is_finished = 0 WHERE id = ?").run(f.origId);
      db.prepare("INSERT INTO book_ai_metadata (book_id, recommended_tags, similar_works, generated_by) VALUES (?, '[\"仙侠\"]', '[]', 'deepseek')").run(f.origId);
    });
    // 采纳后管理员在整理版上改了书目信息、重新生成了 AI 书目信息
    db.prepare("UPDATE books SET tags = '[\"新\"]', rating = 5, is_finished = 1 WHERE id = ?").run(fx.orgId);
    db.prepare("UPDATE book_ai_metadata SET recommended_tags = '[\"玄幻\"]', generated_by = 'minmax' WHERE book_id = ?").run(fx.orgId);

    await restoreOriginal(db, fx.orgId, 'admin1');
    expect(book(fx.origId)).toMatchObject({ tags: '["新"]', rating: 5, is_finished: 1, title: '青牛记', status: 'normal' });
    expect(rowsOf('book_ai_metadata', fx.origId, 'book_id')).toEqual([expect.objectContaining({ recommended_tags: '["玄幻"]', generated_by: 'minmax' })]);
    expect(rowsOf('book_ai_metadata', fx.orgId, 'book_id')).toEqual([]);
  });

  it('copies title author summary category back but not cover_url', async () => {
    const fx = await makeAdopted();
    const cover = book(fx.origId)!.cover_url;
    db.prepare("UPDATE books SET title = '青牛记（修订）', author = '新作者', summary = '新简介', category = '新分类', cover_url = '/covers/changed.jpg' WHERE id = ?").run(fx.orgId);
    await restoreOriginal(db, fx.orgId, 'admin1');
    expect(book(fx.origId)).toMatchObject({ title: '青牛记（修订）', author: '新作者', summary: '新简介', category: '新分类', cover_url: cover });
  });

  it('keeps original AI metadata when organized has none', async () => {
    const fx = await makeAdopted(f => {
      db.prepare("INSERT INTO book_ai_metadata (book_id, recommended_tags, similar_works, generated_by) VALUES (?, '[\"仙侠\"]', '[]', 'deepseek')").run(f.origId);
    });
    db.prepare('DELETE FROM book_ai_metadata WHERE book_id = ?').run(fx.orgId);
    await restoreOriginal(db, fx.orgId, 'admin1');
    expect(rowsOf('book_ai_metadata', fx.origId, 'book_id')).toEqual([expect.objectContaining({ recommended_tags: '["仙侠"]' })]);
  });

  it('repoints other duplicates to original', async () => {
    const fx = await makeAdopted();
    db.prepare("INSERT INTO books (id, title, file_path, file_format, status, duplicate_of) VALUES ('dup', '青牛记', '/x/dup.txt', 'txt', 'duplicate', ?)")
      .run(fx.orgId);
    await restoreOriginal(db, fx.orgId, 'admin1');
    expect(book('dup')).toMatchObject({ status: 'duplicate', duplicate_of: fx.origId });
  });

  it('restores with proportional mapping when source changed', async () => {
    const fx = await makeAdopted(f => {
      db.prepare(
        `INSERT INTO reading_progress (id, user_id, book_id, chapter_index, paragraph_index, paragraph_offset, updated_at)
         VALUES ('p1', 'u1', ?, 3, 5, 0.4, '2026-11-20 10:00:00')`
      ).run(f.origId);
    });
    const orgPos = rowsOf('reading_progress', fx.orgId)[0];
    const t = new Date(Date.now() + 60_000);
    fs.utimesSync(fx.src, t, t);

    const mapper = await PositionMapper.create(fx.src, fx.orgId, db, { forceProportional: true });
    const expected = await mapper.mapProgressBack({
      chapterIndex: orgPos.chapter_index as number, paragraphIndex: orgPos.paragraph_index as number, paragraphOffset: 0,
    });
    expect(expected.paragraphIndex).toBe(0);

    const summary = await restoreOriginal(db, fx.orgId, 'admin1');
    expect(summary.migrated.progress).toBe(1);
    expect(rowsOf('reading_progress', fx.origId).map(r => [r.chapter_index, r.paragraph_index])).toEqual([[expected.chapterIndex, 0]]);
    expect(book(fx.origId)).toMatchObject({ status: 'normal' });
  });

  it('migrates highlights and mind nodes back：采纳再恢复，划线回到同一段原文、导图节点跟着划线', async () => {
    const fx = await makeOrganized();
    await addStudyData(fx);
    const original = [rowsOf('highlights', fx.origId, 'id'), rowsOf('mind_nodes', fx.origId, 'id')];
    await applyOrganizeDecision({ payload: fx.payload }, 'keep_new_hide_old', 'admin1', db);
    expect(rowsOf('highlights', fx.orgId)).toHaveLength(2);
    expect(rowsOf('mind_nodes', fx.orgId)).toHaveLength(2);

    const summary = await restoreOriginal(db, fx.orgId, 'admin1');
    expect(summary.migrated).toMatchObject({ highlights: 2, mind_nodes: 2 });
    expect(summary.warnings).toEqual([]);
    // 往返之后与采纳前完全一致（章节、起止偏移、原文、批注、更新时间；导图节点的章节、所挂划线、出处）
    expect([rowsOf('highlights', fx.origId, 'id'), rowsOf('mind_nodes', fx.origId, 'id')]).toEqual(original);
    for (const h of original[0]) {
      expect((await originalText(fx.src, h.chapter_index as number)).slice(h.start_offset as number, h.end_offset as number)).toBe(h.text);
    }
    expect(rowsOf('highlights', fx.orgId)).toEqual([]);
    expect(rowsOf('mind_nodes', fx.orgId)).toEqual([]);
  });

  it('maps mind node source paragraph back：采纳后在整理版上新建的划线 / 导图节点也迁回', async () => {
    const fx = await makeAdoptedWithStudy();
    // 整理版第三章第 5 段（c4）上新划的线、新建的带出处节点（挂在它下面）和不挂划线的带出处节点
    const org3 = await organizedText(fx.orgFile, 3);
    db.prepare(
      `INSERT INTO highlights (id, user_id, book_id, chapter_index, start_offset, end_offset, text, note)
       VALUES ('h3', 'u2', ?, 3, ?, ?, 'c5', '新批注')`
    ).run(fx.orgId, org3.indexOf('c5'), org3.indexOf('c5') + 2);
    const node = db.prepare(
      `INSERT INTO mind_nodes (id, user_id, book_id, parent_id, chapter_index, highlight_id, label, kind, source_chapter, source_paragraph)
       VALUES (?, 'u2', ?, NULL, ?, ?, ?, ?, ?, ?)`
    );
    node.run('n3', fx.orgId, 3, 'h3', 'c5', 'highlight', 3, 5);
    node.run('n4', fx.orgId, 2, null, '自建二', 'custom', 2, 3);

    const mapper = await PositionMapper.create(fx.src, fx.orgId, db);
    const n3Source = await mapper.mapProgressBack({ chapterIndex: 3, paragraphIndex: 5, paragraphOffset: 0 });
    // 整理版第二章第 3 段（b3）→ 原书「第七章」第 1 段
    expect(await mapper.mapProgressBack({ chapterIndex: 2, paragraphIndex: 3, paragraphOffset: 0 }))
      .toEqual({ chapterIndex: 2, paragraphIndex: 1, paragraphOffset: 0 });

    const summary = await restoreOriginal(db, fx.orgId, 'admin1');
    expect(summary.migrated).toMatchObject({ highlights: 3, mind_nodes: 4 });
    const h3 = db.prepare("SELECT * FROM highlights WHERE id = 'h3'").get() as Record<string, unknown>;
    expect(h3).toMatchObject({ book_id: fx.origId, chapter_index: 3, text: 'c5', note: '新批注' });
    expect((await originalText(fx.src, 3)).slice(h3.start_offset as number, h3.end_offset as number)).toBe('c5');
    expect(rowsOf('mind_nodes', fx.origId, 'id').map(n => [n.id, n.chapter_index, n.highlight_id, n.source_chapter, n.source_paragraph])).toEqual([
      ['n1', 3, 'h1', 2, 1],
      ['n2', 1, null, null, null],
      ['n3', 3, 'h3', n3Source.chapterIndex, n3Source.paragraphIndex],
      ['n4', mapper.mapChapterBack(2), null, 2, 1],
    ]);
  });

  it('keeps unlocated highlight with warning：原书里找不到原文的划线保留在换算章节并记警告', async () => {
    const fx = await makeAdoptedWithStudy();
    db.prepare(
      `INSERT INTO highlights (id, user_id, book_id, chapter_index, start_offset, end_offset, text, note)
       VALUES ('h-lost', 'u1', ?, 3, 5, 10, '不存在的话', '找不到也要留着')`
    ).run(fx.orgId);
    const summary = await restoreOriginal(db, fx.orgId, 'admin1');
    expect(summary.migrated).toMatchObject({ highlights: 3, mind_nodes: 2 });
    expect(summary.warnings).toEqual(['1 条划线在原书中没找到原文位置，已保留在对应章节（批注不受影响）']);
    expect(db.prepare("SELECT book_id, chapter_index, end_offset - start_offset AS len, note FROM highlights WHERE id = 'h-lost'").get())
      .toEqual({ book_id: fx.origId, chapter_index: 3, len: 5, note: '找不到也要留着' });
  });

  it('migrates highlights back with proportional mapping when source changed', async () => {
    const fx = await makeAdoptedWithStudy();
    const t = new Date(Date.now() + 60_000);
    fs.utimesSync(fx.src, t, t);
    const mapper = await PositionMapper.create(fx.src, fx.orgId, db, { forceProportional: true });

    const summary = await restoreOriginal(db, fx.orgId, 'admin1');
    expect(summary.migrated).toMatchObject({ highlights: 2, mind_nodes: 2 });
    expect(summary.warnings).toEqual([]);
    const hls = rowsOf('highlights', fx.origId, 'id');
    expect(hls.map(h => [h.id, h.chapter_index, h.text])).toEqual([['h1', mapper.mapChapterBack(3), 'c4'], ['h2', mapper.mapChapterBack(2), 'b3']]);
    for (const h of hls) {
      expect((await originalText(fx.src, h.chapter_index as number)).slice(h.start_offset as number, h.end_offset as number)).toBe(h.text);
    }
    // 比例换算：出处只换章、段落回到 0
    expect(rowsOf('mind_nodes', fx.origId, 'id').map(n => [n.id, n.chapter_index, n.source_chapter, n.source_paragraph])).toEqual([
      ['n1', mapper.mapChapterBack(3), mapper.mapChapterBack(2), 0],
      ['n2', mapper.mapChapterBack(2), null, null],
    ]);
  });

  it('restored job does not block new organize', async () => {
    const fx = await makeAdopted();
    await restoreOriginal(db, fx.orgId, 'admin1');
    expect(getActiveOrganizeJob(fx.origId, db)).toBeNull();
    const created = requestOrganize(fx.origId, { userId: 'admin1', role: 'admin' }, db);
    // 立刻删掉，worker 在下一轮事件循环里取不到任务
    db.prepare('DELETE FROM txt_organize_jobs WHERE id = ?').run(created.id);
    expect(created.id).not.toBe(fx.jobId);
    expect(created.status).toBe('pending');
  });

  it('throws RestoreError and changes nothing when state changes during mapping', async () => {
    const fx = await makeAdopted(f => {
      db.prepare(
        `INSERT INTO reading_progress (id, user_id, book_id, chapter_index, paragraph_index, paragraph_offset, updated_at)
         VALUES ('p1', 'u1', ?, 3, 5, 0, '2026-11-20 10:00:00')`
      ).run(f.origId);
    });
    const snapshot = () => ({
      books: db.prepare('SELECT * FROM books ORDER BY id').all(),
      progress: db.prepare('SELECT * FROM reading_progress ORDER BY id').all(),
      map: db.prepare('SELECT * FROM txt_organize_chapter_map ORDER BY chapter_index').all(),
      jobs: db.prepare('SELECT * FROM txt_organize_jobs').all(),
      audit: db.prepare("SELECT * FROM audit_log WHERE action = 'organize_restore'").all(),
    });
    let before: ReturnType<typeof snapshot> | undefined;
    const realCreate = PositionMapper.create.bind(PositionMapper);
    const spy = jest.spyOn(PositionMapper, 'create').mockImplementation(async (...args) => {
      const mapper = await realCreate(...args);
      // 换算期间原书被别的操作改回正常书（不再是整理版的隐藏副本）
      db.prepare("UPDATE books SET status = 'normal', duplicate_of = NULL WHERE id = ?").run(fx.origId);
      before = snapshot();
      return mapper;
    });
    try {
      await expect(restoreOriginal(db, fx.orgId, 'admin1'))
        .rejects.toMatchObject({ name: 'RestoreError', message: expect.stringContaining('原书记录已不存在') });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    // 事务内的复核拦下：换算之后数据库没有任何改动，整理版文件和封面都还在
    expect(before).toBeDefined();
    expect(snapshot()).toEqual(before);
    expect(rowsOf('reading_progress', fx.orgId)).toHaveLength(1);
    expect(job(fx.jobId)).toMatchObject({ status: 'done' });
    expect(fs.existsSync(fx.orgFile)).toBe(true);
    expect(fs.existsSync(fx.coverFile)).toBe(true);
  });

  it('throws RestoreError and changes nothing when unavailable', async () => {
    const fx = await makeAdopted(f => {
      db.prepare(
        `INSERT INTO reading_progress (id, user_id, book_id, chapter_index, paragraph_index, paragraph_offset, updated_at)
         VALUES ('p1', 'u1', ?, 3, 5, 0, '2026-11-20 10:00:00')`
      ).run(f.origId);
    });
    fs.renameSync(fx.src, fx.src + '.bak');
    const snapshot = () => ({
      books: db.prepare('SELECT * FROM books ORDER BY id').all(),
      progress: db.prepare('SELECT * FROM reading_progress ORDER BY id').all(),
      map: db.prepare('SELECT * FROM txt_organize_chapter_map ORDER BY chapter_index').all(),
      jobs: db.prepare('SELECT * FROM txt_organize_jobs').all(),
      audit: db.prepare("SELECT * FROM audit_log WHERE action = 'organize_restore'").all(),
    });
    const before = snapshot();
    await expect(restoreOriginal(db, fx.orgId, 'admin1')).rejects.toBeInstanceOf(RestoreError);
    await expect(restoreOriginal(db, fx.orgId, 'admin1')).rejects.toMatchObject({ message: '原书文件已不存在' });
    await expect(restoreOriginal(db, fx.origId, 'admin1')).rejects.toMatchObject({ message: '这本书不是整理版' });
    expect(snapshot()).toEqual(before);
    expect(fs.existsSync(fx.orgFile)).toBe(true);
    expect(fs.existsSync(fx.coverFile)).toBe(true);
  });
});
