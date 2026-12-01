import type Database from 'better-sqlite3';
import { normalizeTitle, levenshtein } from '../../utils/title-normalizer';
import { cleanBookTitle } from '../../utils/book-title';
import { AUTHOR_TITLE_DISTANCE_THRESHOLD } from '../dedup-grouper';
import type { BookEntry } from './parse';

export type MatchedBookEntry = BookEntry & {
  inLibrary?: { bookId: string };
  sameName?: { bookId: string; title: string };
};

interface LibRow { id: string; title: string; author: string | null }

// 书库里作者可能写成「甲、乙」「甲,乙」等，拆开后逐个比
function splitAuthors(author: string | null): string[] {
  return (author ?? '').split(/[,，;；、/&]/).map(a => a.trim()).filter(Boolean);
}

// 标出外部书源条目在书库里的状态：inLibrary（同书）/ sameName（疑似同名，规则同扫描去重）
// 比的是书库里看得见的书：AI 整理版也算（原书被它替代后是 duplicate，不再显示）
export function annotateLibraryMatches(db: Database.Database, entries: BookEntry[]): MatchedBookEntry[] {
  const rows = db.prepare(
    "SELECT id, title, author FROM books WHERE status IN ('normal','encoding_fixed') AND duplicate_of IS NULL",
  ).all() as LibRow[];
  const lib = rows.map(r => ({
    id: r.id,
    title: r.title,
    trimmed: r.title.trim(),
    // 简单书房的 OPDS 给的是清洗后的显示书名（去掉括号说明、版本标记、作者等），两边都清洗后再比
    clean: cleanBookTitle(r.title.trim()),
    norm: normalizeTitle(r.title),
    authors: splitAuthors(r.author),
  }));

  return entries.map(entry => {
    const title = entry.title.trim();
    const clean = cleanBookTitle(title);
    const norm = normalizeTitle(entry.title);
    const authors = entry.authors.map(a => a.trim()).filter(Boolean);
    const sameAuthor = (libAuthors: string[]) => libAuthors.some(a => authors.includes(a));

    // 作者：任一方没有作者时只比书名
    const hit = lib.find(b => b.trimmed === title
      && (b.authors.length === 0 || authors.length === 0 || sameAuthor(b.authors)));
    if (hit) return { ...entry, inLibrary: { bookId: hit.id } };

    // 清洗后同名（如书源给「三国演义」、书库是「《三国演义》（精校版全本）」）只提示：清洗会去掉「（上）」这类说明，不能直接当同一本
    const similar = lib.find(b => b.clean === clean || b.norm === norm
      || (sameAuthor(b.authors) && levenshtein(norm, b.norm) < AUTHOR_TITLE_DISTANCE_THRESHOLD));
    if (similar) return { ...entry, sameName: { bookId: similar.id, title: similar.title } };
    return entry;
  });
}
