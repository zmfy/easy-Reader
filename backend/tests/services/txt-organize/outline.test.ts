import { Candidate } from '../../../src/services/txt-organize/candidates';
import { Label, LabelType } from '../../../src/services/txt-organize/judge';
import { buildOutline, chapterPrefix, isMarkerLine } from '../../../src/services/txt-organize/outline';

function make(rows: Array<[string, LabelType]>) {
  const candidates: Candidate[] = [];
  const labels: Label[] = [];
  rows.forEach(([text, type], id) => {
    candidates.push({
      id, lineNo: id + 1, byteStart: 0, byteEnd: 0, text,
      bodyChars: 100, bodyLines: 1, prevSnippet: '', nextSnippet: '', ruleHint: 'none',
    });
    labels.push({ id, type });
  });
  return { candidates, labels };
}

const chapters = (n: number, prefix = '') => Array.from({ length: n }, (_, i): [string, LabelType] => [`${prefix}第${i + 1}章 标题`, 'chapter']);

describe('outline', () => {
  it('includes structural and marker lines', () => {
    const { candidates, labels } = make([
      ['第一卷（完）', 'noise'], ['《仙木奇缘》', 'noise'], ['他走了', 'noise'], ['第一章 开始', 'chapter'],
    ]);
    const o = buildOutline(candidates, labels)!;
    expect(o.text).toContain('第一卷（完）');
    expect(o.text).toContain('《仙木奇缘》');
    expect(o.text).not.toContain('他走了');
    expect(o.text).toContain('#3\tchapter\t第一章 开始\tbodyChars=100');
  });

  it('chapterPrefix', () => {
    expect(chapterPrefix('第一百七十五章 说')).toBe('');
    expect(chapterPrefix('《鬼吹灯之龙岭迷窟》 第四十八章 香鞋')).toBe('《鬼吹灯之龙岭迷窟》');
    expect(chapterPrefix('第一卷 风起 第三章 x')).toBe('第一卷风起');
    expect(chapterPrefix('183 古格银眼')).toBe('');
    expect(chapterPrefix('楔子')).toBeNull();
  });

  it('isMarkerLine', () => {
    expect(isMarkerLine('第二部 x')).toBe(true);
    expect(isMarkerLine('《书名》')).toBe(true);
    expect(isMarkerLine('他走了')).toBe(false);
  });

  it('folds same-prefix runs', () => {
    const { candidates, labels } = make(chapters(20));
    const o = buildOutline(candidates, labels)!;
    expect(o.text).toContain('第1章');
    expect(o.text).toContain('第20章');
    expect(o.text).toContain('…（省略 18 章）');
    expect(o.ids.size).toBe(2);
    expect(o.ids.has(0) && o.ids.has(19)).toBe(true);
    expect(o.lineCount).toBe(3);
  });

  it('prefix change starts new run', () => {
    const { candidates, labels } = make([...chapters(10, '《A》'), ...chapters(10, '《B》')]);
    const o = buildOutline(candidates, labels)!;
    expect(o.text).toContain('《A》第10章');
    expect(o.text).toContain('《B》第1章');
    expect(o.text).not.toContain('《A》第5章');
    expect(o.text).not.toContain('《B》第5章');
    expect(o.text.match(/…（省略 8 章）/g)).toHaveLength(2);
  });

  it('folds chapters whose title contains 部', () => {
    const { candidates, labels } = make(Array.from({ length: 10 }, (_, i): [string, LabelType] => [`第${i + 1}章 内部消息`, 'chapter']));
    const o = buildOutline(candidates, labels)!;
    expect(o.text).toContain('…（省略 8 章）');
    expect(o.ids.size).toBe(2);
  });

  it('keeps neighbours of marker', () => {
    const rows = chapters(20);
    rows.splice(10, 0, ['第一卷（完）', 'noise']);
    const { candidates, labels } = make(rows);
    const o = buildOutline(candidates, labels)!;
    expect(o.text).toContain('第10章');
    expect(o.text).toContain('第11章');
    expect(o.text).toContain('第一卷（完）');
  });

  it('returns null when too long', () => {
    const rows = Array.from({ length: 2000 }, (_, i): [string, LabelType] => [`《书${i}》第1章 x`, 'chapter']);
    const { candidates, labels } = make(rows);
    expect(buildOutline(candidates, labels)).toBeNull();
  });
});
