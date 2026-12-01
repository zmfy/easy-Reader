import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'opds-import-data-'));
const BOOKS = fs.mkdtempSync(path.join(os.tmpdir(), 'opds-import-books-'));
process.env.DATA_DIR = DATA;
process.env.BOOKS_DIR = BOOKS;

/* eslint-disable @typescript-eslint/no-var-requires */
const { getDb } = require('../../../src/db');
const {
  importOne, startImport, waitImportJob, getImportJob, matchCategory, cleanupPartialDownloads, ImportBusyError,
  ScanRunningError, isImportRunning,
} = require('../../../src/services/opds-client/import');
const { runScanTask } = require('../../../src/services/scan-walker');
const { createScanTask, finishScanTask } = require('../../../src/services/scan-task');
const { DEFAULT_CATEGORY_TREE } = require('../../../src/utils/category-tree');
/* eslint-enable @typescript-eslint/no-var-requires */
import type { OpdsSource } from '../../../src/services/opds-client/sources';
import type { ImportItem } from '../../../src/services/opds-client/import';

const FIX = path.join(__dirname, '../../fixtures');
const EPUB = fs.readFileSync(path.join(FIX, 'epub-tools/calibre.epub'));
const EPUB2 = fs.readFileSync(path.join(FIX, 'epub-tools/pandoc-epub3.epub'));
const TXT = fs.readFileSync(path.join(FIX, 'txt-tools/pandoc.txt'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

let server: http.Server;
let base: string;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const send = (type: string, body: Buffer) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
    switch (req.url) {
      case '/b/book.epub': return send('application/epub+zip', EPUB);
      case '/b/book2.epub': return send('application/epub+zip', EPUB2);
      case '/b/book.txt': return send('text/plain', TXT);
      case '/cover.png': return send('image/png', PNG);
      case '/b/err500': res.writeHead(500); res.end('boom'); return;
      case '/b/cut': // 写了一半就断开
        res.writeHead(200, { 'content-type': 'application/epub+zip', 'content-length': String(EPUB.length) });
        res.write(EPUB.subarray(0, 100));
        setTimeout(() => res.destroy(), 20);
        return;
      default: res.writeHead(404); res.end();
    }
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>(r => server.close(() => r()));
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.rmSync(BOOKS, { recursive: true, force: true });
});

const db = getDb();
let source: OpdsSource;
beforeEach(() => {
  db.exec('DELETE FROM books; DELETE FROM audit_log; DELETE FROM scan_batches; DELETE FROM scan_tasks; DELETE FROM settings WHERE key = \'category_tree\';');
  for (const f of fs.readdirSync(BOOKS)) fs.rmSync(path.join(BOOKS, f), { recursive: true, force: true });
  source = { id: 'src-1', name: '我的/库', url: `${base}/opds`, username: null, password: null, isLan: true } as unknown as OpdsSource;
});

const item = (over: Partial<ImportItem> = {}): ImportItem => ({
  title: '测试书', authors: ['张三', '李四'], summary: '一本书', categories: ['玄幻'],
  download: { href: `${base}/b/book.epub`, format: 'epub' }, ...over,
});
const srcDir = () => path.join(BOOKS, '外部书源', '我的库');
const listAll = (dir: string): string[] => (fs.existsSync(dir)
  ? fs.readdirSync(dir, { recursive: true }).map(String).sort() : []);

describe('importOne', () => {
  it('导入 EPUB：文件位置、书目字段、锁定字段、来源、指纹版本', async () => {
    const r = await importOne(db, source, item({ cover: `${base}/cover.png` }));
    expect(r.status).toBe('imported');
    const row = db.prepare('SELECT * FROM books WHERE id = ?').get(r.bookId);
    const file = path.join(srcDir(), '测试书 作者：张三、李四.epub');
    expect(row.file_path).toBe(file);
    expect(fs.existsSync(file)).toBe(true);
    expect(listAll(srcDir())).toEqual(['测试书 作者：张三、李四.epub']);
    const st = fs.statSync(file);
    expect(row).toMatchObject({
      title: '测试书', author: '张三、李四', summary: '一本书', category: '小说/网络小说/玄幻',
      file_format: 'epub', file_size: st.size, file_mtime: st.mtimeMs, status: 'normal',
      fingerprint_version: 2, health_check_version: 4,
      import_source_id: 'src-1', import_source_name: '我的/库',
    });
    expect(row.fingerprint).toBeTruthy();
    expect(row.encoding_detected).toBeTruthy();
    expect(JSON.parse(row.manually_edited_fields).sort()).toEqual(['author', 'summary', 'title']);
    expect(row.cover_url).toMatch(/^\/covers\//);
    expect(row.ai_fill_version).toBeNull();
  });

  it('导入后跑扫描不改这本书也不产生审核项', async () => {
    const a = await importOne(db, source, item({ categories: [] }));
    const b = await importOne(db, source, item({ title: '文本书', authors: [], summary: undefined, download: { href: `${base}/b/book.txt`, format: 'txt' } }));
    expect([a.status, b.status]).toEqual(['imported', 'imported']);
    const before = db.prepare('SELECT * FROM books ORDER BY id').all();
    const opts = { mode: 'review', ai_fill: false, full_rescan: false };
    const task = createScanTask('u', opts);
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    await runScanTask(task.id, opts);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('empty result, no batch created'));
    log.mockRestore();
    expect(db.prepare('SELECT * FROM books ORDER BY id').all()).toEqual(before);
    expect(db.prepare('SELECT COUNT(*) AS n FROM scan_batches').get().n).toBe(0);
    const txt = db.prepare('SELECT * FROM books WHERE id = ?').get(b.bookId);
    expect(txt.author).toBeNull();
    expect(JSON.parse(txt.manually_edited_fields)).toEqual(['title']);
  });

  it('指纹已在书库 → exists 且文件被删', async () => {
    const a = await importOne(db, source, item());
    const b = await importOne(db, source, item({ title: '别的名字' }));
    expect(b).toEqual({ title: '别的名字', status: 'exists', bookId: a.bookId });
    expect(listAll(srcDir())).toEqual(['测试书 作者：张三、李四.epub']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM books').get().n).toBe(1);
  });

  it('下载中途 500 → failed，无 .part、无 books 记录', async () => {
    const r = await importOne(db, source, item({ download: { href: `${base}/b/err500`, format: 'epub' } }));
    expect(r).toEqual({ title: '测试书', status: 'failed', reason: '书源返回错误（HTTP 500）' });
    const r2 = await importOne(db, source, item({ download: { href: `${base}/b/cut`, format: 'epub' } }));
    expect(r2.status).toBe('failed');
    expect(listAll(srcDir()).filter(f => !fs.statSync(path.join(srcDir(), f)).isDirectory())).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM books').get().n).toBe(0);
  });

  it('重名加 (2)', async () => {
    const a = await importOne(db, source, item({ authors: ['张三'] }));
    const b = await importOne(db, source, item({ authors: ['张三'], download: { href: `${base}/b/book2.epub`, format: 'epub' } }));
    expect([a.status, b.status]).toEqual(['imported', 'imported']);
    expect(listAll(srcDir())).toEqual(['测试书 作者：张三 (2).epub', '测试书 作者：张三.epub']);
    expect(db.prepare('SELECT file_path FROM books WHERE id = ?').get(b.bookId).file_path)
      .toBe(path.join(srcDir(), '测试书 作者：张三 (2).epub'));
  });
});

describe('importOne 文件名与目录', () => {
  it('超长中文书名 + 多作者：文件名按字节截断（含 .part 不超过 255 字节）', async () => {
    const longTitle = '长'.repeat(130);
    const authors = Array.from({ length: 10 }, (_, i) => `作者名字很长的人${i}号`);
    const r = await importOne(db, source, item({ title: longTitle, authors }));
    expect(r.status).toBe('imported');
    const file = db.prepare('SELECT file_path FROM books WHERE id = ?').get(r.bookId).file_path as string;
    const base = path.basename(file);
    expect(Buffer.byteLength(base + '.part')).toBeLessThanOrEqual(255);
    expect(Buffer.byteLength(base.replace(/\.epub$/, ' (999).epub.part'))).toBeLessThanOrEqual(255);
    expect(base.startsWith('长'.repeat(60))).toBe(true);
    expect(base).not.toContain('\ufffd');
    expect(fs.existsSync(file)).toBe(true);
  });

  it('书名不超长时先缩短作者', async () => {
    const authors = Array.from({ length: 20 }, (_, i) => `作者名字很长的人${i}号`);
    const r = await importOne(db, source, item({ title: '短书名', authors }));
    const base = path.basename(db.prepare('SELECT file_path FROM books WHERE id = ?').get(r.bookId).file_path);
    expect(base.startsWith('短书名 作者：作者名字很长的人0号')).toBe(true);
    expect(Buffer.byteLength(base.replace(/\.epub$/, ' (999).epub.part'))).toBeLessThanOrEqual(255);
  });

  it('书源名为 .. 或 . 时落在 外部书源/未命名书源/ 下', async () => {
    const a = await importOne(db, { ...source, name: '..' }, item());
    const b = await importOne(db, { ...source, name: ' . ' }, item({ download: { href: `${base}/b/book2.epub`, format: 'epub' } }));
    expect([a.status, b.status]).toEqual(['imported', 'imported']);
    const dir = path.join(BOOKS, '外部书源', '未命名书源');
    for (const r of [a, b]) {
      expect(path.dirname(db.prepare('SELECT file_path FROM books WHERE id = ?').get(r.bookId).file_path)).toBe(dir);
    }
    expect(fs.readdirSync(BOOKS)).toEqual(['外部书源']);
  });
});

describe('matchCategory', () => {
  it('matchCategory：完整路径 / 唯一叶子 / 歧义叶子返回 null', () => {
    const tree = [
      ...DEFAULT_CATEGORY_TREE,
      { name: '甲', children: [{ name: '同名' }] },
      { name: '乙', children: [{ name: '同名' }] },
    ];
    expect(matchCategory(tree, ['小说/网络小说/玄幻'])).toBe('小说/网络小说/玄幻');
    expect(matchCategory(tree, ['Fiction', '散文随笔'])).toBe('文学/散文随笔');
    expect(matchCategory(tree, ['同名'])).toBeNull();
    expect(matchCategory(tree, ['不存在'])).toBeNull();
    expect(matchCategory(tree, [])).toBeNull();
  });
});

describe('startImport', () => {
  it('已有任务时 startImport 抛 ImportBusyError', async () => {
    const job = startImport(db, source, [item()], 'admin-1');
    expect(job.status).toBe('running');
    let err: unknown;
    try { startImport(db, source, [item()], 'admin-1'); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ImportBusyError);
    expect((err as { jobId: string }).jobId).toBe(job.id);
    await waitImportJob(job.id);
    expect(getImportJob(job.id)).toMatchObject({ status: 'finished', total: 1, done: 1 });
  });

  it('任务结束写审计', async () => {
    const job = startImport(db, source, [
      item(),
      item({ title: '重复' }),
      item({ title: '坏的', download: { href: `${base}/b/err500`, format: 'epub' } }),
    ], 'admin-1');
    await waitImportJob(job.id);
    const finished = getImportJob(job.id);
    expect(finished.results.map((r: { status: string }) => r.status).sort()).toEqual(['exists', 'failed', 'imported']);
    const logs = db.prepare("SELECT * FROM audit_log WHERE action = 'opds_import'").all();
    expect(logs).toHaveLength(1);
    expect(logs[0].user_id).toBe('admin-1');
    expect(JSON.parse(logs[0].details)).toEqual({ source: '我的/库', imported: 1, exists: 1, failed: 1 });
  });
});

describe('导入与扫描互斥、任务不中断', () => {
  it('扫描任务运行中 startImport 抛 ScanRunningError；导入中 isImportRunning 为真', async () => {
    const task = createScanTask('u', { mode: 'review', ai_fill: false, full_rescan: false });
    expect(() => startImport(db, source, [item()], 'admin-1')).toThrow(ScanRunningError);
    finishScanTask(task.id, 'completed');
    expect(isImportRunning()).toBe(false);
    const job = startImport(db, source, [item()], 'admin-1');
    expect(isImportRunning()).toBe(true);
    await waitImportJob(job.id);
    expect(isImportRunning()).toBe(false);
  });

  it('清理文件出错也不中断任务：所有书都处理完才结束，审计照写', async () => {
    const realRm = fs.rmSync;
    const spy = jest.spyOn(fs, 'rmSync').mockImplementation(((p: fs.PathLike, o?: fs.RmOptions) => {
      if (String(p).includes('坏的')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return realRm(p, o);
    }) as typeof fs.rmSync);
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const job = startImport(db, source, [
        item({ title: '坏的', download: { href: `${base}/b/err500`, format: 'epub' } }),
        item(),
        item({ title: '文本', download: { href: `${base}/b/book.txt`, format: 'txt' } }),
      ], 'admin-1');
      await waitImportJob(job.id);
      const done = getImportJob(job.id);
      expect(done).toMatchObject({ status: 'finished', total: 3, done: 3 });
      expect(done.results.map((r: { status: string }) => r.status).sort()).toEqual(['failed', 'imported', 'imported']);
      expect(isImportRunning()).toBe(false);
      expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'opds_import'").get().n).toBe(1);
    } finally {
      spy.mockRestore();
      errSpy.mockRestore();
    }
  });
});

describe('cleanupPartialDownloads', () => {
  it('cleanupPartialDownloads 只删 外部书源 下的 .part', () => {
    const mk = (rel: string) => {
      const p = path.join(BOOKS, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, 'x');
    };
    mk('外部书源/a/x.epub.part');
    mk('外部书源/a/b/y.txt.part');
    mk('外部书源/a/keep.epub');
    mk('其他/z.part');
    expect(cleanupPartialDownloads(BOOKS)).toBe(2);
    expect(listAll(BOOKS).filter(f => /\.(part|epub)$/.test(f))).toEqual(['外部书源/a/keep.epub', '其他/z.part'].sort());
    expect(cleanupPartialDownloads(path.join(BOOKS, 'nope'))).toBe(0);
  });
});
