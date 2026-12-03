import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { randomUUID as uuidv4 } from 'crypto';
import os from 'os';
import { applyBatch } from '../../src/services/batch-applier';
import { computeFingerprint } from '../../src/utils/fingerprint';
import { HEALTH_CHECK_VERSION } from '../../src/services/book-health';
import { _setDbForTesting } from '../../src/services/manual-override';

let db: Database.Database;
const TEST_DB = path.join(__dirname, '__test-batch-applier.db');

function setup(): void {
  if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  db = new Database(TEST_DB);
  db.exec(`
    CREATE TABLE books (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT, file_path TEXT NOT NULL,
      file_format TEXT NOT NULL, file_size INTEGER, status TEXT DEFAULT 'normal',
      duplicate_of TEXT, series_id TEXT, chapter_count INTEGER, fingerprint TEXT,
      first_chapter_hash TEXT, encoding_detected TEXT, manually_edited_fields TEXT,
      imported_at DATETIME DEFAULT CURRENT_TIMESTAMP, is_finished INTEGER DEFAULT 0,
      file_mtime REAL, fingerprint_version INTEGER, health_check_version INTEGER, damage_reason TEXT, toc_suspect TEXT, toc_check_version INTEGER
    );
    CREATE TABLE scan_skipped_files (file_path TEXT PRIMARY KEY, file_size INTEGER NOT NULL, file_mtime REAL, skipped_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE series (id TEXT PRIMARY KEY, name TEXT NOT NULL, summary TEXT, cover_url TEXT, author TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE scan_batches (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', summary_counts TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, applied_at DATETIME, applied_by TEXT, apply_summary TEXT, part_index INTEGER, part_count INTEGER);
    CREATE TABLE scan_batch_items (id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL, admin_decision TEXT, admin_payload TEXT, reviewed_at DATETIME, reviewed_by TEXT);
    CREATE TABLE manual_overrides (id TEXT PRIMARY KEY, type TEXT NOT NULL, book_id_a TEXT, book_id_b TEXT, series_id TEXT, created_by TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  `);
  _setDbForTesting(db);
}

beforeEach(setup);
afterEach(() => {
  db?.close();
  if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
});

function makeBatch(items: Array<{ type: string; payload: unknown; decision?: string }>): string {
  const batchId = uuidv4();
  db.prepare(`INSERT INTO scan_batches (id, task_id, status) VALUES (?, ?, 'pending')`).run(batchId, uuidv4());
  const ins = db.prepare(`INSERT INTO scan_batch_items (id, batch_id, type, payload, admin_decision) VALUES (?, ?, ?, ?, ?)`);
  for (const it of items) ins.run(uuidv4(), batchId, it.type, JSON.stringify(it.payload), it.decision ?? null);
  return batchId;
}

describe('applyBatch', () => {
  it('inserts new books', () => {
    const batchId = makeBatch([
      { type: 'new', payload: { file_path: '/a', title: '三体', file_format: 'txt', file_size: 100, fingerprint: 'f1', status: 'normal' } },
    ]);
    const result = applyBatch(batchId, 'admin1', db);
    expect(result.inserted).toBe(1);
    const row = db.prepare('SELECT * FROM books WHERE file_path = ?').get('/a') as { title: string; fingerprint: string };
    expect(row.title).toBe('三体');
    expect(row.fingerprint).toBe('f1');
  });

  it('inserts canonical + duplicate books with duplicate_of link', () => {
    const batchId = makeBatch([
      {
        type: 'duplicate_group',
        payload: {
          canonical_file_path: '/x',
          members: [
            { file_path: '/x', fingerprint: 'f' },
            { file_path: '/y', fingerprint: 'f' },
          ],
        },
      },
    ]);
    applyBatch(batchId, 'admin1', db);
    const canonical = db.prepare("SELECT * FROM books WHERE file_path = '/x'").get() as { id: string; status: string; duplicate_of: string | null };
    const dup = db.prepare("SELECT * FROM books WHERE file_path = '/y'").get() as { status: string; duplicate_of: string };
    expect(canonical.status).toBe('normal');
    expect(canonical.duplicate_of).toBeNull();
    expect(dup.status).toBe('duplicate');
    expect(dup.duplicate_of).toBe(canonical.id);
  });

  it('creates series and assigns series_id to members', () => {
    const batchId = makeBatch([
      { type: 'new', payload: { file_path: '/s1', title: '女生宿舍1', file_format: 'txt', file_size: 100, fingerprint: 'fs1', status: 'normal' } },
      { type: 'new', payload: { file_path: '/s2', title: '女生宿舍2', file_format: 'txt', file_size: 100, fingerprint: 'fs2', status: 'normal' } },
      {
        type: 'series',
        payload: {
          series_name: '女生宿舍',
          author: 'X',
          members: [{ file_path: '/s1', sequence: 1 }, { file_path: '/s2', sequence: 2 }],
          source: 'regex',
        },
      },
    ]);
    applyBatch(batchId, 'admin1', db);
    const series = db.prepare("SELECT * FROM series WHERE name = '女生宿舍'").get() as { id: string };
    expect(series).toBeTruthy();
    const s1 = db.prepare("SELECT * FROM books WHERE file_path = '/s1'").get() as { series_id: string };
    expect(s1.series_id).toBe(series.id);
  });

  it('garbled items INSERT a placeholder row with status=garbled when none exists', () => {
    const batchId = makeBatch([
      { type: 'garbled', payload: { file_path: '/g', reason: 'random bytes' } },
    ]);
    applyBatch(batchId, 'admin1', db);
    const row = db.prepare("SELECT * FROM books WHERE file_path = '/g'").get() as { status: string };
    expect(row).toBeTruthy();
    expect(row.status).toBe('garbled');
  });

  it('garbled items UPDATE an existing book row to status=garbled', () => {
    db.prepare(`INSERT INTO books (id, title, file_path, file_format, file_size, status) VALUES ('preexist', 'old', '/g', 'txt', 50, 'normal')`).run();
    const batchId = makeBatch([
      { type: 'garbled', payload: { file_path: '/g', reason: 'random bytes' } },
    ]);
    applyBatch(batchId, 'admin1', db);
    const row = db.prepare("SELECT * FROM books WHERE file_path = '/g'").get() as { status: string };
    expect(row.status).toBe('garbled');
  });

  it('marks batch as applied and sets applied_by', () => {
    const batchId = makeBatch([
      { type: 'new', payload: { file_path: '/a', title: 'x', file_format: 'txt', file_size: 1, status: 'normal' } },
    ]);
    applyBatch(batchId, 'admin1', db);
    const batch = db.prepare('SELECT * FROM scan_batches WHERE id = ?').get(batchId) as { status: string; applied_by: string; applied_at: string };
    expect(batch.status).toBe('applied');
    expect(batch.applied_by).toBe('admin1');
    expect(batch.applied_at).toBeTruthy();
  });

  it('new 书 INSERT 写入 author；UPDATE 不覆盖已有 author', () => {
    // Case 1: fresh file_path with author → INSERT should write it
    const batchId1 = makeBatch([
      { type: 'new', payload: { file_path: '/author-test', title: '书名', file_format: 'txt', file_size: 100, status: 'normal', author: 'A' } },
    ]);
    applyBatch(batchId1, 'admin1', db);
    const row1 = db.prepare('SELECT author FROM books WHERE file_path = ?').get('/author-test') as { author: string };
    expect(row1.author).toBe('A');

    // Case 2: existing book with author='旧' → UPDATE with author='新' should preserve '旧'
    db.prepare(`INSERT INTO books (id, title, file_path, file_format, file_size, status, author) VALUES ('pre1', '旧书', '/author-preserve', 'txt', 50, 'normal', '旧')`).run();
    const batchId2 = makeBatch([
      { type: 'new', payload: { file_path: '/author-preserve', title: '旧书', file_format: 'txt', file_size: 50, status: 'normal', author: '新' } },
    ]);
    applyBatch(batchId2, 'admin1', db);
    const row2 = db.prepare('SELECT author FROM books WHERE file_path = ?').get('/author-preserve') as { author: string };
    expect(row2.author).toBe('旧');
  });

  it('同路径重新导入（UPDATE）清掉 toc_suspect 与 toc_check_version', () => {
    db.prepare(`INSERT INTO books (id, title, file_path, file_format, file_size, status, toc_suspect, toc_check_version) VALUES ('toc1', '书', '/toc-reset', 'txt', 50, 'normal', '只切出 3 章', 1)`).run();
    const batchId = makeBatch([
      { type: 'new', payload: { file_path: '/toc-reset', title: '书', file_format: 'txt', file_size: 80, status: 'normal' } },
    ]);
    applyBatch(batchId, 'admin1', db);
    const row = db.prepare('SELECT toc_suspect, toc_check_version FROM books WHERE file_path = ?').get('/toc-reset') as { toc_suspect: string | null; toc_check_version: number | null };
    expect(row.toc_suspect).toBeNull();
    expect(row.toc_check_version).toBeNull();
  });

  it('records manual_overrides for rejected duplicate members', () => {
    const batchId = makeBatch([
      {
        type: 'duplicate_group',
        payload: {
          canonical_file_path: '/x',
          members: [
            { file_path: '/x', fingerprint: 'fx' },
            { file_path: '/y', fingerprint: 'fy' },
          ],
        },
      },
    ]);
    db.prepare(
      `UPDATE scan_batch_items SET admin_decision = 'modified', admin_payload = ? WHERE batch_id = ?`
    ).run(JSON.stringify({
      canonical_file_path: '/x',
      members: [{ file_path: '/x', fingerprint: 'fx' }],
      rejected_members: [{ file_path: '/y', fingerprint: 'fy' }],
    }), batchId);
    applyBatch(batchId, 'admin1', db);
    const y = db.prepare("SELECT * FROM books WHERE file_path = '/y'").get() as { status: string; duplicate_of: string | null };
    expect(y.status).toBe('normal');
    expect(y.duplicate_of).toBeNull();
    const ov = db.prepare("SELECT * FROM manual_overrides WHERE type = 'not_duplicate'").get();
    expect(ov).toBeTruthy();
  });
});

describe('applyBatch duplicate_of consistency', () => {
  it('clears a stale duplicate_of when a former duplicate is re-imported as a normal book', () => {
    db.prepare("INSERT INTO books (id, title, file_path, file_format, status) VALUES ('A', 'A', '/a', 'txt', 'normal')").run();
    db.prepare("INSERT INTO books (id, title, file_path, file_format, status, duplicate_of) VALUES ('B', 'B', '/b', 'txt', 'duplicate', 'A')").run();
    // B 内容变化后被重新扫描，不再属于任何重复组
    const batchId = makeBatch([
      { type: 'new', payload: { file_path: '/b', title: 'B', file_format: 'txt', file_size: 5, fingerprint: 'changed', status: 'normal' } },
    ]);
    applyBatch(batchId, 'admin1', db);
    const b = db.prepare("SELECT status, duplicate_of FROM books WHERE id = 'B'").get() as { status: string; duplicate_of: string | null };
    expect(b).toEqual({ status: 'normal', duplicate_of: null });
  });

  it('still marks the book as duplicate when the same batch regroups it', () => {
    db.prepare("INSERT INTO books (id, title, file_path, file_format, status) VALUES ('A', 'A', '/a', 'txt', 'normal')").run();
    db.prepare("INSERT INTO books (id, title, file_path, file_format, status, duplicate_of) VALUES ('B', 'B', '/b', 'txt', 'duplicate', 'A')").run();
    const batchId = makeBatch([
      { type: 'new', payload: { file_path: '/b', title: 'B', file_format: 'txt', file_size: 5, fingerprint: 'f', status: 'normal' } },
      { type: 'duplicate_group', payload: { canonical_file_path: '/a', members: [
        { file_path: '/a', fingerprint: 'f', decision_type: 'hard' },
        { file_path: '/b', fingerprint: 'f', decision_type: 'hard' },
      ] } },
    ]);
    applyBatch(batchId, 'admin1', db);
    const b = db.prepare("SELECT status, duplicate_of FROM books WHERE id = 'B'").get() as { status: string; duplicate_of: string | null };
    expect(b).toEqual({ status: 'duplicate', duplicate_of: 'A' });
  });
});

describe('applyBatch remembers "not duplicate" decisions', () => {
  const group = {
    canonical_file_path: '/a',
    members: [
      { file_path: '/a', fingerprint: 'f', decision_type: 'hard' },
      { file_path: '/b', fingerprint: 'f', decision_type: 'hard' },
      { file_path: '/c', fingerprint: 'f', decision_type: 'hard' },
    ],
  };
  const seed = () => {
    for (const id of ['A', 'B', 'C']) {
      db.prepare("INSERT INTO books (id, title, file_path, file_format, status) VALUES (?, ?, ?, 'txt', 'normal')").run(id, id, '/' + id.toLowerCase());
    }
  };
  const pairs = () => (db.prepare("SELECT book_id_a a, book_id_b b FROM manual_overrides WHERE type = 'not_duplicate'").all() as Array<{ a: string; b: string }>)
    .map(r => [r.a, r.b].sort().join('|')).sort();

  it('records every member pair when the whole group is rejected', () => {
    seed();
    const batchId = makeBatch([{ type: 'duplicate_group', payload: group }]);
    db.prepare("UPDATE scan_batch_items SET admin_decision = 'reject' WHERE batch_id = ?").run(batchId);
    applyBatch(batchId, 'admin1', db);
    expect(pairs()).toEqual(['A|B', 'A|C', 'B|C']);
    expect(db.prepare("SELECT COUNT(*) c FROM books WHERE status = 'normal'").get()).toEqual({ c: 3 });
  });

  it('records a rejected member against every other member', () => {
    seed();
    const batchId = makeBatch([{ type: 'duplicate_group', payload: {
      canonical_file_path: '/a',
      members: group.members.slice(0, 2),
      rejected_members: [{ file_path: '/c', fingerprint: 'f' }],
    } }]);
    applyBatch(batchId, 'admin1', db);
    expect(pairs()).toEqual(['A|C', 'B|C']);
  });

  it('does not create duplicate override rows when the same decision is applied again', () => {
    seed();
    for (let i = 0; i < 2; i++) {
      const batchId = makeBatch([{ type: 'duplicate_group', payload: group }]);
      db.prepare("UPDATE scan_batch_items SET admin_decision = 'reject' WHERE batch_id = ?").run(batchId);
      applyBatch(batchId, 'admin1', db);
    }
    expect(pairs()).toEqual(['A|B', 'A|C', 'B|C']);
  });
});

describe('applyBatch 损坏 EPUB', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'applier-damaged-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const damagedItem = (file: string, decision?: string) => ({
    type: 'damaged', decision,
    payload: { file_path: file, file_size: 1234, file_mtime: 1700000000123.25, reason: '文件不完整（可能下载或复制中断）' },
  });
  const skipRow = (file: string) => db.prepare('SELECT file_size, file_mtime FROM scan_skipped_files WHERE file_path = ?').get(file);
  const bookByPath = (file: string) => db.prepare('SELECT * FROM books WHERE file_path = ?').get(file) as any;

  it('有未决定的 damaged 项 → 抛错，批次仍是 pending', () => {
    const batchId = makeBatch([damagedItem('/x.epub')]);
    expect(() => applyBatch(batchId, 'admin1', db)).toThrow('请先为每本损坏的书选择导入或跳过');
    expect((db.prepare('SELECT status FROM scan_batches WHERE id = ?').get(batchId) as any).status).toBe('pending');
  });

  it('accept → 以 damaged 状态入库，写原因、大小、修改时间、指纹与检查版本，并清掉跳过记录', async () => {
    const file = path.join(dir, '坏书 作者：张三.epub');
    fs.writeFileSync(file, 'PK broken zip bytes');
    db.prepare('INSERT INTO scan_skipped_files (file_path, file_size, file_mtime) VALUES (?, 1, 1)').run(file);
    const batchId = makeBatch([damagedItem(file, 'accept')]);
    const result = applyBatch(batchId, 'admin1', db);
    expect(result.damaged_imported).toBe(1);
    expect(result.errors).toEqual([]);
    const row = bookByPath(file);
    expect(row).toMatchObject({
      status: 'damaged', damage_reason: '文件不完整（可能下载或复制中断）', file_size: 1234,
      file_mtime: 1700000000123.25, file_format: 'epub', title: '坏书 作者：张三', author: '张三',
      fingerprint_version: 2, health_check_version: HEALTH_CHECK_VERSION,
    });
    expect(row.fingerprint).toBe((await computeFingerprint(file, 'epub')).fingerprint);
    expect(skipRow(file)).toBeUndefined();
  });

  it('accept 时文件已不在 → 仍入库，指纹为空，不报错', () => {
    const batchId = makeBatch([damagedItem('/gone/坏书.epub', 'accept')]);
    const result = applyBatch(batchId, 'admin1', db);
    expect(result.errors).toEqual([]);
    expect(bookByPath('/gone/坏书.epub')).toMatchObject({ status: 'damaged', fingerprint: null, author: null });
  });

  it('accept 且书库已有同路径的书 → 按路径更新为 damaged', () => {
    db.prepare("INSERT INTO books (id, title, file_path, file_format, file_size, status) VALUES ('b1', '原书', '/x.epub', 'epub', 1, 'normal')").run();
    applyBatch(makeBatch([damagedItem('/x.epub', 'accept')]), 'admin1', db);
    expect(db.prepare('SELECT COUNT(*) AS c FROM books').get()).toEqual({ c: 1 });
    expect(bookByPath('/x.epub')).toMatchObject({ id: 'b1', status: 'damaged', file_size: 1234, health_check_version: HEALTH_CHECK_VERSION });
  });

  it('accept 且同路径的书是主书 → 指向它的重复书提升为 normal', () => {
    db.prepare("INSERT INTO books (id, title, file_path, file_format, file_size, status) VALUES ('b1', '原书', '/x.epub', 'epub', 1, 'normal')").run();
    db.prepare("INSERT INTO books (id, title, file_path, file_format, file_size, status, duplicate_of) VALUES ('b2', '副本', '/y.epub', 'epub', 1, 'duplicate', 'b1')").run();
    applyBatch(makeBatch([damagedItem('/x.epub', 'accept')]), 'admin1', db);
    expect(db.prepare('SELECT status, duplicate_of FROM books WHERE id = ?').get('b2')).toEqual({ status: 'normal', duplicate_of: null });
  });

  it('reject → 写跳过记录，书库无此书', () => {
    const result = applyBatch(makeBatch([damagedItem('/x.epub', 'reject')]), 'admin1', db);
    expect(result.damaged_skipped).toBe(1);
    expect(bookByPath('/x.epub')).toBeUndefined();
    expect(skipRow('/x.epub')).toEqual({ file_size: 1234, file_mtime: 1700000000123.25 });
  });

  it('new 项应用：写检查版本、清空 damage_reason，原 damaged 书回到 normal', () => {
    db.prepare("INSERT INTO books (id, title, file_path, file_format, file_size, status, damage_reason) VALUES ('b1', '书', '/x.epub', 'epub', 1, 'damaged', '解析超时')").run();
    applyBatch(makeBatch([
      { type: 'new', payload: { file_path: '/x.epub', title: '书', file_format: 'epub', file_size: 9, status: 'normal', health_check_version: 1 } },
      { type: 'new', payload: { file_path: '/y.epub', title: '书2', file_format: 'epub', file_size: 9, status: 'normal', health_check_version: 1 } },
    ]), 'admin1', db);
    expect(bookByPath('/x.epub')).toMatchObject({ status: 'normal', damage_reason: null, health_check_version: 1 });
    expect(bookByPath('/y.epub')).toMatchObject({ status: 'normal', damage_reason: null, health_check_version: 1 });
  });
});
