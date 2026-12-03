import type Database from 'better-sqlite3';
import { getDb } from '../db';
import { TxtParser } from '../plugins/parser-txt';

/** 判断规则变了就加 1，所有 TXT 书会重新检查一遍 */
export const TOC_CHECK_VERSION = 1;

export interface TocCheckInfo {
  usedSegmentFallback: boolean;
  fileSize: number;
  chapterSizes: number[];
}

/** 目录看起来没切好时返回原因（给管理员看），正常返回 null */
export function judgeTocSuspect(info: TocCheckInfo): string | null {
  const n = info.chapterSizes.length;
  if (info.usedSegmentFallback) return `整本没有识别出章节，按长度分成了 ${n} 段`;
  if (info.fileSize >= 300 * 1024 && n <= 3) return `文件较大但只识别出 ${n} 章`;
  const total = info.chapterSizes.reduce((a, b) => a + b, 0);
  if (total > 0 && Math.max(...info.chapterSizes) / total > 0.5) {
    return `有一章占全书 ${Math.round(Math.max(...info.chapterSizes) / total * 100)}%`;
  }
  return null;
}

let running = false;
let rerun = false;

/** 逐本检查还没检查过（或判断规则已更新）的 TXT 原书；单本失败跳过、不写版本，下次再试 */
export async function runTocCheck(customDb?: Database.Database): Promise<{ checked: number; flagged: number }> {
  const db = customDb ?? getDb();
  const rows = db.prepare(
    `SELECT id, file_path, file_size FROM books
     WHERE file_format = 'txt' AND organized_from IS NULL
       AND (status IS NULL OR status IN ('normal','encoding_fixed'))
       AND (toc_check_version IS NULL OR toc_check_version != ?)`
  ).all(TOC_CHECK_VERSION) as Array<{ id: string; file_path: string; file_size: number | null }>;
  const update = db.prepare('UPDATE books SET toc_suspect = ?, toc_check_version = ? WHERE id = ?');
  let checked = 0;
  let flagged = 0;
  for (const row of rows) {
    // 让出事件循环，别挡住正常请求
    await new Promise<void>(resolve => setImmediate(resolve));
    try {
      const parser = new TxtParser();
      await parser.load(row.file_path);
      const reason = judgeTocSuspect({
        usedSegmentFallback: parser.usedSegmentFallback,
        fileSize: row.file_size ?? 0,
        chapterSizes: parser.getChapterSizes(),
      });
      update.run(reason, TOC_CHECK_VERSION, row.id);
      checked++;
      if (reason) flagged++;
    } catch (err) {
      console.warn(`[toc-check] ${row.file_path} 检查失败，跳过:`, (err as Error).message);
    }
  }
  return { checked, flagged };
}

/** 后台启动目录检查（不等待）。正在跑时记下来，跑完后再补跑一轮 */
export function kickTocCheck(): void {
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
  if (running) { rerun = true; return; }
  running = true;
  void (async () => {
    try {
      do {
        rerun = false;
        const r = await runTocCheck();
        if (r.checked > 0) console.log(`[toc-check] 检查 ${r.checked} 本，标出 ${r.flagged} 本`);
      } while (rerun);
    } catch (err) {
      console.error('[toc-check] failed:', err);
    } finally {
      running = false;
    }
  })();
}
