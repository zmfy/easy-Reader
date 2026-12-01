import Database from 'better-sqlite3';
import { aiManager } from '../../../src/ai/ai-manager';
import { Candidate } from '../../../src/services/txt-organize/candidates';
import { judgeRetry, Label, LabelType } from '../../../src/services/txt-organize/judge';
import { buildOutline } from '../../../src/services/txt-organize/outline';
import { dropBaselessVolumes, planVolumes, validateKnownVolumes, validatePlan, VOLUME_PLAN_INSTRUCTIONS } from '../../../src/services/txt-organize/volume-plan';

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

describe('validateKnownVolumes', () => {
  const jianlai = () => build([
    ['第一卷 笼中雀', 'volume'], ['第一卷 笼中雀 第一章 惊蛰', 'chapter'], ['第一卷 笼中雀 第二章 开门', 'chapter'],
    ['第二卷 山水郎', 'volume'], ['第三章 大考', 'chapter'], ['第四章 草灰', 'chapter'], ['第五章  去也！', 'chapter'],
    ['第六章 重逢', 'chapter'], ['第1章 少年游', 'chapter'], ['第2章 鱼龙变', 'chapter'],
  ]);
  const groups = [{ type: 'volume' as const, startId: 0, name: '笼中雀' }, { type: 'volume' as const, startId: 3, name: '山水郎' }];
  const kv = (name: string, startChapterNo: number, startChapterTitle: string) => ({ name, startChapterNo, startChapterTitle });
  const good = () => [kv('笼中雀', 1, '惊蛰'), kv('山水郎', 3, '大考'), kv('金错刀', 5, '去也'), kv('番外', 1, '少年游')];
  const check = (raw: unknown) => { const { candidates, labels } = jianlai(); return validateKnownVolumes(raw, groups, candidates, labels); };
  const err = (raw: unknown) => (check(raw) as { error: string }).error;

  it('accepts all matching and keeps anchor heading line as start', () => {
    expect(check(good())).toEqual({ volumes: [
      { type: 'volume', startId: 0, name: '笼中雀' }, { type: 'volume', startId: 3, name: '山水郎' },
      { type: 'volume', startId: 6, name: '金错刀' }, { type: 'volume', startId: 8, name: '番外' },
    ] });
  });

  it('locates restarted numbering after previous volume', () => {
    expect((check(good()) as { volumes: Array<{ startId: number }> }).volumes[3].startId).toBe(8);
  });

  it('title compare ignores spaces and punctuation', () => {
    expect(check(good())).toHaveProperty('volumes');
  });

  it('rejects one title mismatch', () => {
    const raw = good(); raw[2] = kv('金错刀', 5, '去了');
    const e = err(raw);
    expect(e).toContain('金错刀');
    expect(e).toContain('去也');
  });

  it('rejects missing chapter number', () => {
    const raw = good(); raw[2] = kv('金错刀', 99, '去也');
    expect(err(raw)).toContain('找不到');
  });

  it('rejects anchor disagreement', () => {
    const raw = good(); raw[1] = kv('山水郎', 4, '草灰');
    expect(err(raw)).toContain('山水郎');
  });

  it('rejects anchor missing', () => {
    expect(err([kv('笼中雀', 1, '惊蛰'), kv('金错刀', 5, '去也')])).toContain('山水郎');
  });

  it('rejects malformed entries', () => {
    expect(check('x')).toHaveProperty('error');
    expect(check([{ name: 1 }])).toHaveProperty('error');
    expect(check([kv('笼中雀', 1, '惊蛰')])).toHaveProperty('error');
  });
});

describe('planVolumes knownVolumes', () => {
  const realDelays = judgeRetry.delaysMs;
  beforeEach(() => { judgeRetry.delaysMs = []; jest.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { judgeRetry.delaysMs = realDelays; jest.restoreAllMocks(); });

  const groups = [{ type: 'volume', startId: 0, name: '精绝古城' }, { type: 'volume', startId: 3, name: '云南虫谷' }];
  const withKnown = (knownVolumes: unknown) => JSON.stringify({ groups, knownVolumes, notes: [] });
  const kv = (name: string, startChapterNo: number, startChapterTitle: string) => ({ name, startChapterNo, startChapterTitle });

  it('prompt mentions knownVolumes', () => {
    expect(VOLUME_PLAN_INSTRUCTIONS).toContain('knownVolumes');
    expect(VOLUME_PLAN_INSTRUCTIONS).toContain('startChapterTitle');
    expect(VOLUME_PLAN_INSTRUCTIONS).toContain('作废');
  });

  it('adopts known volumes', async () => {
    const { candidates, labels } = twoVolumes();
    jest.spyOn(aiManager, 'chat').mockResolvedValueOnce(withKnown([kv('精绝古城', 1, '初入'), kv('云南虫谷', 3, '再入'), kv('昆仑神宫', 4, '出谷')]));
    const r = await planVolumes(candidates, labels, book, db);
    expect(r.plan).toEqual([
      { type: 'volume', startId: 0, name: '精绝古城' }, { type: 'volume', startId: 3, name: '云南虫谷' },
      { type: 'volume', startId: 5, name: '昆仑神宫' },
    ]);
    expect(r.notes.join('\n')).toContain('采用 AI 对本书的了解定出 3 卷');
  });

  it('keeps parts when adopting known volumes', async () => {
    const { candidates, labels } = twoVolumes();
    const raw = JSON.stringify({ groups: [{ type: 'part', startId: 0, name: '' }, ...groups], knownVolumes: [kv('精绝古城', 1, '初入'), kv('云南虫谷', 3, '再入'), kv('昆仑神宫', 4, '出谷')] });
    jest.spyOn(aiManager, 'chat').mockResolvedValueOnce(raw);
    const r = await planVolumes(candidates, labels, book, db);
    expect(r.plan![0]).toEqual({ type: 'part', startId: 0, name: '' });
    expect(r.plan).toHaveLength(4);
  });

  it('ignores bad known volumes without re-asking', async () => {
    const { candidates, labels } = twoVolumes();
    const chat = jest.spyOn(aiManager, 'chat').mockResolvedValue(withKnown([kv('精绝古城', 1, '初入'), kv('云南虫谷', 3, '再入'), kv('昆仑神宫', 4, '瞎编')]));
    const r = await planVolumes(candidates, labels, book, db);
    expect(r.plan).toEqual(groups);
    expect(r.notes.join('\n')).toContain('AI 提供的本书分卷未采用');
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it('no note when knownVolumes absent', async () => {
    const { candidates, labels } = twoVolumes();
    jest.spyOn(aiManager, 'chat').mockResolvedValueOnce(withKnown([]));
    const r = await planVolumes(candidates, labels, book, db);
    expect(r.plan).toEqual(groups);
    expect(r.notes.join('\n')).not.toContain('AI 提供的本书分卷');
  });
});

describe('validateKnownVolumes anchors and number-only mode', () => {
  // 0 卷 甲 / 1-2 章 / 3 卷末附言 / 4-7 章（第3-6章）/ 8 番外第1章
  const book = () => build([
    ['第一卷 甲', 'volume'], ['第1章 a', 'chapter'], ['第2章 b', 'chapter'], ['（本卷终章。）', 'noise'],
    ['第3章 c', 'chapter'], ['第4章 d', 'chapter'], ['第5章 e', 'chapter'], ['第6章 f', 'chapter'], ['第1章 番外一', 'chapter'],
  ]);
  const groups = [{ type: 'volume' as const, startId: 0, name: '甲' }, { type: 'volume' as const, startId: 4, name: '' }];
  const run = (raw: unknown, requireTitle: boolean) => { const { candidates, labels } = book(); return validateKnownVolumes(raw, groups, candidates, labels, { requireTitle }); };

  it('anchors include unnamed evidence volumes', () => {
    const raw = [{ name: '甲', startChapterNo: 1, startChapterTitle: 'a' }, { name: '丙', startChapterNo: 5, startChapterTitle: 'e' }];
    expect(run(raw, true)).toHaveProperty('error');
  });

  it('number-only mode accepts without titles', () => {
    const raw = [{ name: '甲', startChapterNo: 1 }, { name: '乙', startChapterNo: 3 }, { name: '丙', startChapterNo: 5 }, { name: '番外', startChapterNo: 1 }];
    expect(run(raw, false)).toEqual({ volumes: [
      { type: 'volume', startId: 0, name: '甲' }, { type: 'volume', startId: 4, name: '乙' },
      { type: 'volume', startId: 6, name: '丙' }, { type: 'volume', startId: 8, name: '番外' },
    ] });
  });

  it('number-only mode rejects off-by-one', () => {
    const raw = [{ name: '甲', startChapterNo: 1 }, { name: '乙', startChapterNo: 4 }, { name: '丙', startChapterNo: 5 }];
    expect(run(raw, false)).toHaveProperty('error');
  });

  it('number-only mode rejects missing number', () => {
    const raw = [{ name: '甲', startChapterNo: 1 }, { name: '乙', startChapterNo: 3 }, { name: '丙', startChapterNo: 99 }];
    expect((run(raw, false) as { error: string }).error).toContain('找不到');
  });

  it('title mode still requires titles', () => {
    expect(run([{ name: '甲', startChapterNo: 1 }, { name: '乙', startChapterNo: 3 }], true)).toHaveProperty('error');
  });
});

describe('planVolumes webSearch', () => {
  const realDelays = judgeRetry.delaysMs;
  beforeEach(() => { judgeRetry.delaysMs = []; jest.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { judgeRetry.delaysMs = realDelays; jest.restoreAllMocks(); });

  const groups = [{ type: 'volume', startId: 0, name: '精绝古城' }, { type: 'volume', startId: 3, name: '云南虫谷' }];
  const plain = JSON.stringify({ groups, knownVolumes: [], notes: [] });
  const searched = (knownVolumes: unknown) => JSON.stringify({ knownVolumes, sources: ['https://example.com/a'] });
  const goodTable = [{ name: '精绝古城', startChapterNo: 1 }, { name: '云南虫谷', startChapterNo: 3 }, { name: '昆仑神宫', startChapterNo: 4 }];

  it('adopts searched volumes', async () => {
    const { candidates, labels } = twoVolumes();
    jest.spyOn(aiManager, 'chat').mockResolvedValueOnce(plain);
    const search = jest.spyOn(aiManager, 'searchChat').mockResolvedValueOnce(searched(goodTable));
    const r = await planVolumes(candidates, labels, book, db, { webSearch: true });
    expect(r.plan).toEqual([
      { type: 'volume', startId: 0, name: '精绝古城' }, { type: 'volume', startId: 3, name: '云南虫谷' },
      { type: 'volume', startId: 5, name: '昆仑神宫' },
    ]);
    const notes = r.notes.join('\n');
    expect(notes).toContain('联网查到本书分卷 3 卷');
    expect(notes).toContain('https://example.com/a');
    expect(search.mock.calls[0][0]).toContain('《测试书》');
    expect(search.mock.calls[0][0]).toContain('某作者');
  });

  it('keeps text plan when searched table fails verification', async () => {
    const { candidates, labels } = twoVolumes();
    jest.spyOn(aiManager, 'chat').mockResolvedValueOnce(plain);
    jest.spyOn(aiManager, 'searchChat').mockResolvedValueOnce(searched([{ name: '精绝古城', startChapterNo: 1 }, { name: '云南虫谷', startChapterNo: 4 }]));
    const r = await planVolumes(candidates, labels, book, db, { webSearch: true });
    expect(r.plan).toEqual(groups);
    expect(r.notes.join('\n')).toContain('联网查到的分卷未采用');
  });

  it('notes empty search result', async () => {
    const { candidates, labels } = twoVolumes();
    jest.spyOn(aiManager, 'chat').mockResolvedValueOnce(plain);
    jest.spyOn(aiManager, 'searchChat').mockResolvedValueOnce(searched([]));
    const r = await planVolumes(candidates, labels, book, db, { webSearch: true });
    expect(r.plan).toEqual(groups);
    expect(r.notes.join('\n')).toContain('联网未查到本书的分卷');
  });

  it('notes search failure without failing', async () => {
    const { candidates, labels } = twoVolumes();
    jest.spyOn(aiManager, 'chat').mockResolvedValueOnce(plain);
    jest.spyOn(aiManager, 'searchChat').mockRejectedValueOnce(new Error('超时'));
    const r = await planVolumes(candidates, labels, book, db, { webSearch: true });
    expect(r.plan).toEqual(groups);
    expect(r.notes.join('\n')).toContain('联网查询分卷失败：超时');
  });

  it('does not search when switch is off', async () => {
    const { candidates, labels } = twoVolumes();
    jest.spyOn(aiManager, 'chat').mockResolvedValueOnce(plain);
    const search = jest.spyOn(aiManager, 'searchChat');
    await planVolumes(candidates, labels, book, db);
    expect(search).not.toHaveBeenCalled();
  });

  it('does not search when memory table was adopted', async () => {
    const { candidates, labels } = twoVolumes();
    const kv = (name: string, startChapterNo: number, startChapterTitle: string) => ({ name, startChapterNo, startChapterTitle });
    jest.spyOn(aiManager, 'chat').mockResolvedValueOnce(JSON.stringify({ groups, knownVolumes: [kv('精绝古城', 1, '初入'), kv('云南虫谷', 3, '再入')] }));
    const search = jest.spyOn(aiManager, 'searchChat');
    await planVolumes(candidates, labels, book, db, { webSearch: true });
    expect(search).not.toHaveBeenCalled();
  });
});

describe('validateKnownVolumes unnamed anchors majority', () => {
  // 0 卷 甲 / 第1-8章（id 1-8）；无名推断卷界 #3（第3章）、#5（第5章）、#7（第7章）
  const book = () => {
    const rows: Array<[string, LabelType]> = [['第一卷 甲', 'volume']];
    for (let i = 1; i <= 8; i++) rows.push([`第${i}章 t${i}`, 'chapter']);
    return build(rows);
  };
  const groups = [
    { type: 'volume' as const, startId: 0, name: '甲' }, { type: 'volume' as const, startId: 3, name: '' },
    { type: 'volume' as const, startId: 5, name: '' }, { type: 'volume' as const, startId: 7, name: '' },
  ];
  const run = (starts: number[]) => {
    const { candidates, labels } = book();
    const raw = starts.map((n, k) => ({ name: `卷${k}`, startChapterNo: n }));
    raw[0].name = '甲';
    return validateKnownVolumes(raw, groups, candidates, labels, { requireTitle: false });
  };

  it('accepts when more than half of unnamed anchors match', () => {
    expect(run([1, 3, 7])).toHaveProperty('volumes');
  });

  it('rejects when only a minority of unnamed anchors match', () => {
    expect(run([1, 3, 6])).toHaveProperty('error');
  });

  it('still requires every named anchor', () => {
    expect(run([2, 3, 5, 7])).toHaveProperty('error');
  });
});

describe('number-only mode needs an anchor', () => {
  it('rejects searched table when the text has no volume boundary to check against', () => {
    const { candidates, labels } = build([['第1章 a', 'chapter'], ['第2章 b', 'chapter'], ['第3章 c', 'chapter']]);
    const r = validateKnownVolumes([{ name: '甲', startChapterNo: 1 }, { name: '乙', startChapterNo: 3 }], [], candidates, labels, { requireTitle: false });
    expect((r as { error: string }).error).toContain('没有可核对的卷界');
  });
});

describe('dropBaselessVolumes evidence lines (剑来 real lines)', () => {
  const run = (between: string, type: LabelType = 'noise') => {
    const { candidates, labels } = build([['第一卷 甲', 'volume'], ['第1章 a', 'chapter'], [between, type], ['第2章 b', 'chapter']]);
    return dropBaselessVolumes([{ type: 'volume', startId: 0, name: '甲' }, { type: 'volume', startId: 3, name: '' }], candidates, labels).length;
  };

  it.each([
    '第二卷《山水郎》结束。',
    '（这一卷的最后一章了，一万两千字。大家可以猜一下第六卷的卷名。）',
    '（本卷终章。）',
    '第一卷（完）',
    '（第三卷完）',
    '(第四卷完)',
    '第三卷',
  ])('keeps volume after real evidence: %s', (line) => {
    expect(run(line)).toBe(2);
  });

  it.each([
    '（就像莲花小人儿的结局一样，这一卷《小夫子》的主线和结局，都是从第一卷开始，就已经想好了的。）',
    '《剑仙图》的初版，是一位画家祖师爷在剑气长城观战后的大手笔，之后被摹刻无数。',
    '第二天练拳，陈平安在练拳之前，随口问了一句练剑需不需要找一部好的剑经。',
  ])('drops volume after a line that merely mentions 卷/部: %s', (line) => {
    expect(run(line)).toBe(1);
  });
});
