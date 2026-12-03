import fs from 'fs';
import os from 'os';
import path from 'path';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'toc-check-'));
process.env.DATA_DIR = DATA;

/* eslint-disable @typescript-eslint/no-var-requires */
const { getDb } = require('../../src/db');
const { judgeTocSuspect, runTocCheck, TOC_CHECK_VERSION } = require('../../src/services/toc-check');
/* eslint-enable @typescript-eslint/no-var-requires */

const db = getDb();
const write = (name: string, text: string) => {
  const p = path.join(DATA, name);
  fs.writeFileSync(p, text);
  return p;
};
const addBook = (id: string, file: string, organizedFrom: string | null = null) =>
  db.prepare("INSERT INTO books (id, title, file_path, file_format, file_size, status, organized_from) VALUES (?, ?, ?, 'txt', ?, 'normal', ?)")
    .run(id, id, file, fs.existsSync(file) ? fs.statSync(file).size : 1, organizedFrom);
const row = (id: string) => db.prepare('SELECT toc_suspect, toc_check_version FROM books WHERE id = ?').get(id) as { toc_suspect: string | null; toc_check_version: number | null };

const goodBook = Array.from({ length: 10 }, (_, i) => `第${i + 1}章 标题\n${'正文内容。'.repeat(50)}\n`).join('');
const noHeadings = '没有任何标题的正文。\n'.repeat(30);

beforeEach(() => { db.prepare("DELETE FROM books WHERE id LIKE 'tc-%'").run(); });

describe('目录检查', () => {
  it('judgeTocSuspect：退回分段 / 大文件少章 / 单章过半 各给原因；正常书 null', () => {
    expect(judgeTocSuspect({ usedSegmentFallback: true, fileSize: 5000, chapterSizes: [100, 100, 100] })).toBe('整本没有识别出章节，按长度分成了 3 段');
    expect(judgeTocSuspect({ usedSegmentFallback: false, fileSize: 400 * 1024, chapterSizes: [100, 100] })).toBe('文件较大但只识别出 2 章');
    expect(judgeTocSuspect({ usedSegmentFallback: false, fileSize: 1000, chapterSizes: [600, 100, 100, 100, 100] })).toBe('有一章占全书 60%');
    expect(judgeTocSuspect({ usedSegmentFallback: false, fileSize: 1000, chapterSizes: [100, 100, 100, 100] })).toBeNull();
  });

  it('runTocCheck：标记可疑书并写版本；版本相同的书不再检查；整理版不检查', async () => {
    addBook('tc-good', write('good.txt', goodBook));
    addBook('tc-bad', write('bad.txt', noHeadings));
    addBook('tc-org', write('org.txt', noHeadings), 'tc-bad');
    const r = await runTocCheck(db);
    expect(r).toEqual({ checked: 2, flagged: 1 });
    expect(row('tc-good')).toEqual({ toc_suspect: null, toc_check_version: TOC_CHECK_VERSION });
    expect(row('tc-bad').toc_suspect).toMatch(/^整本没有识别出章节/);
    expect(row('tc-org').toc_check_version).toBeNull();
    expect(await runTocCheck(db)).toEqual({ checked: 0, flagged: 0 });
  });

  it('runTocCheck：单本解析失败不影响其他书，且该书版本不写入', async () => {
    addBook('tc-missing', path.join(DATA, 'nope.txt'));
    addBook('tc-bad', write('bad2.txt', noHeadings));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = await runTocCheck(db);
    warn.mockRestore();
    expect(r.checked).toBe(1);
    expect(row('tc-missing').toc_check_version).toBeNull();
    expect(row('tc-bad').toc_check_version).toBe(TOC_CHECK_VERSION);
  });
});
