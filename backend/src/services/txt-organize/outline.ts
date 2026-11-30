import { Candidate } from './candidates';
import { Label } from './judge';
import { NUM_CHARS } from './structure';

/** 提纲行数上限，超过则放弃全书定卷 */
export const OUTLINE_MAX_LINES = 1500;

export interface Outline {
  text: string;
  /** 实际列出的候选 id */
  ids: Set<number>;
  lineCount: number;
}

const CHAPTER_NO_RE = new RegExp(`第\\s*${NUM_CHARS}\\s*[章节回集]`);
const LEADING_DIGITS_RE = /^[\d０-９]{1,4}(?![\d０-９])/;

/** 章号之前的前缀（去空白），用于判断同一段；无章号返回 null */
export function chapterPrefix(text: string): string | null {
  // 取第一个「第N章」：其前即为卷前缀 / 书名前缀
  const m = CHAPTER_NO_RE.exec(text);
  if (m) return text.slice(0, m.index).replace(/\s+/g, '');
  if (LEADING_DIGITS_RE.test(text)) return '';
  return null;
}

/** 原文含「卷」或「部」，或以「《」开头（任何标签） */
export function isMarkerLine(text: string): boolean {
  return /[卷部]/.test(text) || text.startsWith('《');
}

interface Item {
  c: Candidate;
  label: string;
  volumeTitle?: string;
  /** 可折叠的章行所属前缀，否则 null */
  foldPrefix: string | null;
}

function render(items: Item[], keep: boolean[]): Outline {
  const lines: string[] = [];
  const ids = new Set<number>();
  let skipped = 0;
  const flush = () => {
    if (skipped > 0) lines.push(`…（省略 ${skipped} 章）`);
    skipped = 0;
  };
  items.forEach((it, i) => {
    if (!keep[i]) { skipped++; return; }
    flush();
    ids.add(it.c.id);
    let line = `#${it.c.id}\t${it.label}\t${it.c.text}\tbodyChars=${it.c.bodyChars}`;
    if (it.volumeTitle) line += `\tvolumeTitle=${it.volumeTitle}`;
    lines.push(line);
  });
  flush();
  return { text: lines.join('\n'), ids, lineCount: lines.length };
}

/** 超过上限（已尽量折叠）时返回 null */
export function buildOutline(candidates: Candidate[], labels: Label[]): Outline | null {
  const labelById = new Map<number, Label>();
  for (const l of labels) labelById.set(l.id, l);

  const items: Item[] = [];
  for (const c of candidates) {
    const lab = labelById.get(c.id);
    if (!lab) continue;
    const structural = lab.type === 'part' || lab.type === 'volume' || lab.type === 'chapter';
    if (!structural && !isMarkerLine(c.text)) continue;
    const foldable = lab.type === 'chapter' && !lab.volumeTitle;
    items.push({ c, label: lab.type, volumeTitle: lab.volumeTitle, foldPrefix: foldable ? chapterPrefix(c.text) : null });
  }

  // 连续、同前缀的可折叠章行为一段
  const runs: Array<[number, number]> = [];
  for (let i = 0; i < items.length; ) {
    const p = items[i].foldPrefix;
    let j = i;
    if (p !== null) while (j + 1 < items.length && items[j + 1].foldPrefix === p) j++;
    runs.push([i, j]);
    i = j + 1;
  }

  // 先保留段首段尾；宽松模式另外保留紧挨非折叠行前后各 1 行
  const build = (withNeighbours: boolean): Outline => {
    const keep = new Array<boolean>(items.length).fill(false);
    for (const [s, e] of runs) { keep[s] = true; keep[e] = true; }
    // 注意：紧挨非折叠行的邻行本来就是段首/段尾，所以目前 tight 与 loose 结果相同，第二轮实际是空操作，由 null 兜底
    if (withNeighbours) {
      items.forEach((it, i) => {
        if (it.foldPrefix !== null) return;
        if (i > 0) keep[i - 1] = true;
        if (i + 1 < items.length) keep[i + 1] = true;
      });
    }
    return render(items, keep);
  };

  const loose = build(true);
  if (loose.lineCount <= OUTLINE_MAX_LINES) return loose;
  const tight = build(false);
  return tight.lineCount <= OUTLINE_MAX_LINES ? tight : null;
}
