import minmaxPlugin from '../../src/ai/minmax';

type Call = { url: string; body: Record<string, any>; headers: Record<string, string> };
type Resp = { stop_reason: string; content: unknown[] } | { status: number; text: string };

function mockSequence(responses: Resp[]): Call[] {
  const calls: Call[] = [];
  let i = 0;
  global.fetch = jest.fn(async (url: string, init: { body: string; headers: Record<string, string> }) => {
    calls.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
    const r = responses[Math.min(i++, responses.length - 1)];
    if ('status' in r) return { ok: false, status: r.status, text: async () => r.text, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r, text: async () => JSON.stringify(r) };
  }) as unknown as typeof fetch;
  return calls;
}

const search = (q: string) => ({ type: 'server_tool_use', id: q, name: 'web_search', input: { query: q } });
const text = (t: string) => ({ type: 'text', text: t });
const PAUSE = (q: string) => ({ stop_reason: 'pause_turn', content: [search(q)] });
const NUDGE = '不要再搜索了，直接根据已经查到的结果只返回 JSON。';

afterEach(() => { jest.restoreAllMocks(); });

describe('minmax searchChat', () => {
  it('calls the anthropic-compatible endpoint with web_search tool', async () => {
    const calls = mockSequence([{ stop_reason: 'end_turn', content: [search('q'), text('{"a":'), text('1}')] }]);
    const out = await minmaxPlugin.searchChat!('查分卷', { apiKey: 'k' });
    expect(out).toBe('{"a":1}');
    expect(calls[0].url).toBe('https://api.minimax.cn/anthropic/v1/messages');
    expect(calls[0].headers['x-api-key']).toBe('k');
    expect(calls[0].headers['anthropic-version']).toBe('2023-06-01');
    expect(calls[0].body.model).toBe('MiniMax-M3.1-Flash');
    expect(calls[0].body.tools).toEqual([{ type: 'web_search_20250305', name: 'web_search' }]);
    expect(calls[0].body.messages).toEqual([{ role: 'user', content: '查分卷' }]);
  });

  it('continues after pause_turn, merging assistant content into one message', async () => {
    const calls = mockSequence([PAUSE('a'), { stop_reason: 'end_turn', content: [text('ok')] }]);
    expect(await minmaxPlugin.searchChat!('p', { apiKey: 'k' })).toBe('ok');
    expect(calls[1].body.messages).toEqual([{ role: 'user', content: 'p' }, { role: 'assistant', content: [search('a')] }]);
  });

  it('nudges to stop searching after two pauses', async () => {
    const result = (id: string) => ({ type: 'web_search_tool_result', tool_use_id: id, content: [] });
    const calls = mockSequence([
      { stop_reason: 'pause_turn', content: [search('a')] },
      { stop_reason: 'pause_turn', content: [result('a'), text('x')] },
      { stop_reason: 'end_turn', content: [text('ok')] },
    ]);
    expect(await minmaxPlugin.searchChat!('p', { apiKey: 'k' })).toBe('ok');
    expect(calls).toHaveLength(3);
    expect(calls[2].body.messages).toEqual([
      { role: 'user', content: 'p' },
      { role: 'assistant', content: [search('a'), result('a'), text('x')] },
      { role: 'user', content: NUDGE },
    ]);
  });

  it('drops searches that never got a result before nudging', async () => {
    const result = (id: string) => ({ type: 'web_search_tool_result', tool_use_id: id, content: [] });
    const calls = mockSequence([
      { stop_reason: 'pause_turn', content: [search('a')] },
      { stop_reason: 'pause_turn', content: [result('a'), search('b')] },
      { stop_reason: 'end_turn', content: [text('ok')] },
    ]);
    expect(await minmaxPlugin.searchChat!('p', { apiKey: 'k' })).toBe('ok');
    expect(calls[2].body.messages[1]).toEqual({ role: 'assistant', content: [search('a'), result('a')] });
  });

  it('throws when still paused after the nudge', async () => {
    mockSequence([PAUSE('a'), PAUSE('b'), PAUSE('c')]);
    await expect(minmaxPlugin.searchChat!('p', { apiKey: 'k' })).rejects.toThrow('联网查询未在限定轮次内完成');
  });

  it('throws on 200 responses that carry an error', async () => {
    mockSequence([{ stop_reason: undefined, type: 'error', error: { message: '用量上限' }, content: [] } as never]);
    await expect(minmaxPlugin.searchChat!('p', { apiKey: 'k' })).rejects.toThrow('用量上限');
    mockSequence([{ stop_reason: 'end_turn', base_resp: { status_code: 2056, status_msg: '超限' }, content: [] } as never]);
    await expect(minmaxPlugin.searchChat!('p', { apiKey: 'k' })).rejects.toThrow('2056');
  });

  it('throws when the answer did not end normally', async () => {
    mockSequence([{ stop_reason: 'max_tokens', content: [text('{"know')] }]);
    await expect(minmaxPlugin.searchChat!('p', { apiKey: 'k' })).rejects.toThrow('max_tokens');
  });

  it('throws on HTTP error', async () => {
    mockSequence([{ status: 400, text: 'bad' }]);
    await expect(minmaxPlugin.searchChat!('p', { apiKey: 'k' })).rejects.toThrow('400');
  });
});
