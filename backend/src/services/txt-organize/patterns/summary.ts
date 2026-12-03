import { TxtParser } from '../../../plugins/parser-txt';
import { readTxtLines } from '../lines';

/** 与 candidates.ts 的 MAX_CANDIDATE_CHARS 一致：只统计 ≤60 字的行 */
const MAX_SHORT_CHARS = 60;
/** 摘要最多列出的形状类数 */
const MAX_CLASSES = 40;
/** 摘要总长上限（字） */
const MAX_SUMMARY_CHARS = 15000;
/** 形状至少出现几次才入摘要 */
const MIN_CLASS_COUNT = 3;

export interface ShortLine {
  lineNo: number;
  /** trim 后 */
  text: string;
}

export interface LineIndex {
  shortLines: ShortLine[];
  nonEmptyLines: number;
  totalLines: number;
  /** 该行之前所有非空行（trim 后）的累计字数；lineNo 超过末行时为全书总字数 */
  charsBefore: (lineNo: number) => number;
}

/** 全书一遍：收集 ≤60 字的非空行，并记录非空行的累计字数 */
export async function buildLineIndex(filePath: string): Promise<LineIndex> {
  const shortLines: ShortLine[] = [];
  // 非空行的行号及其「之前的累计字数」，供 charsBefore 二分
  const neLineNos: number[] = [];
  const neCumBefore: number[] = [];
  let cum = 0;
  let totalLines = 0;
  for await (const line of readTxtLines(filePath)) {
    totalLines++;
    const text = line.text.trim();
    if (!text) continue;
    neLineNos.push(line.lineNo);
    neCumBefore.push(cum);
    cum += text.length;
    if (text.length <= MAX_SHORT_CHARS) shortLines.push({ lineNo: line.lineNo, text });
  }
  const charsBefore = (lineNo: number) => {
    // 第一个行号 >= lineNo 的非空行；其「之前累计」即答案
    let lo = 0;
    let hi = neLineNos.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (neLineNos[mid] < lineNo) lo = mid + 1;
      else hi = mid;
    }
    return lo < neCumBefore.length ? neCumBefore[lo] : cum;
  };
  return { shortLines, nonEmptyLines: neLineNos.length, totalLines, charsBefore };
}

const NUM_RE = /[零〇一二两三四五六七八九十百千万\d０-９]+/;
const SEP_RE = /[\s　:：、.．,，]/;

/**
 * 行的「写法形状」：编号（中文数字串 / 阿拉伯 / 全角）换成 #，保留行首最多 6 个非数字字符、
 * 编号后紧邻的字（回 / 章 / 卷…，最多 2 字）和分隔符种类，其后的章名统一为 …。
 */
export function lineShape(text: string): string {
  // 上 / 中 / 下 作卷序时也算编号（上卷、下卷同一写法）
  const t = text.trim().replace(/[上中下](?=[卷篇部册集])/g, '#');
  const m = NUM_RE.exec(t);
  if (!m) return t.length <= 6 ? t : `${t.slice(0, 6)}…`;
  const prefix = m.index > 6 ? `${t.slice(0, 6)}…` : t.slice(0, m.index);
  let rest = t.slice(m.index + m[0].length);
  let unit = '';
  while (rest && unit.length < 2 && !SEP_RE.test(rest[0]) && !NUM_RE.test(rest[0])) {
    unit += rest[0];
    rest = rest.slice(1);
  }
  let sep = '';
  if (rest) {
    const c = rest[0];
    if (c === ' ' || c === '\t') sep = '·空格';
    else if (c === '　') sep = '·全角空格';
    else if (SEP_RE.test(c)) sep = c;
  }
  const body = sep ? rest.slice(1) : rest;
  return `${prefix}#${unit}${sep}${body.trim() ? '…' : ''}`;
}

interface ShapeClass {
  shape: string;
  lines: ShortLine[];
  score: number;
  cv: number;
}

const percent = (n: number, total: number) => (total > 0 ? `${((n / total) * 100).toFixed(1)}%` : '0%');

function pickSamples(lines: ShortLine[]): ShortLine[] {
  const n = lines.length;
  const idx = n <= 5 ? lines.map((_, i) => i) : [0, 1, n >> 1, n - 2, n - 1];
  return [...new Set(idx)].map(i => lines[i]);
}

/** 形状统计摘要：交给 AI 认这本书的标题写法 */
export async function buildPatternSummary(
  index: LineIndex,
  parser: TxtParser,
  book: { title: string; author?: string | null; fileSize: number },
): Promise<string> {
  const totalChars = index.charsBefore(index.totalLines);
  const groups = new Map<string, ShortLine[]>();
  for (const line of index.shortLines) {
    const shape = lineShape(line.text);
    const g = groups.get(shape);
    if (g) g.push(line);
    else groups.set(shape, [line]);
  }
  const classes: ShapeClass[] = [];
  for (const [shape, lines] of groups) {
    if (lines.length < MIN_CLASS_COUNT) continue;
    const gaps: number[] = [];
    for (let i = 1; i < lines.length; i++) gaps.push(lines[i].lineNo - lines[i - 1].lineNo);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const variance = gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length;
    const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
    classes.push({ shape, lines, cv, score: lines.length / (1 + cv) });
  }
  classes.sort((a, b) => b.score - a.score);

  const head: string[] = [];
  head.push(`【书籍】书名：${book.title}${book.author ? `；作者：${book.author}` : ''}；文件大小：${book.fileSize} 字节；总行数：${index.totalLines}；非空行：${index.nonEmptyLines}；总字数约：${totalChars}`);
  head.push('【说明】下面按「写法形状」统计全书 ≤60 字的短行。形状里 # 表示编号（中文数字 / 阿拉伯 / 全角），… 表示其后的章名或正文，·空格 / ·全角空格 为分隔符。每类给出出现次数、首末位置（行号 / 占全书字数百分比）、平均间隔（行 / 字）、均匀度（间隔越均匀越像章节标题）和头 / 中 / 尾样例。按「次数 × 均匀度」从高到低排列。');
  const chapters = await parser.getChapters();
  head.push(`【现有规则对照】规则切出 ${chapters.length} 章；${chapters.length > 0 && chapters.every(c => /^第 \d+ 段$/.test(c.title)) ? '已退回按「第 N 段」均分（说明规则没认出标题）' : '未退回「第 N 段」'}；前几个规则标题：${chapters.slice(0, 8).map(c => `「${c.title}」`).join('')}`);
  const header = head.join('\n');

  const sections: string[] = [];
  let len = header.length + 20;
  for (const c of classes.slice(0, MAX_CLASSES)) {
    const first = c.lines[0];
    const last = c.lines[c.lines.length - 1];
    const span = c.lines.length - 1;
    const lineGap = span > 0 ? Math.round((last.lineNo - first.lineNo) / span) : 0;
    const charGap = span > 0 ? Math.round((index.charsBefore(last.lineNo) - index.charsBefore(first.lineNo)) / span) : 0;
    const evenness = c.cv < 0.3 ? '很均匀' : c.cv < 0.8 ? '较均匀' : '不均匀';
    const samples = pickSamples(c.lines).map(s => `    第${s.lineNo + 1}行：${s.text}`).join('\n');
    const section = `形状「${c.shape}」 出现 ${c.lines.length} 次；首 第${first.lineNo + 1}行（${percent(index.charsBefore(first.lineNo), totalChars)}），末 第${last.lineNo + 1}行（${percent(index.charsBefore(last.lineNo), totalChars)}）；平均间隔 ${lineGap} 行 / ${charGap} 字；${evenness}（变异系数 ${c.cv.toFixed(2)}）\n${samples}`;
    if (len + section.length + 1 > MAX_SUMMARY_CHARS) break;
    sections.push(section);
    len += section.length + 1;
  }
  return `${header}\n【形状统计】共 ${classes.length} 类（出现 ≥${MIN_CLASS_COUNT} 次），列出 ${sections.length} 类\n${sections.join('\n')}`.slice(0, MAX_SUMMARY_CHARS);
}
