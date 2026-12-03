import { aiManager } from '../../../../src/ai/ai-manager';
import { judgeRetry } from '../../../../src/services/txt-organize/judge';
import { LineIndex } from '../../../../src/services/txt-organize/patterns/summary';
import { learnHeadingPatterns, PATTERN_INSTRUCTIONS } from '../../../../src/services/txt-organize/patterns/learn';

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
const BODY = '这是一段很长的正文，'.repeat(40);
// 每回 BODY 之外再垫若干正文行，使标题占非空行 < 5%
const PAD = Array(40).fill(BODY);
const heads = CN.map(c => `第${c}回　某某某某`);
const index = mkIndex(heads.flatMap(h => [h, BODY, ...PAD]));
const good = { role: 'chapter', regex: '^第(?<num>[一二三四五六七八九十]+)回', examples: [heads[0], heads[5]] };
const bad = { role: 'chapter', regex: '^第(?<num>[一二三四五六七八九十]+)回', examples: ['书里没有的行'] };
const reply = (...patterns: unknown[]) => JSON.stringify({ patterns });
const book = { title: '测试书' };
const run = () => learnHeadingPatterns({ index, summary: '【形状统计】\n    第1行：样例', existingLineNos: new Set(), book }, {} as never);

describe('learnHeadingPatterns', () => {
  const saved = judgeRetry.delaysMs;
  beforeAll(() => { judgeRetry.delaysMs = []; });
  afterAll(() => { judgeRetry.delaysMs = saved; });
  afterEach(() => jest.restoreAllMocks());

  it('提示词含固定标记', () => {
    expect(PATTERN_INSTRUCTIONS).toContain('短行统计摘要');
  });

  it('提示词要求通用覆盖、示例仅示意格式', () => {
    expect(PATTERN_INSTRUCTIONS).toContain('只示意 JSON 格式');
    expect(PATTERN_INSTRUCTIONS).toContain('不要照搬');
    expect(PATTERN_INSTRUCTIONS).toContain('覆盖该写法在全书的所有标题');
    expect(PATTERN_INSTRUCTIONS).toContain('零〇一二三四五六七八九十百千万两');
  });

  it('第一轮合格 → 采用，只调用 1 次', async () => {
    const chat = jest.spyOn(aiManager, 'chat').mockResolvedValue(reply(good));
    const r = await run();
    expect(chat).toHaveBeenCalledTimes(1);
    expect(r.accepted).toHaveLength(1);
    expect(r.accepted[0].matches).toHaveLength(10);
    expect(r.notes[0]).toContain('采用 1 条');
  });

  it('第一轮不合格 → 第二轮提示含具体问题和「已合格固定保留」→ 第二轮合格被采用', async () => {
    const vol = { role: 'volume', regex: '^卷(?<num>[一二])$', examples: ['卷一', '卷二'] };
    const idx = mkIndex(['卷一', ...heads.slice(0, 5).flatMap(h => [h, BODY, ...PAD]), '卷二', ...heads.slice(5).flatMap(h => [h, BODY, ...PAD])]);
    const chat = jest.spyOn(aiManager, 'chat')
      .mockResolvedValueOnce(reply(vol, bad))
      .mockResolvedValueOnce(reply(vol, good));
    const r = await learnHeadingPatterns({ index: idx, summary: 'S', existingLineNos: new Set(), book }, {} as never);
    expect(chat).toHaveBeenCalledTimes(2);
    const second = chat.mock.calls[1][0] as string;
    expect(second).toContain('书里没有的行');
    expect(second).toContain('已合格、固定保留');
    expect(second).toContain('^卷');
    expect(r.accepted.map(a => a.pattern.role).sort()).toEqual(['chapter', 'volume']);
  });

  it('3 轮都不合格 → accepted 为空，notes 写明最后一轮的原因', async () => {
    const chat = jest.spyOn(aiManager, 'chat').mockResolvedValue(reply(bad));
    const r = await run();
    expect(chat).toHaveBeenCalledTimes(3);
    expect(r.accepted).toEqual([]);
    expect(r.notes[0]).toContain('未采用 AI 识别的标题写法');
    expect(r.notes[0]).toContain('书里没有的行');
  });

  it('返回非 JSON 算一轮不合格', async () => {
    const chat = jest.spyOn(aiManager, 'chat').mockResolvedValueOnce('不好意思我不会').mockResolvedValueOnce(reply(good));
    const r = await run();
    expect(chat).toHaveBeenCalledTimes(2);
    expect(chat.mock.calls[1][0]).toContain('返回的不是规定格式的 JSON');
    expect(r.accepted).toHaveLength(1);
  });

  it('AI 调用失败 → 不抛错，notes 写原因', async () => {
    jest.spyOn(aiManager, 'chat').mockRejectedValue(new Error('未配置 AI 插件'));
    const r = await run();
    expect(r.accepted).toEqual([]);
    expect(r.notes[0]).toContain('未采用 AI 识别的标题写法：AI 调用失败（未配置 AI 插件）');
  });

  it('AI 返回空数组 → accepted 为空且只调用 1 次', async () => {
    const chat = jest.spyOn(aiManager, 'chat').mockResolvedValue(reply());
    const r = await run();
    expect(chat).toHaveBeenCalledTimes(1);
    expect(r.accepted).toEqual([]);
  });

  it('内容审核拦截 → 去样例重试一次；仍拦则结束', async () => {
    const chat = jest.spyOn(aiManager, 'chat')
      .mockRejectedValueOnce(new Error('new_sensitive'))
      .mockResolvedValueOnce(reply(good));
    const r = await run();
    expect(chat).toHaveBeenCalledTimes(2);
    expect(chat.mock.calls[0][0]).toContain('样例');
    expect(chat.mock.calls[1][0]).not.toContain('第1行：样例');
    expect(r.accepted).toHaveLength(1);

    const again = jest.spyOn(aiManager, 'chat').mockRejectedValue(new Error('new_sensitive'));
    again.mockClear();
    const r2 = await run();
    expect(again).toHaveBeenCalledTimes(2);
    expect(r2.accepted).toEqual([]);
    expect(r2.notes[0]).toContain('内容审核');
  });
});
