import type Database from 'better-sqlite3';
import { normalizeTitle, levenshtein } from '../../utils/title-normalizer';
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
export function annotateLibraryMatches(db: Database.Database, entries: BookEntry[]): MatchedBookEntry[] {
  const rows = db.prepare(
    "SELECT id, title, author FROM books WHERE status IN ('normal','encoding_fixed') AND organized_from IS NULL AND duplicate_of IS NULL",
  ).all() as LibRow[];
  const lib = rows.map(r => ({
    id: r.id,
    title: r.title,
    trimmed: r.title.trim(),
    norm: normalizeTitle(r.title),
    authors: splitAuthors(r.author),
  }));

  return entries.map(entry => {
    const title = entry.title.trim();
    const norm = normalizeTitle(entry.title);
    const authors = entry.authors.map(a => a.trim()).filter(Boolean);
    const sameAuthor = (libAuthors: string[]) => libAuthors.some(a => authors.includes(a));

    const hit = lib.find(b => b.trimmed === title && (b.authors.length === 0 || sameAuthor(b.authors)));
    if (hit) return { ...entry, inLibrary: { bookId: hit.id } };

    const similar = lib.find(b => b.norm === norm
      || (sameAuthor(b.authors) && levenshtein(norm, b.norm) < AUTHOR_TITLE_DISTANCE_THRESHOLD));
    if (similar) return { ...entry, sameName: { bookId: similar.id, title: similar.title } };
    return entry;
  });
}
