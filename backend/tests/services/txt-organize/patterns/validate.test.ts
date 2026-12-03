import { LineIndex } from '../../../../src/services/txt-organize/patterns/summary';
import {
  HeadingPattern,
  validatePattern,
} from '../../../../src/services/txt-organize/patterns/validate';

/** 由行数组直接构造 LineIndex（与 buildLineIndex 同语义） */
function mkIndex(lines: string[]): LineIndex {
  const shortLines: { lineNo: number; text: string }[] = [];
  const nos: number[] = [];
  const cumBefore: number[] = [];
  let cum = 0;
  lines.forEach((raw, i) => {
    const text = raw.trim();
    if (!text) return;
    nos.push(i + 1);
    cumBefore.push(cum);
    cum += text.length;
    if (text.length <= 60) shortLines.push({ lineNo: i + 1, text });
  });
  return {
    shortLines,
    nonEmptyLines: nos.length,
    totalLines: lines.length,
    charsBefore: (lineNo: number) => {
      const k = nos.findIndex(n => n >= lineNo);
      return k >= 0 ? cumBefore[k] : cum;
    },
  };
}

const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
const BODY = '这是一段很长的正文，'.repeat(40); // 400 字
const book = (heads: string[], body = BODY) => mkIndex(heads.flatMap(h => [h, body]));
const xiyou = (): string[] => {
  const out: string[] = [];
  for (const v of ['上卷', '下卷']) for (let i = 0; i < 10; i++) out.push(`${v} 第${CN[i]}回　某某某某　某某某某`);
  return out;
};
const lineOf = (heads: string[], k: number) => k * 2 + 1;
const pat = (over: Partial<HeadingPattern> = {}): HeadingPattern => ({
  role: 'chapter',
  regex: '^(?<vol>[上下]卷)\\s*(?<num>第[一二三四五六七八九十]+回)',
  examples: ['上卷 第一回　某某某某　某某某某'],
  ...over,
});
const none = new Set<number>();

describe('validatePattern', () => {
  it('卷标题行允许编号重新开始（restartLineNos）', () => {
    const lines: string[] = [];
    for (const v of ['第一卷', '第二卷']) {
      lines.push(v, BODY);
      for (let i = 0; i < 4; i++) lines.push(`第${CN[i]}章 标题`, BODY);
    }
    lines.push(...Array(200).fill(BODY));
    const idx = mkIndex(lines);
    const p = pat({ regex: '^(?<num>第[一二三四五六七八九十]+章)', examples: ['第一章 标题'] });
    expect(validatePattern(p, idx, none).ok).toBe(false);
    const volLines = idx.shortLines.filter(l => /^第.卷$/.test(l.text)).map(l => l.lineNo);
    expect(validatePattern(p, idx, none, volLines).problems).toEqual([]);
  });

  it('没有例子 → 不合格', () => {
    const idx = mkIndex([...xiyou().flatMap(h => [h, BODY]), ...Array(400).fill(BODY)]);
    const c = validatePattern(pat({ examples: [] }), idx, none);
    expect(c.ok).toBe(false);
    expect(c.problems.join('\n')).toContain('没有给出原文例子');
  });

  it('西游记式写法合格：上卷/下卷+第X回，vol 分组、编号连续', () => {
    const heads = xiyou();
    // 书里混些正文行，保证占比 <5%
    const idx = mkIndex([...heads.flatMap(h => [h, BODY]), ...Array(400).fill(BODY)]);
    const c = validatePattern(pat({ examples: [heads[0], heads[15]] }), idx, none);
    expect(c.problems).toEqual([]);
    expect(c.ok).toBe(true);
    expect(c.matches).toHaveLength(20);
    expect(c.matches[0]).toMatchObject({ lineNo: 1, num: 1, vol: '上卷' });
    expect(c.matches[19]).toMatchObject({ num: 10, vol: '下卷' });
  });

  it('vol 变化时编号重新从一开始不算乱序；同卷内跳回算乱序', () => {
    const ok = validatePattern(pat(), mkIndex(xiyou().flatMap(h => [h, BODY, ...Array(40).fill(BODY)])), none);
    expect(ok.ok).toBe(true);
    const heads = ['上卷 第一回 甲', '上卷 第二回 乙', '上卷 第三回 丙', '上卷 第一回 丁', '上卷 第二回 戊', '上卷 第三回 己'];
    const bad = validatePattern(pat(), mkIndex(heads.flatMap(h => [h, BODY, ...Array(40).fill(BODY)])), none);
    expect(bad.ok).toBe(false);
    expect(bad.problems.join('\n')).toContain('第 85 行『上卷 第三回 丙』后跳回');
    expect(bad.problems.join('\n')).toContain('卷名没变');
  });

  it('不能编译 / 超长 / 嵌套量词 (a+)+ 被拒绝，且执行不超时', () => {
    const idx = mkIndex([...Array(300).fill('a'.repeat(40) + '!'), 'x']);
    const t0 = Date.now();
    const nested = validatePattern(pat({ regex: '^(a+)+$' }), idx, none);
    const nested2 = validatePattern(pat({ regex: '^(.*)*b' }), idx, none);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(nested.ok).toBe(false);
    expect(nested.problems[0]).toContain('嵌套量词');
    expect(nested2.ok).toBe(false);
    const adv = mkIndex([...Array(100).fill('a'.repeat(59) + '!'), 'aaaa', 'x']);
    for (const regex of ['^((a+))+$', '^(a{1,}){2,}$', '^(?:a{1,30}){1,30}$', '^(a|aa)+$']) {
      const t1 = Date.now();
      const r = validatePattern(pat({ regex, examples: ['aaaa'] }), adv, none);
      expect(Date.now() - t1).toBeLessThan(2000);
      expect(r.ok).toBe(false);
      expect(r.problems.join()).toContain('执行超时');
    }
    // 不回溯的写法正常执行
    expect(validatePattern(pat({ regex: '^(\\w|\\d)+$', examples: ['x'] }), adv, none).problems.join()).not.toContain('执行超时');
    const bad = validatePattern(pat({ regex: '^(第' }), idx, none);
    expect(bad.ok).toBe(false);
    expect(bad.problems[0]).toContain('无法编译');
    const long = validatePattern(pat({ regex: '^第' + '一'.repeat(250) }), idx, none);
    expect(long.ok).toBe(false);
    expect(long.problems[0]).toContain('过长');
  });

  it('示例不在书中或不被正则匹配 → 不合格并指出是哪个示例', () => {
    const heads = xiyou();
    const idx = mkIndex([...heads.flatMap(h => [h, BODY]), ...Array(400).fill(BODY)]);
    const c = validatePattern(pat({ examples: [heads[0], '上卷 第九十回 不存在', '下卷 第一回'] }), idx, none);
    expect(c.ok).toBe(false);
    expect(c.problems.join('\n')).toContain('示例 2『上卷 第九十回 不存在』在书中找不到');
    const c2 = validatePattern(pat({ regex: '^下卷', examples: [heads[0]] }), idx, none);
    expect(c2.problems.join('\n')).toContain('匹配不上自己的示例 1');
  });

  it('宽泛写法 ^第 匹配超过 5% 非空行 → 不合格', () => {
    const lines = Array.from({ length: 100 }, (_, i) => (i % 5 === 0 ? `第${i}个故事的开头` : BODY));
    const c = validatePattern(pat({ regex: '^第' }), mkIndex(lines), none);
    expect(c.ok).toBe(false);
    expect(c.problems.join('\n')).toContain('太宽泛');
  });

  it('chapter 匹配少于 3 行 → 不合格；volume 写法 2 行合格', () => {
    const heads = ['上卷 第一回 甲', '上卷 第二回 乙'];
    const idx = mkIndex([...heads.flatMap(h => [h, BODY]), ...Array(300).fill(BODY)]);
    const c = validatePattern(pat(), idx, none);
    expect(c.ok).toBe(false);
    expect(c.problems.join('\n')).toContain('只匹配到 2 行');
    const v = validatePattern(pat({ role: 'volume', regex: '^上卷', examples: [heads[0]] }), idx, none);
    expect(v.problems).toEqual([]);
    expect(v.ok).toBe(true);
  });

  it('章长中位数 < 300 或空章 > 20% → 不合格', () => {
    const heads = Array.from({ length: 6 }, (_, i) => `第${CN[i]}回 标题`);
    const pad = Array(200).fill(BODY);
    const shortCh = validatePattern(pat({ regex: '^第.回', examples: [] }), mkIndex([...heads.flatMap(h => [h, '短短的一句。']), ...pad]), none);
    expect(shortCh.problems.join('\n')).toContain('中位数只有');
    const emptyCh = validatePattern(
      pat({ regex: '^第.回' }),
      mkIndex([...heads.flatMap((h, i) => (i < 3 ? [h] : [h, BODY, BODY])), ...pad]),
      none,
    );
    expect(emptyCh.problems.join('\n')).toContain('0 字');
  });

  it('全部匹配行都已在现有候选里 → 不合格（无增量）', () => {
    const heads = xiyou();
    const idx = mkIndex([...heads.flatMap(h => [h, BODY]), ...Array(400).fill(BODY)]);
    const existing = new Set(heads.map((_, k) => lineOf(heads, k)));
    const c = validatePattern(pat(), idx, existing);
    expect(c.ok).toBe(false);
    expect(c.problems.join('\n')).toContain('没有新增标题');
    existing.delete(1);
    expect(validatePattern(pat(), idx, existing).ok).toBe(true);
  });

  it('num 超过一半解析不出 → 视为无 num，不做乱序检查', () => {
    const heads = ['第Q回 甲', '第Z回 乙', '第Y回 丙', '第X回 丁', '第一回 戊'];
    const idx = mkIndex([...heads.flatMap(h => [h, BODY]), ...Array(300).fill(BODY)]);
    const c = validatePattern(pat({ regex: '^(?<num>第[A-Z一]回)', examples: [heads[0]] }), idx, none);
    expect(c.problems).toEqual([]);
    expect(c.matches.every(m => m.num === undefined)).toBe(true);
  });

  it('全角阿拉伯数字也能解析编号', () => {
    const heads = ['第１章 甲', '第２章 乙', '第３章 丙'];
    const idx = mkIndex([...heads.flatMap(h => [h, BODY]), ...Array(200).fill(BODY)]);
    const c = validatePattern(pat({ regex: '^(?<num>第[０-９]+章)', examples: [heads[0]] }), idx, none);
    expect(c.matches.map(m => m.num)).toEqual([1, 2, 3]);
    expect(c.ok).toBe(true);
  });
});
