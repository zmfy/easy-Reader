import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'opds-match-'));

/* eslint-disable @typescript-eslint/no-var-requires */
const { getDb } = require('../../../src/db');
const { annotateLibraryMatches } = require('../../../src/services/opds-client/library-match');
/* eslint-enable @typescript-eslint/no-var-requires */
import type { BookEntry } from '../../../src/services/opds-client/parse';

const db = getDb();

function addBook(id: string, title: string, author: string | null, extra: { status?: string; organized_from?: string | null; duplicate_of?: string | null } = {}) {
  db.prepare(
    'INSERT INTO books (id, title, author, file_path, file_format, file_size, status, organized_from, duplicate_of) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)',
  ).run(id, title, author, `/${id}.epub`, 'epub', extra.status ?? 'normal', extra.organized_from ?? null, extra.duplicate_of ?? null);
}

function entry(title: string, authors: string[]): BookEntry {
  return { kind: 'book', id: title, title, authors, categories: [] };
}

beforeEach(() => { db.prepare("DELETE FROM books WHERE id LIKE 'm-%'").run(); });

describe('annotateLibraryMatches', () => {
  it('书名作者相同 → inLibrary', () => {
    addBook('m-1', '三体', '刘慈欣');
    const [r] = annotateLibraryMatches(db, [entry(' 三体 ', ['某人', '刘慈欣'])]);
    expect(r.inLibrary).toEqual({ bookId: 'm-1' });
    expect(r.sameName).toBeUndefined();
  });

  it('书库作者为空只比书名', () => {
    addBook('m-1', '三体', null);
    const [r] = annotateLibraryMatches(db, [entry('三体', ['刘慈欣'])]);
    expect(r.inLibrary).toEqual({ bookId: 'm-1' });
  });

  it('书名相同但作者不同 → 不是 inLibrary', () => {
    addBook('m-1', '三体', '张三');
    const [r] = annotateLibraryMatches(db, [entry('三体', ['刘慈欣'])]);
    expect(r.inLibrary).toBeUndefined();
  });

  it('归一化同名 → sameName，仍无 inLibrary', () => {
    addBook('m-1', '三体（上）', '刘慈欣');
    const [r] = annotateLibraryMatches(db, [entry('三体', ['刘慈欣'])]);
    expect(r.inLibrary).toBeUndefined();
    expect(r.sameName).toEqual({ bookId: 'm-1', title: '三体（上）' });
  });

  it('同作者且标题编辑距离 < 5 → sameName', () => {
    addBook('m-1', '三体黑暗森林', '刘慈欣');
    const [r] = annotateLibraryMatches(db, [entry('三体黑暗森林版', ['刘慈欣'])]);
    expect(r.sameName?.bookId).toBe('m-1');
    const [r2] = annotateLibraryMatches(db, [entry('三体黑暗森林版', ['别人'])]);
    expect(r2.sameName).toBeUndefined();
  });

  it('重复书 / 损坏书不参与', () => {
    addBook('m-2', '三体', '刘慈欣', { duplicate_of: 'm-9' });
    addBook('m-3', '三体', '刘慈欣', { status: 'corrupted' });
    const [r] = annotateLibraryMatches(db, [entry('三体', ['刘慈欣'])]);
    expect(r.inLibrary).toBeUndefined();
    expect(r.sameName).toBeUndefined();
    addBook('m-4', '三体', '刘慈欣', { status: 'encoding_fixed' });
    expect(annotateLibraryMatches(db, [entry('三体', ['刘慈欣'])])[0].inLibrary).toEqual({ bookId: 'm-4' });
  });

  it('AI 整理版是书库里可见的那一本，参与比对', () => {
    addBook('m-1', '剑来', null, { status: 'duplicate', duplicate_of: 'm-2' });
    addBook('m-2', '剑来', '烽火戏诸侯', { organized_from: 'm-1' });
    expect(annotateLibraryMatches(db, [entry('剑来', ['烽火戏诸侯'])])[0].inLibrary).toEqual({ bookId: 'm-2' });
  });

  it('书源给的是清洗后的显示书名（简单书房 OPDS 的 display_title）→ 提示同名，仍可选', () => {
    addBook('m-1', '0038. 海外中国研究丛书合集——古代篇（十卷本）（享誉全球的海外学者聚焦中国问题，海外中国研究丛书合集发售！）', null);
    addBook('m-2', '《三国演义》（精校版全本）作者：罗贯中', '罗贯中');
    const [a, b] = annotateLibraryMatches(db, [
      entry('0038. 海外中国研究丛书合集——古代篇', []),
      entry('三国演义', ['罗贯中']),
    ]);
    expect(a.inLibrary).toBeUndefined();
    expect(a.sameName?.bookId).toBe('m-1');
    expect(b.inLibrary).toBeUndefined();
    expect(b.sameName?.bookId).toBe('m-2');
  });

  it('书源条目没有作者时只比书名', () => {
    addBook('m-1', '三体', '刘慈欣');
    expect(annotateLibraryMatches(db, [entry('三体', [])])[0].inLibrary).toEqual({ bookId: 'm-1' });
  });
});
