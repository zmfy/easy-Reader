import { AiPlugin, Book } from '../types';
import { buildFillPrompt } from './fill-prompt';
import { parseFillResponse } from './json-extract';

// OpenAI 兼容接口：OpenAI 官方以及硅基流动、通义千问、OpenRouter、LM Studio 等
// 提供 /chat/completions 接口的服务都可以接。作者手上没有这些服务的 Key，只做了模拟测试，
// 设置页标注「未实测」，遇到问题按用户反馈调整。
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-6-luna';
// OpenAI 将于 2027-01-14 停用：https://developers.openai.com/api/docs/deprecations
const RETIRING_RE = /^gpt-(4o|4\.1)(-mini)?(-\d{4}-\d{2}-\d{2})?$/i;

/** 去掉首尾空白和末尾斜杠；用户把完整的 …/chat/completions 地址粘进来也能用。 */
function resolve(config: Record<string, string>): { baseUrl: string; model: string } {
  const baseUrl = (config.baseUrl || DEFAULT_BASE_URL).trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/, '');
  return { baseUrl, model: (config.model || DEFAULT_MODEL).trim() };
}

// 推理模型（DeepSeek-R1、Qwen3 等）在部分服务上会把思考过程以 <think>…</think> 放进 content，解析前去掉
const THINK_BLOCK_RE = /<think>[\s\S]*?<\/think>/g;

async function post(url: string, apiKey: string, body: Record<string, unknown>): Promise<Response> {
  try {
    return await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    const cause = (err as { cause?: { message?: string } }).cause?.message || (err as Error).message;
    throw new Error(`OpenAI 兼容接口连接失败（${url}）: ${cause}`);
  }
}

/** 取出服务端返回的错误原因：OpenAI 格式是 {"error":{"message":"..."}}，其他格式用原文。 */
async function errorReason(resp: Response): Promise<string> {
  const text = (await resp.text().catch(() => '')).trim();
  try {
    const data = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    const msg = typeof data.error === 'string' ? data.error : data.error?.message || data.message;
    if (msg) return msg;
  } catch { /* 非 JSON，用原文 */ }
  return text;
}

async function openaiChat(prompt: string, config: Record<string, string>, temperature: number): Promise<string> {
  const { baseUrl, model } = resolve(config);
  const url = `${baseUrl}/chat/completions`;
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'user', content: prompt }],
    temperature,
  };

  let resp = await post(url, config.apiKey, body);
  let reason = resp.ok ? '' : await errorReason(resp);
  // o 系列、gpt-5 等推理模型不接受自定义 temperature：去掉后重试一次
  if (resp.status === 400 && /temperature/i.test(reason)) {
    delete body.temperature;
    resp = await post(url, config.apiKey, body);
    reason = resp.ok ? '' : await errorReason(resp);
  }
  if (!resp.ok) {
    throw new Error(`OpenAI 兼容接口错误: ${resp.status}${reason ? ` - ${reason.slice(0, 200)}` : ''}`);
  }

  const data = await resp.json() as Record<string, unknown>;
  const content = (data.choices as Array<{ message?: { content?: string | null } }> | null | undefined)?.[0]?.message?.content || '';
  return content.replace(THINK_BLOCK_RE, '').trim();
}

const openaiPlugin: AiPlugin = {
  name: 'openai',
  label: 'OpenAI 兼容接口（未实测）',
  fields: ['apiKey', 'baseUrl', 'model'],
  placeholders: {
    baseUrl: 'https://api.openai.com/v1（其他服务填它的 OpenAI 兼容地址）',
    model: 'gpt-6-luna（填服务商提供的模型名）',
  },
  suggestions: {
    model: [
      { value: 'gpt-6-luna', label: 'OpenAI 官方，默认，便宜' },
      { value: 'gpt-6.1-terra', label: 'OpenAI 官方，更强，单价约为默认的 10 倍' },
    ],
  },

  // 只看官方地址：其他服务商的同名模型由它们自己决定何时停用
  configWarning(config: Record<string, string>): string | null {
    const { baseUrl, model } = resolve(config);
    if (/^https?:\/\/api\.openai\.com(\/|$)/i.test(baseUrl) && RETIRING_RE.test(model)) {
      return `OpenAI 将于 2027 年 1 月 14 日停用模型「${model}」，请在「设置 → AI 插件」中重新选择模型（清空模型即使用默认的 ${DEFAULT_MODEL}）`;
    }
    return null;
  },

  async fillBookInfo(rawText: string, config: Record<string, string>, hint?: { title?: string; author?: string }): Promise<Partial<Book>> {
    const content = await openaiChat(buildFillPrompt(rawText, config, hint), config, 0.3);
    return parseFillResponse(content || '{}', 'openai') as Partial<Book>;
  },

  async classifyBook(bookInfo: Partial<Book>, config: Record<string, string>): Promise<string> {
    const prompt = `书名：${bookInfo.title || '未知'}，简介：${bookInfo.summary || '无'}
请从以下分类中选一个最合适的：玄幻、修真、都市、历史、科幻、悬疑、言情、武侠、游戏、综合
只返回分类名，不需要解释。`;

    return (await openaiChat(prompt, config, 0.1)) || '综合';
  },

  async chat(prompt: string, config: Record<string, string>): Promise<string> {
    return openaiChat(prompt, config, 0.1);
  },
};

export default openaiPlugin;
