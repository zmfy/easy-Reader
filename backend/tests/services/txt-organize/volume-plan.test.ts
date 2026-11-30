import Database from 'better-sqlite3';
import { aiManager } from '../../../src/ai/ai-manager';
import { Candidate } from '../../../src/services/txt-organize/candidates';
import { judgeRetry, Label, LabelType } from '../../../src/services/txt-organize/judge';
import { buildOutline } from '../../../src/services/txt-organize/outline';
import { dropBaselessVolumes, planVolumes, validatePlan, VOLUME_PLAN_INSTRUCTIONS } from '../../../src/services/txt-organize/volume-plan';

const db = new Database(':memory:');
const book = { title: '测试书', author: '某作者' };

const cand = (id: number, text: string): Candidate => ({
  id, lineNo: id * 10, byteStart: id * 100, byteEnd: id * 100 + 50, text,
  bodyChars: 1000, bodyLines: 10, prevSnippet: '前', nextSnippet: '后', ruleHint: 'heading',
});
const build = (rows: Array<[string, LabelType]>, extra: Record<number, Partial<Label>> = {}) => {
  const candidates = rows.map(([t], i) => cand(i, t));
  const labels: Label[] = rows.map(([, type], i) => ({ id: i, type, ...extra[i] }));
  return { candidates, labels, outline: buildOutline(candidates, labels)! };
};
const J = (groups: unknown[]) => JSON.stringify({ groups, notes: [] });

// 0 卷标题 / 1-2 章 / 3 卷标题 / 4-5 章
const twoVolumes = () => build([
  ['第一卷 精绝古城', 'volume'], ['第一章 初入', 'chapter'], ['第二章 深入', 'chapter'],
  ['第二卷 云南虫谷', 'volume'], ['第三章 再入', 'chapter'], ['第四章 出谷', 'chapter'],
]);

describe('validatePlan', () => {
  it('accepts valid plan', () => {
    const { candidates, labels, outline } = twoVolumes();
    const r = validatePlan(J([{ type: 'volume', startId: 0, name: '精绝古城' }, { type: 'volume', startId: 3, name: '云南虫谷' }]), candidates, labels, outline);
    expect(r).toEqual({ groups: [{ type: 'volume', startId: 0, name: '精绝古城' }, { type: 'volume', startId: 3, name: '云南虫谷' }] });
  });

  it('rejects unparsable', () => {
    const { candidates, labels, outline } = twoVolumes();
    expect(validatePlan('不是 JSON', candidates, labels, outline)).toHaveProperty('error');
    expect(validatePlan('{"groups":"x"}', candidates, labels, outline)).toHaveProperty('error');
  });

  it('rejects startId not in outline', () => {
    const rows: Array<[string, LabelType]> = [['第一卷 甲', 'volume']];
    for (let i = 1; i <= 6; i++) rows.push([`第${i}章 标题`, 'chapter']);
    const { candidates, labels, outline } = build(rows);
    expect(outline.ids.has(3)).toBe(false);
    const r = validatePlan(J([{ type: 'volume', startId: 3, name: '' }]), candidates, labels, outline);
    expect(r).toHaveProperty('error');
    expect((r as { error: string }).error).toContain('不在提纲里');
  });

  it('rejects non-increasing', () => {
    const { candidates, labels, outline } = twoVolumes();
    const r = validatePlan(J([{ type: 'volume', startId: 3, name: '' }, { type: 'volume', startId: 0, name: '' }]), candidates, labels, outline);
    expect((r as { error: string }).error).toContain('严格递增');
  });

  it('shifts end marker start to next chapter', () => {
    const { candidates, labels, outline } = build([
      ['第一卷 甲', 'volume'], ['第一章 a', 'chapter'], ['第一卷（完）', 'noise'], ['第二章 b', 'chapter'],
    ]);
    const r = validatePlan(J([{ type: 'volume', startId: 0, name: '' }, { type: 'volume', startId: 2, name: '' }]), candidates, labels, outline);
    expect(r).toEqual({ groups: [{ type: 'volume', startId: 0, name: '' }, { type: 'volume', startId: 3, name: '' }] });
  });

  it('rejects dropping all volumes when batch had volumes', () => {
    const { candidates, labels, outline } = twoVolumes();
    expect(validatePlan(J([]), candidates, labels, outline)).toHaveProperty('error');
    const t = build([['第一章 a', 'chapter'], ['第二章 b', 'chapter']], { 0: { volumeTitle: '甲' } });
    expect(validatePlan(J([]), t.candidates, t.labels, t.outline)).toHaveProperty('error');
  });

  it('accepts empty when batch had no volumes', () => {
    const { candidates, labels, outline } = build([['第一章 a', 'chapter'], ['第二章 b', 'chapter']]);
    expect(validatePlan(J([]), candidates, labels, outline)).toEqual({ groups: [] });
  });

  it('rejects more than 3 chapters before first volume', () => {
    const rows: Array<[string, LabelType]> = [];
    for (let i = 1; i <= 4; i++) rows.push([`第${i}章 x${i}`, 'chapter']);
    rows.push(['第一卷 甲', 'volume'], ['第五章 y', 'chapter']);
    const { candidates, labels, outline } = build(rows);
    const r = validatePlan(J([{ type: 'volume', startId: 4, name: '' }]), candidates, labels, outline);
    expect((r as { error: string }).error).toContain('之前还有 4 个章节行');
  });

  it('allows 3 chapters before first volume', () => {
    const rows: Array<[string, LabelType]> = [];
    for (let i = 1; i <= 3; i++) rows.push([`第${i}章 x${i}`, 'chapter']);
    rows.push(['第一卷 甲', 'volume'], ['第四章 y', 'chapter']);
    const { candidates, labels, outline } = build(rows);
    expect(validatePlan(J([{ type: 'volume', startId: 3, name: '' }]), candidates, labels, outline)).toHaveProperty('groups');
  });

  it('clears name not in source', () => {
    const { candidates, labels, outline } = twoVolumes();
    const r = validatePlan(J([{ type: 'volume', startId: 0, name: '第三卷' }]), candidates, labels, outline) as { groups: { name: string }[] };
    expect(r.groups[0].name).toBe('');
  });

  it('clears section-label name', () => {
    const { candidates, labels, outline } = build([['正文卷', 'volume'], ['第一章 a', 'chapter']]);
    const r = validatePlan(J([{ type: 'volume', startId: 0, name: '正文' }]), candidates, labels, outline) as { groups: { name: string }[] };
    expect(r.groups[0].name).toBe('');
    const r2 = validatePlan(J([{ type: 'volume', startId: 0, name: '正文卷' }]), candidates, labels, outline) as { groups: { name: string }[] };
    expect(r2.groups[0].name).toBe('');
    const w = build([['作品相关', 'volume'], ['第一章 a', 'chapter']]);
    const r3 = validatePlan(J([{ type: 'volume', startId: 0, name: '作品相关' }]), w.candidates, w.labels, w.outline) as { groups: { name: string }[] };
    expect(r3.groups[0].name).toBe('');
  });

  it('keeps paired brackets in name', () => {
    const { candidates, labels, outline } = build([['第一卷 风起（上）', 'volume'], ['第一章 a', 'chapter']]);
    const r = validatePlan(J([{ type: 'volume', startId: 0, name: '风起（上）' }]), candidates, labels, outline) as { groups: { name: string }[] };
    expect(r.groups[0].name).toBe('风起（上）');
    const b = build([['七玄门风云（一）', 'volume'], ['第一章 a', 'chapter']]);
    const r2 = validatePlan(J([{ type: 'volume', startId: 0, name: '七玄门风云（一）' }]), b.candidates, b.labels, b.outline) as { groups: { name: string }[] };
    expect(r2.groups[0].name).toBe('七玄门风云（一）');
  });

  it('does not treat titles merely containing 完 as end markers', () => {
    const { candidates, labels, outline } = build([['第三卷 完美落幕', 'volume'], ['第一章 a', 'chapter']]);
    expect(validatePlan(J([{ type: 'volume', startId: 0, name: '完美落幕' }]), candidates, labels, outline))
      .toEqual({ groups: [{ type: 'volume', startId: 0, name: '完美落幕' }] });
    const c = build([['《完美世界》第一章 石村', 'chapter'], ['第五十章 部队完成集结', 'chapter']]);
    expect(validatePlan(J([{ type: 'volume', startId: 0, name: '' }, { type: 'volume', startId: 1, name: '' }]), c.candidates, c.labels, c.outline))
      .toEqual({ groups: [{ type: 'volume', startId: 0, name: '' }, { type: 'volume', startId: 1, name: '' }] });
  });

  it('shifts bracketed end-marker variants', () => {
    for (const m of ['第二卷(完)', '（第三卷完）', '(第四卷完)']) {
      const { candidates, labels, outline } = build([['第一卷 甲', 'volume'], ['第一章 a', 'chapter'], [m, 'noise'], ['第二章 b', 'chapter']]);
      expect(validatePlan(J([{ type: 'volume', startId: 0, name: '' }, { type: 'volume', startId: 2, name: '' }]), candidates, labels, outline))
        .toEqual({ groups: [{ type: 'volume', startId: 0, name: '' }, { type: 'volume', startId: 3, name: '' }] });
    }
  });

  it('strips book-title marks', () => {
    const { candidates, labels, outline } = build([['《精绝古城》', 'volume'], ['第一章 a', 'chapter']]);
    const r = validatePlan(J([{ type: 'volume', startId: 0, name: '《精绝古城》' }]), candidates, labels, outline) as { groups: { name: string }[] };
    expect(r.groups[0].name).toBe('精绝古城');
  });
});

describe('planVolumes', () => {
  const realDelays = judgeRetry.delaysMs;
  beforeEach(() => { judgeRetry.delaysMs = []; jest.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { judgeRetry.delaysMs = realDelays; jest.restoreAllMocks(); });

  const good = J([{ type: 'volume', startId: 0, name: '精绝古城' }, { type: 'volume', startId: 3, name: '云南虫谷' }]);
  const bad = J([{ type: 'volume', startId: 99, name: '' }]);

  it('prompt contains 全书目录提纲', () => {
    expect(VOLUME_PLAN_INSTRUCTIONS).toContain('全书目录提纲');
  });

  it('asks again with reason then succeeds', async () => {
    const { candidates, labels } = twoVolumes();
    const chat = jest.spyOn(aiManager, 'chat').mockResolvedValueOnce(bad).mockResolvedValueOnce(good);
    const r = await planVolumes(candidates, labels, book, db);
    expect(r.plan).toHaveLength(2);
    expect(r.notes).toContain('全书定卷：AI 定出 0 部 2 卷');
    expect(chat).toHaveBeenCalledTimes(2);
    expect(chat.mock.calls[1][0]).toContain('startId 99 不在提纲里');
  });

  it('falls back after second failure', async () => {
    const { candidates, labels } = twoVolumes();
    jest.spyOn(aiManager, 'chat').mockResolvedValue(bad);
    const r = await planVolumes(candidates, labels, book, db);
    expect(r.plan).toBeNull();
    expect(r.notes[0]).toContain('全书定卷未采用');
    expect(r.notes[0]).toContain('不在提纲里');
  });

  it('falls back when outline too long', async () => {
    const rows: Array<[string, LabelType]> = [];
    for (let i = 0; i < 1600; i++) rows.push([`第${i}章 t`, i % 2 ? 'chapter' : 'volume']);
    const { candidates, labels } = build(rows);
    const chat = jest.spyOn(aiManager, 'chat');
    const r = await planVolumes(candidates, labels, book, db);
    expect(r.plan).toBeNull();
    expect(r.notes[0]).toContain('提纲过长');
    expect(chat).not.toHaveBeenCalled();
  });

  it('falls back when AI call fails', async () => {
    const { candidates, labels } = twoVolumes();
    jest.spyOn(aiManager, 'chat').mockRejectedValue(new Error('boom'));
    const r = await planVolumes(candidates, labels, book, db);
    expect(r.plan).toBeNull();
    expect(r.notes[0]).toContain('boom');
  });
});

describe('dropBaselessVolumes', () => {
  const run = (rows: Array<[string, LabelType]>, groups: Array<{ type: 'part' | 'volume'; startId: number; name: string }>) => {
    const { candidates, labels } = build(rows);
    return dropBaselessVolumes(groups, candidates, labels);
  };

  it('drops unnamed volume starting mid-run', () => {
    const r = run(
      [['第一卷 甲', 'volume'], ['第1章 a', 'chapter'], ['第2章 b', 'chapter'], ['第3章 c', 'chapter']],
      [{ type: 'volume', startId: 0, name: '甲' }, { type: 'volume', startId: 2, name: '' }],
    );
    expect(r).toEqual([{ type: 'volume', startId: 0, name: '甲' }]);
  });

  it('keeps unnamed volume after end marker', () => {
    const groups = [{ type: 'volume' as const, startId: 0, name: '' }, { type: 'volume' as const, startId: 2, name: '' }];
    expect(run([['第1章 a', 'chapter'], ['第一卷（完）', 'noise'], ['第2章 b', 'chapter']], groups)).toEqual(groups);
  });

  it('keeps unnamed volume on prefix change', () => {
    const groups = [{ type: 'volume' as const, startId: 0, name: '' }, { type: 'volume' as const, startId: 1, name: '' }];
    expect(run([['甲之一 第1章 a', 'chapter'], ['乙之二 第1章 b', 'chapter']], groups)).toEqual(groups);
  });

  it('keeps unnamed volume on heading line', () => {
    const groups = [{ type: 'volume' as const, startId: 0, name: '甲' }, { type: 'volume' as const, startId: 2, name: '' }];
    expect(run([['第一卷 甲', 'volume'], ['第1章 a', 'chapter'], ['第三卷', 'volume'], ['第2章 b', 'chapter']], groups)).toEqual(groups);
  });

  it('validatePlan drops baseless unnamed volume', () => {
    const { candidates, labels, outline } = build([
      ['第一卷 甲', 'volume'], ['第1章 a', 'chapter'], ['第2章 b', 'chapter'], ['第3章 c', 'chapter'], ['第4章 d', 'chapter'],
    ]);
    const r = validatePlan(J([{ type: 'volume', startId: 0, name: '甲' }, { type: 'volume', startId: 4, name: '' }]), candidates, labels, outline);
    expect(r).toEqual({ groups: [{ type: 'volume', startId: 0, name: '甲' }] });
  });
});
