import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-ai-test-'));

// 只替换登录校验：按请求头注入用户；管理员检查用真实实现
jest.mock('../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../src/middleware/auth');
  return {
    ...actual,
    authMiddleware: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
      (req as unknown as { user: unknown }).user = { userId: 'u1', role: req.header('x-test-role') || 'user' };
      next();
    },
  };
});

/* eslint-disable @typescript-eslint/no-var-requires */
const settingsRoutes = require('../../src/routes/settings').default;
const { getDb } = require('../../src/db');
const { aiPlugins, testAiPlugin } = require('../../src/ai/ai-manager');

const minmax = aiPlugins.find((p: { name: string }) => p.name === 'minmax');
const ollama = aiPlugins.find((p: { name: string }) => p.name === 'ollama');
let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/settings', settingsRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/settings/ai-test`;
});
afterAll(async () => { await new Promise<void>(r => server.close(() => r())); });
beforeEach(() => { getDb().prepare("DELETE FROM settings WHERE key LIKE 'ai\\_%' ESCAPE '\\'").run(); });
afterEach(() => { jest.restoreAllMocks(); });

const post = async (body: unknown, role = 'admin') => {
  const resp = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-role': role }, body: JSON.stringify(body) });
  return { status: resp.status, body: await resp.json() as { message: string; data: { ok: boolean; error: string | null } } };
};
const save = (key: string, value: string) => getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);

describe('POST /settings/ai-test', () => {
  it('普通用户 403，未知插件 422', async () => {
    expect((await post({ plugin: 'minmax' }, 'user')).status).toBe(403);
    expect((await post({ plugin: 'nope' })).status).toBe(422);
  });

  it('用表单里的配置测试，不保存', async () => {
    const chat = jest.spyOn(minmax, 'chat').mockResolvedValue('好');
    const r = await post({ plugin: 'minmax', config: { apiKey: 'new-key', model: 'MiniMax-M4', reasoningEffort: '', other: 'x' } });
    expect(r.body.data).toMatchObject({ ok: true, error: null });
    expect(chat.mock.calls[0][1]).toEqual({ apiKey: 'new-key', model: 'MiniMax-M4', reasoningEffort: 'low' });
    expect(getDb().prepare("SELECT COUNT(*) n FROM settings WHERE key LIKE 'ai\\_minmax%' ESCAPE '\\'").get()).toEqual({ n: 0 });
  });

  it('Key 留空用已保存的，但清空的模型不沿用旧值', async () => {
    save('ai_minmax_apiKey', 'saved-key');
    save('ai_minmax_model', 'MiniMax-M3');
    const chat = jest.spyOn(minmax, 'chat').mockResolvedValue('好');
    await post({ plugin: 'minmax', config: { apiKey: '', model: '' } });
    expect(chat.mock.calls[0][1]).toEqual({ apiKey: 'saved-key', reasoningEffort: 'low' });
  });

  it('接口地址改了就不沿用已保存的 Key，重新填 Key 才能测', async () => {
    const openai = aiPlugins.find((p: { name: string }) => p.name === 'openai');
    save('ai_openai_apiKey', 'saved-key');
    save('ai_openai_baseUrl', 'https://a.example/v1');
    const chat = jest.spyOn(openai, 'chat').mockResolvedValue('好');
    for (const baseUrl of ['https://b.example/v1', '']) {
      const r = await post({ plugin: 'openai', config: { baseUrl } });
      expect(r.status).toBe(422);
      expect(r.body.message).toContain('重新填写 API Key');
    }
    expect(chat).not.toHaveBeenCalled();
    expect((await post({ plugin: 'openai', config: { baseUrl: 'https://a.example/v1/' } })).body.data.ok).toBe(true);
    expect((await post({ plugin: 'openai', config: { baseUrl: 'https://b.example/v1', apiKey: 'new' } })).body.data.ok).toBe(true);
  });

  it('没有任何 Key 时 422；不需要 Key 的 Ollama 可以直接测', async () => {
    const r = await post({ plugin: 'minmax', config: {} });
    expect(r.status).toBe(422);
    expect(r.body.message).toContain('API Key');
    jest.spyOn(ollama, 'chat').mockResolvedValue('好');
    expect((await post({ plugin: 'ollama', config: {} })).body.data.ok).toBe(true);
  });

  it('接口报错时返回原因，且不泄露 Key', async () => {
    jest.spyOn(minmax, 'chat').mockRejectedValue(new Error('invalid key secret-key-1'));
    const r = await post({ plugin: 'minmax', config: { apiKey: 'secret-key-1' } });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ ok: false, error: 'invalid key ****' });
  });

  it('空回复、超时都算失败', async () => {
    await expect(testAiPlugin({ chat: async () => ' ' }, {})).rejects.toThrow('没有返回内容');
    await expect(testAiPlugin({ chat: () => new Promise(() => {}) }, {}, 20)).rejects.toThrow('没有收到回复');
  });
});
