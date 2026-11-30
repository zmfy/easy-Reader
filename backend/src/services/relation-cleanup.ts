import Database from 'better-sqlite3';
import { deleteTtsCache } from './tts';
import { removeOpdsCache } from './opds-download';

// Tables holding per-book data keyed by book_id. manual_overrides (admin
// decisions) and audit_log (audit trail) are intentionally kept.
const BOOK_RELATION_TABLES = ['shelf', 'reading_progress', 'reading_history', 'bookmarks', 'reader_book_prefs', 'book_chapter_overrides', 'book_ai_metadata', 'ai_recaps', 'ai_suggestions', 'highlights', 'mind_nodes', 'ai_expansions'];

// Tables holding per-user reading data keyed by user_id.
const USER_RELATION_TABLES = ['shelf', 'reading_progress', 'reading_history', 'bookmarks', 'reader_book_prefs', 'highlights', 'mind_nodes', 'opds_credentials'];

/** Delete all rows that reference the given books. Call inside the caller's transaction. */
export function deleteBookRelations(db: Database.Database, bookIds: string[]): void {
  if (bookIds.length === 0) return;
  const placeholders = bookIds.map(() => '?').join(',');
  for (const table of BOOK_RELATION_TABLES) {
    db.prepare(`DELETE FROM ${table} WHERE book_id IN (${placeholders})`).run(...bookIds);
  }
  // 听书音频缓存（文件）：只是缓存，事务回滚时丢了也无妨
  deleteTtsCache(bookIds);
  // OPDS 下载用的转换缓存（文件），同上
  removeOpdsCache(bookIds);
}

/**
 * Promote books whose duplicate_of points at the given books back to normal books
 * (the primary is gone or damaged, so they'd otherwise stay hidden forever).
 * Books listed in `skip` are left alone. Call inside the caller's transaction.
 */
export function promoteDuplicatesOf(db: Database.Database, bookIds: string[], skip?: Set<string>): void {
  if (bookIds.length === 0) return;
  const placeholders = bookIds.map(() => '?').join(',');
  const dependants = db.prepare(`SELECT id FROM books WHERE duplicate_of IN (${placeholders})`).all(...bookIds) as { id: string }[];
  const promote = db.prepare("UPDATE books SET status = 'normal', duplicate_of = NULL WHERE id = ?");
  for (const d of dependants) if (!skip?.has(d.id)) promote.run(d.id);
}

/** Delete a user's personal reading data (shelf, progress, history, bookmarks, highlights, reader / study prefs). */
export function deleteUserData(db: Database.Database, userId: string): void {
  for (const table of USER_RELATION_TABLES) {
    db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
  }
  db.prepare('DELETE FROM settings WHERE key IN (?, ?)').run(`reader_prefs_${userId}`, `study_prefs_${userId}`);
}
