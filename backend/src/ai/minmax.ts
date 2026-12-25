import { AiPlugin, Book } from '../types';
import { buildFillPrompt } from './fill-prompt';
import { parseFillResponse } from './json-extract';

// MiniMax - OpenAI 兼容接口（https://platform.minimax.cn/docs/api-reference/text-openai-api）
// 当前可用模型：MiniMax-M3.1-Flash、MiniMax-M4（MiniMax-M2 系列已下线，返回 2069；MiniMax-M3 将从订阅中下线）
// temperature 已不可调（固定为 1，传入会被忽略），因此不再传递
const CHAT_URL = 'https://api.minimax.cn/v1/chat/completions';
// 联网搜索只在 Anthropic 兼容接口上提供（服务端工具 web_search，Beta）：
// https://platform.minimaxi.com/docs/guides/server-tools
const MESSAGES_URL = 'https://api.minimax.cn/anthropic/v1/messages';
/** 搜索到上限会以 pause_turn 暂停：最多续问的轮数，之后要求直接作答 */
const SEARCH_ROUNDS = 2;
const SEARCH_NUDGE = '不要再搜索了，直接根据已经查到的结果只返回 JSON。';
const SEARCH_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_MODEL = 'MiniMax-M3.1-Flash';

// 推理强度（reasoning_effort）：MiniMax-M3.1-Flash、MiniMax-M4 生效，MiniMax-M3 会忽略；不设置时官方默认 max
function requestBody(prompt: string, config: Record<string, string>): string {
  const body: Record<string, unknown> = {
    model: config.model || DEFAULT_MODEL,
    messages: [{ role: 'user', content: prompt }],
  };
  if (config.reasoningEffort) body.reasoning_effort = config.reasoningEffort;
  return JSON.stringify(body);
}

// 2069：模型已下线 / 不可用（如 MiniMax-M2 系列）
async function apiError(resp: { status: number; text(): Promise<string> }, config: Record<string, string>): Promise<Error> {
  const errText = await resp.text();
  let code: unknown;
  try { code = JSON.parse(errText)?.base_resp?.status_code; } catch { /* 非 JSON */ }
  if (code === 2069 || /"status_code"\s*:\s*"?2069"?/.test(errText)) {
    return new Error(`MiniMax 模型「${config.model || DEFAULT_MODEL}」已下线或不可用，请到「设置 → AI 插件」重新选择模型`);
  }
  // 模型名写错，或 Key 无权使用（订阅 Key 调用 MiniMax-M4-Highspeed），接口都报 unknown model (2013)
  if (/unknown model/i.test(errText)) {
    return new Error(`当前 Key 不能使用 MiniMax 模型「${config.model || DEFAULT_MODEL}」：模型名有误，或该模型不对订阅 Key 开放（如 MiniMax-M4-Highspeed 仅限按量付费），请到「设置 → AI 插件」重新选择模型`);
  }
  return new Error(`MiniMax API error: ${resp.status} - ${errText}`);
}

// HTTP 200 但 base_resp 里带错误码（如 1008 余额不足、2056 用量超限）：按出错处理，
// 否则会被当成「AI 什么都没查到」，书被标为已填充
function throwOnBaseRespError(data: Record<string, unknown>): void {
  const base = data.base_resp as { status_code?: number; status_msg?: string } | undefined;
  if (base && typeof base.status_code === 'number' && base.status_code !== 0) {
    throw new Error(`MiniMax API error: status_code=${base.status_code} - ${base.status_msg ?? ''}`);
  }
}

const minmaxPlugin: AiPlugin = {
  name: 'minmax',
  label: 'MiniMax',
  // 听书（ttsEnabled / ttsModel / ttsVoice）：语音合成见 services/tts.ts，与当前选中的 AI 插件无关
  fields: ['apiKey', 'model', 'reasoningEffort', 'webSearch', 'ttsEnabled', 'ttsModel', 'ttsVoice'],
  placeholders: {
    model: 'MiniMax-M3.1-Flash / MiniMax-M4',
    reasoningEffort: '默认（max）',
    webSearch: '关闭',
    ttsEnabled: '关闭',
    ttsModel: 'speech-2.8-turbo',
    ttsVoice: '电台男主播',
  },
  suggestions: {
    model: [
      { value: 'MiniMax-M3.1-Flash', label: '默认，又快又便宜' },
      { value: 'MiniMax-M4', label: '更强，单价约为默认的 5 倍' },
      {
        value: 'MiniMax-M4-Highspeed',
        label: 'M4 高速版，更贵，订阅 Key 不可用',
        notice: 'MiniMax-M4-Highspeed 只对按量付费开放，订阅 Key（一般以 sk-cp- 开头）不能使用。请确认填写的是按量付费的 Key，可以先点页面底部的「测试连接」',
      },
    ],
  },
  options: {
    // 联网搜索：开启后单本操作（整理定卷）走 searchChat；是否联网由 aiManager.isWebSearchEnabled 统一判断
    webSearch: [
      { value: '', label: '关闭' },
      { value: 'on', label: '开启' },
    ],
    ttsEnabled: [
      { value: '', label: '关闭' },
      { value: 'on', label: '开启（阅读器显示「听书」）' },
    ],
    ttsModel: [
      { value: '', label: 'speech-2.8-turbo（约 2 元 / 万字符）' },
      { value: 'speech-2.8-hd', label: 'speech-2.8-hd（音质更好，约 3.5 元 / 万字符）' },
    ],
    ttsVoice: [
      { value: '', label: '电台男主播（默认）' },
      { value: 'Chinese (Mandarin)_Gentleman', label: '温润男声' },
      { value: 'Chinese (Mandarin)_Male_Announcer', label: '播报男声' },
      { value: 'Chinese (Mandarin)_Sincere_Adult', label: '真诚青年' },
      { value: 'Chinese (Mandarin)_Lyrical_Voice', label: '抒情男声' },
      { value: 'Chinese (Mandarin)_Reliable_Executive', label: '沉稳高管' },
      { value: 'Chinese (Mandarin)_Gentle_Senior', label: '温柔学姐' },
      { value: 'Chinese (Mandarin)_News_Anchor', label: '新闻女声' },
      { value: 'Chinese (Mandarin)_Wise_Women', label: '阅历姐姐' },
      { value: 'Chinese (Mandarin)_Warm_Girl', label: '温暖少女' },
      { value: 'female-chengshu', label: '成熟女性' },
    ],
    reasoningEffort: [
      { value: '', label: '默认（max）' },
      { value: 'low', label: 'low（最快、消耗最少）' },
      { value: 'medium', label: 'medium' },
      { value: 'high', label: 'high' },
      { value: 'xhigh', label: 'xhigh' },
      { value: 'max', label: 'max（最慢、最仔细）' },
    ],
  },

  // MiniMax-M2 系列已下线、MiniMax-M3 将从订阅中下线：仍保存着旧模型名时提醒用户重新设置
  configWarning(config: Record<string, string>): string | null {
    const model = (config.model || '').trim().toLowerCase();
    if (model.startsWith('minimax-m2')) {
      return `MiniMax-M2 系列模型已下线，请在「设置 → AI 插件」中重新选择模型（清空模型即使用默认的 ${DEFAULT_MODEL}）`;
    }
    // 必须完全相同：默认的 MiniMax-M3.1-Flash 也以 minimax-m3 开头
    if (model === 'minimax-m3') {
      return `MiniMax-M3 将于 2027 年 1 月 27 日从 MiniMax 订阅中下线，使用订阅 Key 的请在「设置 → AI 插件」中重新选择模型（清空模型即使用默认的 ${DEFAULT_MODEL}）`;
    }
    return null;
  },

  async fillBookInfo(rawText: string, config: Record<string, string>, hint?: { title?: string; author?: string }): Promise<Partial<Book>> {
    const prompt = buildFillPrompt(rawText, config, hint);

    const resp = await fetch(CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      // 填充是依据书目信息整理，不需要深度推理：未设置推理强度时用 low（默认 max 一本要一两分钟）
      body: requestBody(prompt, { reasoningEffort: 'low', ...config }),
    });

    if (!resp.ok) throw await apiError(resp, config);

    const data = await resp.json() as Record<string, unknown>;
    throwOnBaseRespError(data);
    const choices = data.choices as Array<{ message: { content: string } }> | null | undefined;
    const content = choices?.[0]?.message?.content || '{}';

    return parseFillResponse(content, 'minmax') as Partial<Book>;
  },

  async classifyBook(bookInfo: Partial<Book>, config: Record<string, string>): Promise<string> {
    const prompt = `书名：${bookInfo.title || '未知'}，简介：${bookInfo.summary || '无'}
请从以下分类中选一个最合适的：玄幻、修真、都市、历史、科幻、悬疑、言情、武侠、游戏、综合
只返回分类名，不需要解释。`;

    const resp = await fetch(CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body: requestBody(prompt, config),
    });

    if (!resp.ok) throw await apiError(resp, config);

    const data = await resp.json() as Record<string, unknown>;
    const choices = data.choices as Array<{ message: { content: string } }> | null | undefined;
    return choices?.[0]?.message?.content?.trim() || '综合';
  },

  async chat(prompt: string, config: Record<string, string>): Promise<string> {
    const resp = await fetch(CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body: requestBody(prompt, config),
    });
    if (!resp.ok) throw await apiError(resp, config);
    const data = await resp.json() as Record<string, unknown>;
    throwOnBaseRespError(data);
    const choices = data.choices as Array<{ message: { content: string } }> | null | undefined;
    return choices?.[0]?.message?.content || '';
  },

  // 联网问答：模型在 MiniMax 服务端搜索后作答。tool_choice: none 会被拒（400），所以到上限后用一句话要求停止搜索
  async searchChat(prompt: string, config: Record<string, string>): Promise<string> {
    const assistant: unknown[] = [];
    const messages = () => {
      const m: Array<{ role: string; content: unknown }> = [{ role: 'user', content: prompt }];
      if (assistant.length) m.push({ role: 'assistant', content: assistant });
      return m;
    };
    for (let round = 0; round <= SEARCH_ROUNDS; round++) {
      const msgs = messages();
      if (round === SEARCH_ROUNDS) {
        // 暂停时末尾是还没执行的搜索调用（结果在下次续问时才返回）；要求停止搜索前去掉它们，
        // 否则服务端报「tool call result does not follow tool call (2013)」
        const answered = new Set(assistant.map(b => (b as { tool_use_id?: string }).tool_use_id).filter(Boolean));
        const kept = assistant.filter(b => {
          const blk = b as { type?: string; id?: string };
          return blk.type !== 'server_tool_use' || answered.has(blk.id);
        });
        msgs.length = 1;
        if (kept.length) msgs.push({ role: 'assistant', content: kept });
        msgs.push({ role: 'user', content: SEARCH_NUDGE });
      }
      const resp = await fetch(MESSAGES_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: config.model || DEFAULT_MODEL,
          max_tokens: 8192,
          messages: msgs,
          tools: [{ type: 'web_search_20250305', name: 'web_search' }],
        }),
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      });
      if (!resp.ok) throw await apiError(resp, config);
      const data = await resp.json() as {
        type?: string; error?: { message?: string }; stop_reason?: string; content?: Array<{ type: string; text?: string }>;
      };
      // HTTP 200 也可能是错误（如用量超限）：按出错处理，否则会被当成「联网没查到」
      if (data.type === 'error') throw new Error(`MiniMax API error: ${data.error?.message ?? JSON.stringify(data.error)}`);
      throwOnBaseRespError(data as Record<string, unknown>);
      const content = data.content ?? [];
      if (data.stop_reason === 'end_turn') {
        return content.filter(b => b.type === 'text').map(b => b.text ?? '').join('');
      }
      if (data.stop_reason !== 'pause_turn') throw new Error(`联网查询未正常结束（stop_reason=${data.stop_reason}）`);
      assistant.push(...content);
    }
    throw new Error('联网查询未在限定轮次内完成');
  },
};

export default minmaxPlugin;
