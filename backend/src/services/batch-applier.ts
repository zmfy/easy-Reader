import Database from 'better-sqlite3';
import { randomUUID as uuidv4 } from 'crypto';
import path from 'path';
import { getDb } from '../db';
import {
  NewBookPayload,
  DuplicateGroupPayload,
  SeriesGroupPayload,
  DamagedPayload,
} from '../types';
import { createOverride, isNotDuplicate } from './manual-override';
import { recordSkip, clearSkip } from './scan-skips';
import { promoteDuplicatesOf } from './relation-cleanup';
import { FINGERPRINT_VERSION } from './scan-versions';
import { HEALTH_CHECK_VERSION } from './book-health';
import { computeGenericFingerprintSync } from '../utils/fingerprint';
import { extractAuthorFromName } from '../utils/title-normalizer';
import type { OrganizedDuplicatePayload } from './txt-organize/job';
import { applyOrganizeDecision, organizeDecisionOf, ApplySummary } from './txt-organize/apply';

export const DAMAGED_UNDECIDED_MESSAGE = '请先为每本损坏的书选择导入或跳过';

/** 批次里有还没决定导入 / 跳过的损坏 EPUB：这样的批次不能应用 */
export function hasUndecidedDamaged(db: Database.Database, batchId: string): boolean {
  return !!db.prepare(
    "SELECT 1 FROM scan_batch_items WHERE batch_id = ? AND type = 'damaged' AND admin_decision IS NULL LIMIT 1"
  ).get(batchId);
}

type BatchItemRow = {
  id: string;
  type: string;
  payload: string;
  admin_decision: string | null;
  admin_payload: string | null;
};

/** 整理审核批次（kind='organize'）里的那一条 organized_duplicate 审核项 */
export function getOrganizeItem(db: Database.Database, batchId: string): BatchItemRow | undefined {
  return db.prepare(
    "SELECT id, type, payload, admin_decision, admin_payload FROM scan_batch_items WHERE batch_id = ? AND type = 'organized_duplicate' LIMIT 1"
  ).get(batchId) as BatchItemRow | undefined;
}

/**
 * 应用批次（路由用）：整理审核批次要先异步换算阅读位置，交给 txt-organize/apply.ts；
 * 其他批次照旧走同步的 applyBatch。
 */
export async function applyBatchAsync(
  batchId: string,
  appliedBy: string,
  customDb?: Database.Database,
): Promise<ApplyResult | ApplySummary> {
  const db = customDb ?? getDb();
  const organizeItem = getOrganizeItem(db, batchId);
  if (!organizeItem) return applyBatch(batchId, appliedBy, db);
  const batch = db.prepare("SELECT id FROM scan_batches WHERE id = ? AND status = 'pending'").get(batchId);
  if (!batch) throw new Error(`Batch ${batchId} not found or not pending`);
  const payload = JSON.parse(organizeItem.payload) as OrganizedDuplicatePayload;
  return applyOrganizeDecision({ payload }, organizeDecisionOf(organizeItem), appliedBy, db);
}

export interface ApplyResult {
  inserted: number;
  updated: number;
  duplicates_linked: number;
  series_created: number;
  garbled_marked: number;
  damaged_imported: number;
  damaged_skipped: number;
  errors: Array<{ item_id: string; message: string }>;
}

/**
 * Apply a pending scan_batch to books / series tables.
 *
 * For each item:
 *  - 'new': INSERT new book
 *  - 'duplicate_group': INSERT canonical (if not exists) + each duplicate member,
 *      set duplicate_of on duplicates. Honor admin's rejected_members → mark as
 *      normal book + record manual_overrides 'not_duplicate'.
 *  - 'series': CREATE series row + UPDATE member books with series_id
 *  - 'garbled': UPDATE matching book.status = 'garbled' (book must already exist
 *      via a 'new' item in same batch or earlier)
 *  - 'encoding_fixed': UPDATE matching book.status = 'encoding_fixed'
 *  - 'damaged': accept → 以 status='damaged' 入库（或按路径更新）；reject → 记跳过记录。
 *      必须逐本决定，有未决定的项时抛错
 *  - 'organized_duplicate'（整理审核）不在这里处理，见 applyBatchAsync
 *
 * Returns aggregated counts. All work in a transaction.
 */
export function applyBatch(
  batchId: string,
  appliedBy: string,
  customDb?: Database.Database,
): ApplyResult {
  const db = customDb ?? getDb();
  const batch = db.prepare("SELECT * FROM scan_batches WHERE id = ? AND status = 'pending'").get(batchId) as
    | { id: string }
    | undefined;
  if (!batch) throw new Error(`Batch ${batchId} not found or not pending`);
  if (hasUndecidedDamaged(db, batchId)) throw new Error(DAMAGED_UNDECIDED_MESSAGE);

  const items = db.prepare(
    'SELECT id, type, payload, admin_decision, admin_payload FROM scan_batch_items WHERE batch_id = ? ORDER BY type'
  ).all(batchId) as BatchItemRow[];
  // 整理审核项需要异步换算阅读位置，只能走 applyBatchAsync
  if (items.some(it => it.type === 'organized_duplicate')) throw new Error('整理审核批次请用 applyBatchAsync 应用');

  const result: ApplyResult = {
    inserted: 0,
    updated: 0,
    duplicates_linked: 0,
    series_created: 0,
    garbled_marked: 0,
    damaged_imported: 0,
    damaged_skipped: 0,
    errors: [],
  };

  function upsertBookByPath(payload: NewBookPayload): string {
    const existing = db.prepare('SELECT id FROM books WHERE file_path = ?').get(payload.file_path) as
      | { id: string }
      | undefined;
    if (existing) {
      // 重新导入时状态回到 normal / encoding_fixed，同时清掉旧的 duplicate_of：
      // 仍是重复的书会在随后的 duplicate_group 阶段被重新标记；不清的话，状态正常却指向原书，
      // 删除原书并级联时会把这本书的文件一起删掉
      db.prepare(
        `UPDATE books SET title = ?, author = COALESCE(NULLIF(author, ''), ?), fingerprint = ?, first_chapter_hash = ?, chapter_count = ?, encoding_detected = ?, status = ?, duplicate_of = NULL, file_size = ?, file_mtime = ?, fingerprint_version = ?, health_check_version = COALESCE(?, health_check_version), damage_reason = NULL, toc_suspect = NULL, toc_check_version = NULL WHERE id = ?`
      ).run(
        payload.title,
        payload.author ?? null,
        payload.fingerprint ?? null,
        payload.first_chapter_hash ?? null,
        payload.chapter_count ?? null,
        payload.encoding_detected ?? null,
        payload.status ?? 'normal',
        payload.file_size,
        payload.file_mtime ?? null,
        payload.fingerprint_version ?? null,
        payload.health_check_version ?? null,
        existing.id,
      );
      result.updated++;
      return existing.id;
    }
    const id = uuidv4();
    db.prepare(
      `INSERT INTO books (id, title, author, file_path, file_format, file_size, status, fingerprint, first_chapter_hash, chapter_count, encoding_detected, file_mtime, fingerprint_version, health_check_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      payload.title,
      payload.author ?? null,
      payload.file_path,
      payload.file_format,
      payload.file_size,
      payload.status ?? 'normal',
      payload.fingerprint ?? null,
      payload.first_chapter_hash ?? null,
      payload.chapter_count ?? null,
      payload.encoding_detected ?? null,
      payload.file_mtime ?? null,
      payload.fingerprint_version ?? null,
      payload.health_check_version ?? null,
    );
    result.inserted++;
    return id;
  }

  const idForPath = (filePath: string): string | undefined =>
    (db.prepare('SELECT id FROM books WHERE file_path = ?').get(filePath) as { id: string } | undefined)?.id;

  // 记住管理员「不是重复」的判定（去重扫描据此过滤），已存在则不重复写入
  function rememberNotDuplicate(a: string, b: string): void {
    if (a === b || isNotDuplicate(a, b)) return;
    createOverride({ type: 'not_duplicate', book_id_a: a, book_id_b: b, created_by: appliedBy });
  }

  const tx = db.transaction(() => {
    // Phase 1: 'new'
    for (const it of items) {
      if (it.type !== 'new') continue;
      if (it.admin_decision === 'reject') continue;
      try {
        const payload = JSON.parse(it.admin_payload ?? it.payload) as NewBookPayload;
        upsertBookByPath(payload);
      } catch (e) {
        result.errors.push({ item_id: it.id, message: (e as Error).message });
      }
    }

    // Phase 2: duplicate_group
    for (const it of items) {
      if (it.type !== 'duplicate_group') continue;
      if (it.admin_decision === 'reject') {
        // 「非重复，加入书库」：记录组内两两「不是重复」。否则指纹不变，下次扫描会原样
        // 重新生成这个组，审核模式永远有待审核批次（并阻塞后续扫描）
        try {
          const payload = JSON.parse(it.admin_payload ?? it.payload) as DuplicateGroupPayload;
          const ids = payload.members.map(m => idForPath(m.file_path)).filter((id): id is string => !!id);
          for (let i = 0; i < ids.length; i++) {
            for (let j = i + 1; j < ids.length; j++) rememberNotDuplicate(ids[i], ids[j]);
          }
        } catch (e) {
          result.errors.push({ item_id: it.id, message: (e as Error).message });
        }
        continue;
      }
      try {
        const payload = JSON.parse(it.admin_payload ?? it.payload) as DuplicateGroupPayload & {
          rejected_members?: Array<{ file_path: string; fingerprint?: string }>;
        };

        const canonical = payload.members.find(m => m.file_path === payload.canonical_file_path);
        if (!canonical) {
          result.errors.push({ item_id: it.id, message: 'canonical member not found in members' });
          continue;
        }
        const canonicalRow = db.prepare('SELECT id FROM books WHERE file_path = ?').get(canonical.file_path) as
          | { id: string }
          | undefined;
        if (!canonicalRow) {
          const title = path.basename(canonical.file_path).replace(/\.[^.]+$/, '');
          const id = uuidv4();
          db.prepare(
            `INSERT INTO books (id, title, file_path, file_format, file_size, fingerprint, status)
             VALUES (?, ?, ?, ?, 0, ?, 'normal')`
          ).run(id, title, canonical.file_path, path.extname(canonical.file_path).slice(1).toLowerCase(), canonical.fingerprint ?? null);
          result.inserted++;
        }
        const canonicalId = (db.prepare('SELECT id FROM books WHERE file_path = ?').get(canonical.file_path) as { id: string }).id;
        db.prepare("UPDATE books SET duplicate_of = NULL, status = 'normal' WHERE id = ?").run(canonicalId);

        const keptMemberIds: string[] = [canonicalId];
        for (const m of payload.members) {
          if (m.file_path === canonical.file_path) continue;
          const memRow = db.prepare('SELECT id FROM books WHERE file_path = ?').get(m.file_path) as
            | { id: string }
            | undefined;
          let memId: string;
          if (memRow) {
            memId = memRow.id;
          } else {
            memId = uuidv4();
            const title = path.basename(m.file_path).replace(/\.[^.]+$/, '');
            db.prepare(
              `INSERT INTO books (id, title, file_path, file_format, file_size, fingerprint)
               VALUES (?, ?, ?, ?, 0, ?)`
            ).run(memId, title, m.file_path, path.extname(m.file_path).slice(1).toLowerCase(), m.fingerprint ?? null);
            result.inserted++;
          }
          db.prepare("UPDATE books SET status = 'duplicate', duplicate_of = ? WHERE id = ?").run(canonicalId, memId);
          keptMemberIds.push(memId);
          result.duplicates_linked++;
        }

        // admin-rejected members → manual_overrides
        if (payload.rejected_members) {
          for (const rm of payload.rejected_members) {
            const rmRow = db.prepare('SELECT id FROM books WHERE file_path = ?').get(rm.file_path) as
              | { id: string }
              | undefined;
            let rmId: string;
            if (rmRow) {
              rmId = rmRow.id;
            } else {
              rmId = uuidv4();
              const title = path.basename(rm.file_path).replace(/\.[^.]+$/, '');
              db.prepare(
                `INSERT INTO books (id, title, file_path, file_format, file_size, fingerprint, status)
                 VALUES (?, ?, ?, ?, 0, ?, 'normal')`
              ).run(rmId, title, rm.file_path, path.extname(rm.file_path).slice(1).toLowerCase(), rm.fingerprint ?? null);
              result.inserted++;
            }
            db.prepare("UPDATE books SET status = 'normal', duplicate_of = NULL WHERE id = ?").run(rmId);
            // 与组内每个保留成员都记录，不只是当前正本：之后正本选择变化时规则仍然有效
            for (const keptId of keptMemberIds) rememberNotDuplicate(keptId, rmId);
          }
        }
      } catch (e) {
        result.errors.push({ item_id: it.id, message: (e as Error).message });
      }
    }

    // Phase 3: series
    for (const it of items) {
      if (it.type !== 'series') continue;
      if (it.admin_decision === 'reject') continue;
      try {
        const payload = JSON.parse(it.admin_payload ?? it.payload) as SeriesGroupPayload & {
          rejected_members?: string[];
        };
        // Upsert: reuse existing series row with the same (name, author) to
        // avoid creating duplicate series on re-scans.
        const seriesAuthor = payload.author ?? null;
        const existingSeries = db.prepare(
          `SELECT id FROM series WHERE name = ? AND ((author IS NULL AND ? IS NULL) OR author = ?)`
        ).get(payload.series_name, seriesAuthor, seriesAuthor) as { id: string } | undefined;
        let seriesId: string;
        if (existingSeries) {
          seriesId = existingSeries.id;
        } else {
          seriesId = uuidv4();
          db.prepare(
            `INSERT INTO series (id, name, author) VALUES (?, ?, ?)`
          ).run(seriesId, payload.series_name, seriesAuthor);
          result.series_created++;
        }

        const rejectedSet = new Set(payload.rejected_members ?? []);
        for (const m of payload.members) {
          if (rejectedSet.has(m.file_path)) continue;
          const row = db.prepare('SELECT id FROM books WHERE file_path = ?').get(m.file_path) as
            | { id: string }
            | undefined;
          if (row) {
            db.prepare('UPDATE books SET series_id = ? WHERE id = ?').run(seriesId, row.id);
          }
        }

        for (const fp of rejectedSet) {
          const row = db.prepare('SELECT id FROM books WHERE file_path = ?').get(fp) as
            | { id: string }
            | undefined;
          if (row) {
            createOverride({
              type: 'not_in_series',
              book_id_a: row.id,
              series_id: seriesId,
              created_by: appliedBy,
            });
          }
        }
      } catch (e) {
        result.errors.push({ item_id: it.id, message: (e as Error).message });
      }
    }

    // Phase 4: garbled / encoding_fixed.
    // Garbled files are recorded in books table with status='garbled' so admin
    // can manage them via the "Problem Books" view. They are hidden from the
    // normal /library listing by the route's default status filter.
    // Disk files are NOT touched by apply — only the optional physical-delete
    // via DELETE /library/:id?with_file=true can remove disk files.
    for (const it of items) {
      if (it.type !== 'garbled' && it.type !== 'encoding_fixed') continue;
      if (it.admin_decision === 'reject') continue;
      try {
        const payload = JSON.parse(it.admin_payload ?? it.payload) as { file_path: string };
        const newStatus = it.type === 'garbled' ? 'garbled' : 'encoding_fixed';
        const r = db.prepare('UPDATE books SET status = ? WHERE file_path = ?').run(newStatus, payload.file_path);
        if (r.changes === 0 && it.type === 'garbled') {
          // No existing row — INSERT a placeholder so admin can manage it
          const title = path.basename(payload.file_path).replace(/\.[^.]+$/, '');
          const ext = path.extname(payload.file_path).slice(1).toLowerCase();
          let size = 0;
          try {
            size = require('fs').statSync(payload.file_path).size as number;
          } catch { /* file may have moved; ok */ }
          db.prepare(
            `INSERT INTO books (id, title, file_path, file_format, file_size, status)
             VALUES (?, ?, ?, ?, ?, 'garbled')`
          ).run(uuidv4(), title, payload.file_path, ext, size);
          result.inserted++;
          result.garbled_marked++;
        } else if (r.changes > 0 && it.type === 'garbled') {
          result.garbled_marked++;
        }
      } catch (e) {
        result.errors.push({ item_id: it.id, message: (e as Error).message });
      }
    }

    // Phase 5: damaged（损坏 EPUB）。写入真实的大小与修改时间，之后扫描文件没变就不再重新检查
    for (const it of items) {
      if (it.type !== 'damaged') continue;
      try {
        const payload = JSON.parse(it.admin_payload ?? it.payload) as DamagedPayload;
        if (it.admin_decision === 'reject') {
          recordSkip(db, payload);
          result.damaged_skipped++;
          continue;
        }
        let fingerprint: string | null = null;
        try {
          fingerprint = computeGenericFingerprintSync(payload.file_path).fingerprint;
        } catch { /* file may have moved; ok */ }
        const existing = idForPath(payload.file_path);
        if (existing) {
          db.prepare(
            `UPDATE books SET status = 'damaged', damage_reason = ?, duplicate_of = NULL, file_size = ?, file_mtime = ?, fingerprint = ?, fingerprint_version = ?, health_check_version = ? WHERE id = ?`
          ).run(payload.reason, payload.file_size, payload.file_mtime, fingerprint, FINGERPRINT_VERSION, HEALTH_CHECK_VERSION, existing);
          // 损坏的书不再当主书：指向它的重复书提升为普通书
          promoteDuplicatesOf(db, [existing]);
        } else {
          const base = path.basename(payload.file_path);
          db.prepare(
            `INSERT INTO books (id, title, author, file_path, file_format, file_size, file_mtime, status, damage_reason, fingerprint, fingerprint_version, health_check_version)
             VALUES (?, ?, ?, ?, 'epub', ?, ?, 'damaged', ?, ?, ?, ?)`
          ).run(
            uuidv4(),
            base.replace(/\.[^.]+$/, ''),
            extractAuthorFromName(base),
            payload.file_path,
            payload.file_size,
            payload.file_mtime,
            payload.reason,
            fingerprint,
            FINGERPRINT_VERSION,
            HEALTH_CHECK_VERSION,
          );
        }
        clearSkip(db, payload.file_path);
        result.damaged_imported++;
      } catch (e) {
        result.errors.push({ item_id: it.id, message: (e as Error).message });
      }
    }

    db.prepare(
      "UPDATE scan_batches SET status = 'applied', applied_at = CURRENT_TIMESTAMP, applied_by = ?, apply_summary = ? WHERE id = ?"
    ).run(appliedBy, JSON.stringify(result), batchId);
  });
  tx();

  return result;
}
