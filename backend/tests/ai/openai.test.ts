import openaiPlugin from '../../src/ai/openai';

type FetchArgs = { url: string; body: Record<string, unknown>; headers: Record<string, string> };
type MockResp = { ok: boolean; status: number; body: unknown };

/** 依次返回 responses（最后一个重复使用），记录每次请求。 */
function mockFetch(...responses: MockResp[]): FetchArgs[] {
  const calls: FetchArgs[] = [];
  global.fetch = jest.fn(async (url: string, init: { body: string; headers: Record<string, string> }) => {
    calls.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return {
      ok: r.ok,
      status: r.status,
      json: async () => JSON.parse(text),
      text: async () => text,
    };
  }) as unknown as typeof fetch;
  return calls;
}

const okContent = (content: string): MockResp => ({ ok: true, status: 200, body: { choices: [{ message: { content } }] } });

afterEach(() => { jest.restoreAllMocks(); });

describe('openai compatible plugin', () => {
  it('posts to {baseUrl}/chat/completions with bearer key, model and temperature', async () => {
    const calls = mockFetch(okContent('好'));
    const out = await openaiPlugin.chat('hi', { apiKey: 'k', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen3-8B' });

    expect(out).toBe('好');
    expect(calls[0].url).toBe('https://api.siliconflow.cn/v1/chat/completions');
    expect(calls[0].headers.Authorization).toBe('Bearer k');
    expect(calls[0].body).toMatchObject({ model: 'Qwen/Qwen3-8B', messages: [{ role: 'user', content: 'hi' }], temperature: 0.1 });
  });

  it('defaults to the official OpenAI endpoint and gpt-6-luna', async () => {
    const calls = mockFetch(okContent('好'));
    await openaiPlugin.chat('hi', { apiKey: 'k' });
    expect(calls[0].url).toBe('https://api.openai.com/v1/chat/completions');
    expect(calls[0].body.model).toBe('gpt-6-luna');
  });

  it('tolerates a trailing slash or a pasted full /chat/completions url', async () => {
    const calls = mockFetch(okContent('好'));
    await openaiPlugin.chat('hi', { apiKey: 'k', baseUrl: ' https://example.com/v1/ ' });
    await openaiPlugin.chat('hi', { apiKey: 'k', baseUrl: 'https://example.com/v1/chat/completions' });
    expect(calls.map(c => c.url)).toEqual([
      'https://example.com/v1/chat/completions',
      'https://example.com/v1/chat/completions',
    ]);
  });

  it('strips <think> blocks that reasoning models put in content', async () => {
    mockFetch(okContent('<think>想一想</think>\n{"author":"当年明月"}'));
    const info = await openaiPlugin.fillBookInfo('text', { apiKey: 'k' });
    expect(info.author).toBe('当年明月');
  });

  it('classifyBook falls back to 综合 on empty content', async () => {
    mockFetch(okContent(''));
    expect(await openaiPlugin.classifyBook({ title: 't' }, { apiKey: 'k' })).toBe('综合');
  });

  it('includes the provider error message on failure', async () => {
    mockFetch({ ok: false, status: 401, body: { error: { message: 'Incorrect API key provided' } } });
    await expect(openaiPlugin.chat('hi', { apiKey: 'bad' })).rejects.toThrow('OpenAI 兼容接口错误: 401 - Incorrect API key provided');
  });

  it('retries once without temperature when the model rejects it', async () => {
    const calls = mockFetch(
      { ok: false, status: 400, body: { error: { message: "Unsupported value: 'temperature' does not support 0.1 with this model." } } },
      okContent('好'),
    );
    expect(await openaiPlugin.chat('hi', { apiKey: 'k', model: 'o4-mini' })).toBe('好');
    expect(calls).toHaveLength(2);
    expect(calls[0].body).toHaveProperty('temperature');
    expect(calls[1].body).not.toHaveProperty('temperature');
  });

  it('does not retry other 400 errors', async () => {
    const calls = mockFetch({ ok: false, status: 400, body: { error: { message: 'model not found' } } });
    await expect(openaiPlugin.chat('hi', { apiKey: 'k' })).rejects.toThrow('model not found');
    expect(calls).toHaveLength(1);
  });

  it.each([['gpt-4o-mini'], [' GPT-4o '], ['gpt-4.1-mini-2025-04-14']])('官方地址上仍填着即将停用的 %p 时提醒', (model) => {
    const w = openaiPlugin.configWarning!({ apiKey: 'k', model });
    expect(w).toContain('2027 年 1 月 14 日');
    expect(w).toContain('gpt-6-luna');
    expect(openaiPlugin.configWarning!({ apiKey: 'k', model, baseUrl: 'https://api.openai.com/v1/' })).toBe(w);
  });

  it('其他服务商的同名模型、现行模型、没填模型都不提醒', () => {
    expect(openaiPlugin.configWarning!({ model: 'gpt-4o-mini', baseUrl: 'https://openrouter.ai/api/v1' })).toBeNull();
    expect(openaiPlugin.configWarning!({ model: 'gpt-6-luna' })).toBeNull();
    expect(openaiPlugin.configWarning!({})).toBeNull();
  });

  it('declares apiKey / baseUrl / model with placeholders', () => {
    expect(openaiPlugin.fields).toEqual(['apiKey', 'baseUrl', 'model']);
    expect(openaiPlugin.placeholders?.baseUrl).toBeTruthy();
    expect(openaiPlugin.placeholders?.model).toBeTruthy();
  });
});
