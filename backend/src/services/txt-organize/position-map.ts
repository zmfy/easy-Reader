import type Database from 'better-sqlite3';
import { TxtParser } from '../../plugins/parser-txt';
import { EpubParser } from '../../plugins/parser-epub';
import { sanitizeXmlText } from '../epub-builder';
import { decodeHtmlEntities, unescapeHtml } from '../../utils/html';
import { readTxtLines } from './lines';

export interface ReadingPos {
  chapterIndex: number;
  paragraphIndex: number;
  paragraphOffset: number;
}

interface MapRow {
  chapter_index: number;
  src_start: number;
  src_end: number;
}

/** 划线换算结果：located=false 表示整理版里没找到原文，位置是按段落换算出的候选位置 */
export interface TextRange {
  chapterIndex: number;
  start: number;
  end: number;
  located: boolean;
}

/** 整理版一章：正文行在原文的字节位置 → 阅读器段落序号（升序） */
type OrganizedIndex = Array<{ byte: number; block: number }>;

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, Math.floor(Number(n) || 0)));

/**
 * 章节 HTML → 与阅读器 .chapter-content 的 textContent 一致的纯文本（去标签、解码实体，标签之间的换行照算，不另加分隔），
 * 以及各块（<p> / <h1>–<h6>，与阅读器段落计数一致）在其中的起点
 */
function chapterText(html: string): { text: string; blocks: number[] } {
  let text = '';
  const blocks: number[] = [];
  for (const part of html.split(/(<[^>]*>)/)) {
    if (part.startsWith('<')) {
      if (/^<(p|h[1-6])\b/i.test(part)) blocks.push(text.length);
    } else {
      text += decodeHtmlEntities(part);
    }
  }
  return { text, blocks };
}

/** 同阅读器 locateHighlight：候选位置处就是原文则直接用，否则取离候选最近的一处；找不到为 -1 */
function locateText(full: string, candidate: number, text: string): number {
  if (!text) return -1;
  if (full.slice(candidate, candidate + text.length) === text) return candidate;
  let best = -1;
  for (let i = full.indexOf(text); i !== -1; i = full.indexOf(text, i + 1)) {
    if (best === -1 || Math.abs(i - candidate) < Math.abs(best - candidate)) best = i;
  }
  return best;
}

/**
 * 原 TXT 与整理版 EPUB 之间的阅读位置换算（审核保留整理版时迁移读者进度 / 书签）。
 *
 * 原书第 c 章第 p 段（TxtParser.getChapterContent 的第 p 个 <p>）→ 在该章字节区间的原文行里按顺序找到这一段，
 * 得到它的字节位置 → 对照表里包含该位置的整理版章节 → 该章 EPUB 内容里对应的段落序号。
 * 整理版段落序号与阅读器一致：按 <h1>–<h6> / <p> 块计数，章首的 <h2> 标题是第 0 段。
 * 找不到的段落（前言里合成的部分、换了写法的标题段）取它前面最近一个找得到的段落，都没有则取章首；
 * 原文行在整理版里被去掉（标题、duplicate、stray_number）时，取整理版里它前面最近的一段，没有则取第 0 段。
 *
 * 一本书的所有读者一起换算：各章索引第一次用到时才建（只读该章的原文区间），之后缓存。
 * 反方向（恢复原书时把整理版上的进度 / 书签迁回原书）见 mapProgressBack / mapChapterBack，段落计数规则相同、共用同一套索引缓存。
 *
 * 原文件不存在 / 解析失败时退化为按章节序号比例换算，不抛错；原文件在整理后被改过时由调用方传 forceProportional，
 * 同样按比例换算（对照表的字节区间已对不上）。原书章节数未知时章节序号一一对应、夹到整理版范围内。
 * 划线（mapTextRange / mapTextRangeBack）还要读整理版 EPUB / 原书在章里找原文，所以比例换算模式下也尽量加载两边。
 */
export class PositionMapper {
  private txt: TxtParser | null = null;
  /** 已加载的原书（比例换算模式下也有，只用于 mapTextRangeBack 在原书章里找原文）；txt 非空时与它相同 */
  private originalParser: TxtParser | null = null;
  private epub: EpubParser | null = null;
  /** 原书各章起点字节（第 0 章从 0 算起：开头的书名 / 前言显示在第 0 章） */
  private originalStarts: number[] = [];
  private originalCache = new Map<number, Promise<Array<number | null>>>();
  private organizedCache = new Map<number, Promise<OrganizedIndex>>();
  /** 各章 HTML（段落索引与划线换算共用，每章只解析一次） */
  private originalHtmlCache = new Map<number, Promise<string>>();
  private organizedHtmlCache = new Map<number, Promise<string>>();

  private constructor(
    private originalPath: string,
    private rows: MapRow[],
    /** 比例换算用：原书章节数（未知为 0） */
    private originalCount: number,
  ) {}

  static async create(
    originalPath: string,
    organizedBookId: string,
    db: Database.Database,
    opts: { forceProportional?: boolean } = {},
  ): Promise<PositionMapper> {
    const rows = db.prepare(
      'SELECT chapter_index, src_start, src_end FROM txt_organize_chapter_map WHERE book_id = ? ORDER BY chapter_index'
    ).all(organizedBookId) as MapRow[];
    const book = db.prepare(
      `SELECT b.file_path, o.chapter_count AS original_count
       FROM books b LEFT JOIN books o ON o.id = b.organized_from WHERE b.id = ?`
    ).get(organizedBookId) as { file_path: string; original_count: number | null } | undefined;
    const mapper = new PositionMapper(originalPath, rows, book?.original_count ?? 0);
    if (!book || rows.length === 0) return mapper;
    try {
      const epub = new EpubParser();
      await epub.load(book.file_path);
      mapper.epub = epub;
    } catch {
      return mapper;
    }
    try {
      const txt = new TxtParser();
      await txt.load(originalPath);
      mapper.originalParser = txt;
      if (opts.forceProportional) return mapper;
      const starts = txt.getHeadingStarts().map(s => s.byte);
      if (starts.length === 0) return mapper;
      mapper.txt = txt;
      mapper.originalStarts = starts.map((s, i) => (i === 0 ? 0 : s));
      mapper.originalCount = starts.length;
    } catch {
      // 原文件已删除 / 解析失败：保持比例换算模式
    }
    return mapper;
  }

  /** 阅读进度：原书章节 + 段落 → 整理版章节 + 段落；paragraphOffset 原样保留 */
  async mapProgress(pos: ReadingPos): Promise<ReadingPos> {
    if (this.rows.length === 0) return { chapterIndex: 0, paragraphIndex: 0, paragraphOffset: 0 };
    if (!this.txt) return { chapterIndex: this.mapChapter(pos.chapterIndex), paragraphIndex: 0, paragraphOffset: 0 };
    try {
      const c = clamp(pos.chapterIndex, 0, this.originalStarts.length - 1);
      const positions = await this.originalIndex(c);
      let byte: number | null = null;
      if (positions.length > 0) {
        for (let p = clamp(pos.paragraphIndex, 0, positions.length - 1); p >= 0 && byte === null; p--) byte = positions[p];
      }
      if (byte === null) byte = this.originalStarts[c];
      const k = this.organizedChapterAt(byte);
      return { chapterIndex: k, paragraphIndex: await this.organizedParagraphAt(k, byte), paragraphOffset: pos.paragraphOffset };
    } catch {
      // 原文件在换算途中被删 / 改动等：退回按章节比例
      return { chapterIndex: this.mapChapter(pos.chapterIndex), paragraphIndex: 0, paragraphOffset: 0 };
    }
  }

  /**
   * 划线：原书第 c 章 textContent 偏移 start 处的 text → 整理版的章节与偏移。
   * start 所在块按 mapProgress 换到整理版 (章 k, 段 q)，候选位置 = 第 q 块起点 + 块内偏移；在第 k 章全文里按阅读器规则找 text，
   * 找不到再试 k−1、k+1 章；都找不到 → 第 k 章候选位置（located=false）。
   * 比例换算模式：章节按 mapChapter、偏移原样，只在该章里找。不抛错
   */
  async mapTextRange(chapterIndex: number, start: number, text: string): Promise<TextRange> {
    const miss = (k: number, s: number): TextRange => ({ chapterIndex: k, start: s, end: s + text.length, located: false });
    if (this.rows.length === 0) return miss(0, start);
    try {
      let k = this.mapChapter(chapterIndex);
      let candidate = start;
      let tries = [k];
      if (this.txt) {
        const c = clamp(chapterIndex, 0, this.originalStarts.length - 1);
        const { blocks } = chapterText(await this.originalHtml(c));
        let p = 0;
        while (p + 1 < blocks.length && blocks[p + 1] <= start) p++;
        const d = Math.max(0, start - (blocks[p] ?? 0));
        const pos = await this.mapProgress({ chapterIndex: c, paragraphIndex: p, paragraphOffset: 0 });
        k = pos.chapterIndex;
        const organized = chapterText(await this.organizedHtml(k));
        candidate = (organized.blocks[Math.min(pos.paragraphIndex, organized.blocks.length - 1)] ?? 0) + d;
        tries = [k, k - 1, k + 1];
      }
      if (!this.epub) return miss(k, candidate);
      for (const j of tries) {
        if (j < 0 || j >= this.rows.length) continue;
        const full = chapterText(await this.organizedHtml(j)).text;
        // 相邻章：前一章从章末、后一章从章首找最近的
        const found = locateText(full, j === k ? candidate : j < k ? full.length : 0, text);
        if (found >= 0) return { chapterIndex: j, start: found, end: found + text.length, located: true };
      }
      return miss(k, candidate);
    } catch {
      // 原文件 / 整理版在换算途中被删 / 改动等：章节按比例，偏移原样
      return miss(this.mapChapter(chapterIndex), start);
    }
  }

  /**
   * 划线反向（恢复原书时迁回划线）：整理版第 k 章 textContent 偏移 start 处的 text → 原书的章节与偏移。
   * start 所在块按 mapProgressBack 换到原书 (章 c, 段 q)，候选位置 = 第 q 块起点 + 块内偏移；在原书第 c 章全文里按阅读器规则找 text，
   * 找不到再试 c−1、c+1 章；都找不到 → 第 c 章候选位置（located=false）。
   * 比例换算模式：章节按 mapChapterBack、偏移原样，只在该章里找。不抛错
   */
  async mapTextRangeBack(chapterIndex: number, start: number, text: string): Promise<TextRange> {
    const miss = (c: number, s: number): TextRange => ({ chapterIndex: c, start: s, end: s + text.length, located: false });
    if (this.rows.length === 0) return miss(0, start);
    try {
      let c = this.mapChapterBack(chapterIndex);
      let candidate = start;
      let tries = [c];
      if (this.txt) {
        const k = clamp(chapterIndex, 0, this.rows.length - 1);
        const { blocks } = chapterText(await this.organizedHtml(k));
        let p = 0;
        while (p + 1 < blocks.length && blocks[p + 1] <= start) p++;
        const d = Math.max(0, start - (blocks[p] ?? 0));
        const pos = await this.mapProgressBack({ chapterIndex: k, paragraphIndex: p, paragraphOffset: 0 });
        c = pos.chapterIndex;
        const original = chapterText(await this.originalHtml(c));
        candidate = (original.blocks[Math.min(pos.paragraphIndex, original.blocks.length - 1)] ?? 0) + d;
        tries = [c, c - 1, c + 1];
      }
      if (!this.originalParser) return miss(c, candidate);
      for (const j of tries) {
        if (j < 0 || (this.txt && j >= this.originalStarts.length)) continue;
        const full = chapterText(await this.originalHtml(j)).text;
        // 相邻章：前一章从章末、后一章从章首找最近的
        const found = locateText(full, j === c ? candidate : j < c ? full.length : 0, text);
        if (found >= 0) return { chapterIndex: j, start: found, end: found + text.length, located: true };
      }
      return miss(c, candidate);
    } catch {
      // 原文件 / 整理版在换算途中被删 / 改动等：章节按比例，偏移原样
      return miss(this.mapChapterBack(chapterIndex), start);
    }
  }

  /** 书签：原章节开头 → 整理版中包含它的章节 */
  mapChapter(chapterIndex: number): number {
    const organizedCount = this.rows.length;
    if (organizedCount === 0) return 0;
    if (this.txt) {
      return this.organizedChapterAt(this.originalStarts[clamp(chapterIndex, 0, this.originalStarts.length - 1)]);
    }
    if (this.originalCount <= 0) return clamp(chapterIndex, 0, organizedCount - 1);
    const c = clamp(chapterIndex, 0, this.originalCount - 1);
    return clamp((c * organizedCount) / this.originalCount, 0, organizedCount - 1);
  }

  /**
   * 阅读进度反向：整理版章节 + 段落 → 原书章节 + 段落；paragraphOffset 原样保留（恢复原书时迁回读者进度）。
   * 整理版第 p 段 → 该章索引里对应的原文字节；第 0 段（<h2> 标题）、只有标题的部 / 卷页取该章区间起点（标题行）；
   * 找不到的段落（合成 / 换了写法的段）取其后最近一个找得到的段，都没有取区间起点。
   * 原书一侧：字节所在原书章节 → 该章里同一字节的段落；对不上时取其后最近一段，都没有取第 0 段
   */
  async mapProgressBack(pos: ReadingPos): Promise<ReadingPos> {
    if (this.rows.length === 0) return { chapterIndex: 0, paragraphIndex: 0, paragraphOffset: 0 };
    if (!this.txt) return { chapterIndex: this.mapChapterBack(pos.chapterIndex), paragraphIndex: 0, paragraphOffset: 0 };
    try {
      const k = clamp(pos.chapterIndex, 0, this.rows.length - 1);
      const p = clamp(pos.paragraphIndex, 0, Number.MAX_SAFE_INTEGER);
      let byte = this.rows[k].src_start;
      if (p > 0) {
        const e = (await this.organizedIndex(k)).find(x => x.block >= p);
        if (e) byte = e.byte;
      }
      const c = this.originalChapterAt(byte);
      const positions = await this.originalIndex(c);
      let paragraph = positions.indexOf(byte);
      if (paragraph < 0) paragraph = Math.max(0, positions.findIndex(b => b !== null && b > byte));
      return { chapterIndex: c, paragraphIndex: paragraph, paragraphOffset: pos.paragraphOffset };
    } catch {
      // 原文件在换算途中被删 / 改动等：退回按章节比例
      return { chapterIndex: this.mapChapterBack(pos.chapterIndex), paragraphIndex: 0, paragraphOffset: 0 };
    }
  }

  /** 书签反向：整理版章节 → 原书中包含其开头的章节 */
  mapChapterBack(chapterIndex: number): number {
    const organizedCount = this.rows.length;
    if (organizedCount === 0) return 0;
    const k = clamp(chapterIndex, 0, organizedCount - 1);
    if (this.txt) return this.originalChapterAt(this.rows[k].src_start);
    if (this.originalCount <= 0) return k;
    return clamp((k * this.originalCount) / organizedCount, 0, this.originalCount - 1);
  }

  /** 包含该字节的原书章节（起点不超过它的最后一章） */
  private originalChapterAt(byte: number): number {
    let c = 0;
    for (let i = 0; i < this.originalStarts.length && this.originalStarts[i] <= byte; i++) c = i;
    return c;
  }

  /**
   * 包含该字节的整理版章节；落在区间之间（只有标题的部 / 卷所在行等）时取起点不超过它的最后一章。
   * 注：卷前言归位后（前言章移到其卷之后），rows 不再按 src_start 单调递增，fallback 取的是行序上最后一个
   * 起点不超过该字节的章，可能是排在卷之后的前言章而不是起点最大的那一章——前言章与卷标题行在原文里紧挨着，属可接受行为
   */
  private organizedChapterAt(byte: number): number {
    let fallback = 0;
    for (let i = 0; i < this.rows.length; i++) {
      const r = this.rows[i];
      if (r.src_start <= byte && byte < r.src_end) return i;
      if (r.src_start <= byte) fallback = i;
    }
    return fallback;
  }

  private async organizedParagraphAt(chapter: number, byte: number): Promise<number> {
    const index = await this.organizedIndex(chapter);
    let block = 0;
    for (const e of index) {
      if (e.byte > byte) break;
      block = e.block;
    }
    return block;
  }

  /** 原书第 c 章各段落在原文的字节位置；找不到的段落为 null（不重新实现解析器的去重规则，只按顺序匹配原文行） */
  private originalIndex(c: number): Promise<Array<number | null>> {
    let cached = this.originalCache.get(c);
    if (!cached) {
      cached = (async () => {
        const html = await this.originalHtml(c);
        const paragraphs = [...html.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(m => unescapeHtml(m[1]).trim());
        const lines: Array<{ byte: number; text: string }> = [];
        for await (const line of readTxtLines(this.originalPath, { start: this.originalStarts[c], end: this.originalStarts[c + 1] })) {
          const text = line.text.trim();
          if (text) lines.push({ byte: line.byteStart, text });
        }
        let cursor = 0;
        return paragraphs.map(p => {
          for (let i = cursor; i < lines.length; i++) {
            if (lines[i].text === p) {
              cursor = i + 1;
              return lines[i].byte;
            }
          }
          return null;
        });
      })();
      this.originalCache.set(c, cached);
    }
    return cached;
  }

  /** 整理版第 k 章：其区间内原文行按顺序对上 EPUB 里的 <p>，对不上的行是写出时去掉的行 */
  private organizedIndex(k: number): Promise<OrganizedIndex> {
    let cached = this.organizedCache.get(k);
    if (!cached) {
      cached = (async () => {
        const row = this.rows[k];
        if (row.src_end <= row.src_start) return [];
        const html = await this.organizedHtml(k);
        const blocks = [...html.matchAll(/<(p|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m, block) => ({
          block,
          isParagraph: m[1].toLowerCase() === 'p',
          text: decodeHtmlEntities(m[2].replace(/<[^>]*>/g, '')).trim(),
        })).filter(b => b.isParagraph);
        const index: OrganizedIndex = [];
        let cursor = 0;
        for await (const line of readTxtLines(this.originalPath, { start: row.src_start, end: row.src_end })) {
          if (cursor >= blocks.length) break;
          const text = sanitizeXmlText(line.text).trim();
          if (text && text === blocks[cursor].text) {
            index.push({ byte: line.byteStart, block: blocks[cursor].block });
            cursor++;
          }
        }
        return index;
      })();
      this.organizedCache.set(k, cached);
    }
    return cached;
  }

  private originalHtml(c: number): Promise<string> {
    let cached = this.originalHtmlCache.get(c);
    if (!cached) {
      cached = this.originalParser!.getChapterContent(c);
      this.originalHtmlCache.set(c, cached);
    }
    return cached;
  }

  private organizedHtml(k: number): Promise<string> {
    let cached = this.organizedHtmlCache.get(k);
    if (!cached) {
      cached = this.epub!.getChapterContent(k);
      this.organizedHtmlCache.set(k, cached);
    }
    return cached;
  }
}
