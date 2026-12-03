import vm from 'vm';
import { chapterNumberValue } from '../../../plugins/parser-txt';
import type { LineIndex } from './summary';

export interface HeadingPattern {
  role: 'chapter' | 'volume' | 'part';
  regex: string;
  examples: string[];
  /** 行内带的卷 / 部名所在的命名分组，默认 vol */
  volumeGroup?: string;
}

export interface PatternMatch {
  lineNo: number;
  text: string;
  num?: number;
  vol?: string;
}

export interface PatternCheck {
  pattern: HeadingPattern;
  ok: boolean;
  /** 给 AI 看的具体问题（中文，含行号和原文） */
  problems: string[];
  matches: PatternMatch[];
}

export const MAX_REGEX_LEN = 200;
export const MIN_CHAPTER_MATCHES = 3;
export const MAX_CHAPTER_RATIO = 0.05;
export const MAX_DISORDER_RATIO = 0.1;
export const MIN_MEDIAN_CHAPTER_CHARS = 300;
export const MAX_EMPTY_CHAPTER_RATIO = 0.2;
export const MIN_GROUP_MATCHES = 2;
export const MAX_GROUP_RATIO = 0.01;
/** 执行 AI 正则（整个匹配循环 + 示例检查）的总时限，防灾难性回溯 */
export const REGEX_TIMEOUT_MS = 500;

/** 每类问题最多列几条具体例子，避免反馈过长 */
const MAX_LISTED = 3;
/** 量词组再被量词修饰，如 (a+)+ (.*)* (\d+){2,} */
const NESTED_QUANTIFIER_RE = /\([^)]*[+*][^)]*\)[+*{]/;
const FULLWIDTH_DIGIT_RE = /[０-９]/g;

const median = (nums: number[]): number => {
  const s = [...nums].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2;
};

/** 编号文字 → 数值：去掉「第」和单位字，全角数字转半角；解析不出为 undefined */
function parseNum(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const s = raw
    .replace(FULLWIDTH_DIGIT_RE, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/^第/, '')
    .replace(/[章节回卷集部篇册话幕]$/, '')
    .trim();
  if (!s) return undefined;
  const n = chapterNumberValue(s);
  return Number.isNaN(n) ? undefined : n;
}

/** 验收一条 AI 提出的标题写法（spec 5.4）；existingLineNos 为现有候选行的行号 */
export function validatePattern(p: HeadingPattern, index: LineIndex, existingLineNos: Set<number>,
  restartLineNos: number[] = [],
): PatternCheck {
  const problems: string[] = [];
  const fail = (): PatternCheck => ({ pattern: p, ok: false, problems, matches: [] });
  const label = `写法「${p.regex}」`;

  // 1. 安全：长度、嵌套量词、可编译（匹配前拒绝，不执行）
  if (typeof p.regex !== 'string' || !p.regex) {
    problems.push('写法的 regex 为空');
    return fail();
  }
  if (p.regex.length > MAX_REGEX_LEN) {
    problems.push(`${label.slice(0, 40)}…过长（${p.regex.length} 字，上限 ${MAX_REGEX_LEN}），请简化`);
    return fail();
  }
  if (NESTED_QUANTIFIER_RE.test(p.regex)) {
    problems.push(`${label}含嵌套量词（量词组再被 + * {} 修饰，可能导致回溯卡死），请改写成不嵌套的形式`);
    return fail();
  }
  let re: RegExp;
  try {
    re = new RegExp(p.regex);
  } catch (e) {
    problems.push(`${label}无法编译：${(e as Error).message}`);
    return fail();
  }

  // 匹配与示例检查：全部在带硬超时的 vm 里一次执行（启发式拦不住所有回溯）
  const volGroup = p.volumeGroup || 'vol';
  const examples = (p.examples || []).map(ex => String(ex).trim());
  let matches: PatternMatch[] = [];
  let exampleHit: boolean[] = [];
  try {
    const sandbox = { src: p.regex, texts: index.shortLines.map(l => l.text), examples, volGroup };
    const out = vm.runInNewContext(
      `(function () {
        var re = new RegExp(src);
        var hits = [];
        for (var i = 0; i < texts.length; i++) {
          var m = re.exec(texts[i]);
          if (m) hits.push([i, (m.groups && m.groups.num) || '', (m.groups && m.groups[volGroup]) || '']);
        }
        var ex = [];
        for (var j = 0; j < examples.length; j++) ex.push(re.test(examples[j]));
        return JSON.stringify({ hits: hits, ex: ex });
      })()`,
      sandbox,
      { timeout: REGEX_TIMEOUT_MS },
    );
    const r = JSON.parse(out) as { hits: [number, string, string][]; ex: boolean[] };
    exampleHit = r.ex;
    for (const [i, num, vol] of r.hits) {
      const line = index.shortLines[i];
      const match: PatternMatch = { lineNo: line.lineNo, text: line.text };
      if (num) match.num = parseNum(num);
      if (vol) match.vol = vol;
      matches.push(match);
    }
  } catch (e) {
    problems.push(`${label}执行超时，可能有灾难性回溯，请简化正则`);
    return fail();
  }

  // 2. 例子对得上
  if (!examples.length) problems.push(`${label}没有给出原文例子`);
  const byText = new Set(index.shortLines.map(l => l.text));
  examples.forEach((t, i) => {
    if (!byText.has(t)) problems.push(`${label}的示例 ${i + 1}『${t}』在书中找不到（必须是书中原文行，去掉首尾空白后完全相同）`);
    else if (!exampleHit[i]) problems.push(`${label}匹配不上自己的示例 ${i + 1}『${t}』`);
  });

  // 3. 数量合理
  const isChapter = p.role === 'chapter';
  const minMatches = isChapter ? MIN_CHAPTER_MATCHES : MIN_GROUP_MATCHES;
  const maxRatio = isChapter ? MAX_CHAPTER_RATIO : MAX_GROUP_RATIO;
  if (matches.length < minMatches) {
    problems.push(`${label}只匹配到 ${matches.length} 行（至少需要 ${minMatches} 行）`);
  }
  const ratio = index.nonEmptyLines > 0 ? matches.length / index.nonEmptyLines : 0;
  if (ratio > maxRatio) {
    const eg = matches.slice(0, MAX_LISTED).map(m => `第 ${m.lineNo} 行『${m.text}』`).join('、');
    problems.push(
      `${label}匹配了 ${matches.length} 行，占非空行 ${(ratio * 100).toFixed(1)}%，超过上限 ${(maxRatio * 100).toFixed(0)}%，写法太宽泛，例如 ${eg}`,
    );
  }

  // 4. 编号基本递增（仅 chapter；超过一半解析不出视为无 num）
  if (isChapter) {
    const withNum = matches.filter(m => m.num !== undefined).length;
    if (withNum * 2 < matches.length) matches = matches.map(m => ({ ...m, num: undefined }));
    else {
      let prev: PatternMatch | undefined;
      let counted = 0;
      const disorders: string[] = [];
      let disorder = 0;
      for (const m of matches) {
        if (m.num === undefined) continue;
        counted++;
        if (prev && m.num <= (prev.num as number) && m.vol === prev.vol && !restartLineNos.some(n => n > prev!.lineNo && n < m.lineNo)) {
          disorder++;
          if (disorders.length < MAX_LISTED) {
            disorders.push(
              `${label}编号在第 ${prev.lineNo} 行『${prev.text}』后跳回第 ${m.lineNo} 行『${m.text}』，但卷名没变、中间也没有卷 / 部标题`,
            );
          }
        }
        prev = m;
      }
      if (counted > 1 && disorder / (counted - 1) > MAX_DISORDER_RATIO) {
        problems.push(...disorders, `${label}编号乱序共 ${disorder} 处，占 ${((disorder / (counted - 1)) * 100).toFixed(0)}%，超过上限 ${MAX_DISORDER_RATIO * 100}%`);
      }
    }

    // 5. 章长合理
    if (matches.length >= 2) {
      const end = index.totalLines + 1;
      const lens = matches.map((m, i) => {
        const next = i + 1 < matches.length ? matches[i + 1].lineNo : end;
        return index.charsBefore(next) - index.charsBefore(m.lineNo) - m.text.length;
      });
      const med = median(lens);
      if (med < MIN_MEDIAN_CHAPTER_CHARS) {
        problems.push(`${label}分出的章节中位数只有 ${med} 字（至少 ${MIN_MEDIAN_CHAPTER_CHARS} 字），章节被切得太碎，可能匹配到了正文或小标题`);
      }
      const emptyIdx = lens.map((l, i) => (l <= 0 ? i : -1)).filter(i => i >= 0);
      if (emptyIdx.length / lens.length > MAX_EMPTY_CHAPTER_RATIO) {
        const eg = emptyIdx.slice(0, MAX_LISTED).map(i => `第 ${matches[i].lineNo} 行『${matches[i].text}』`).join('、');
        problems.push(`${label}有 ${emptyIdx.length} 个章节正文为 0 字（占 ${((emptyIdx.length / lens.length) * 100).toFixed(0)}%），例如 ${eg}`);
      }
    }
  }

  // 6. 有增量
  if (matches.length > 0 && matches.every(m => existingLineNos.has(m.lineNo))) {
    problems.push(`${label}匹配到的 ${matches.length} 行都已在现有候选里，没有新增标题，不需要这条写法`);
  }

  return { pattern: p, ok: problems.length === 0, problems, matches };
}
