import Database from 'better-sqlite3';
import { AiPlugin, Book } from '../types';
import { categoryPaths, getCategoryTree } from '../utils/category-tree';
import { extractJsonObject } from './json-extract';
import deepseekPlugin from './deepseek';
import minmaxPlugin from './minmax';
import ollamaPlugin from './ollama';
import openaiPlugin from './openai';

export const aiPlugins: AiPlugin[] = [
  deepseekPlugin,
  minmaxPlugin,
  ollamaPlugin,
  openaiPlugin,
];

function getActivePlugin(db: Database.Database): { plugin: AiPlugin; config: Record<string, string> } | null {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
  const settings: Record<string, string> = {};
  for (const row of rows) settings[row.key] = row.value;

  const pluginName = settings['ai_plugin'];
  if (!pluginName) return null;

  const plugin = aiPlugins.find(p => p.name === pluginName);
  if (!plugin) return null;

  const config: Record<string, string> = {};
  for (const field of plugin.fields) {
    const value = settings[`ai_${pluginName}_${field}`];
    if (value) config[field] = value;
  }

  return { plugin, config };
}

/**
 * Whether AI is usable: an active plugin is selected AND its credential is filled.
 * Plugins declaring an `apiKey` field require it to be non-empty; otherwise just
 * requiring a valid selected plugin is enough.
 */
export function isAiConfigured(db: Database.Database): boolean {
  const active = getActivePlugin(db);
  if (!active) return false;
  if (active.plugin.fields.includes('apiKey')) {
    return !!(active.config.apiKey && active.config.apiKey.trim());
  }
  return true;
}

/** 当前启用的插件配置已失效（如旧模型已下线）时的提醒文案，否则 null。 */
export function getAiConfigWarning(db: Database.Database): string | null {
  const active = getActivePlugin(db);
  return active?.plugin.configWarning?.(active.config) ?? null;
}

/** Name of the selected AI plugin (the raw `ai_plugin` setting), or null. */
export function getActivePluginName(db: Database.Database): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'ai_plugin'").get() as { value?: string } | undefined;
  return row?.value || null;
}

export interface AiDedupCandidate {
  index: number;
  title: string;
  author?: string;
  chapter_count?: number;
  first_chapter_preview: string;   // 第一章前 300 字
}

export interface AiDedupResult {
  /** 按 input 数组 index 引用；每组的 canonical_index + duplicate_indices */
  groups: Array<{
    canonical_index: number;
    duplicate_indices: number[];
  }>;
}

export interface AiSeriesCandidate {
  index: number;
  title: string;
  author?: string;
}

export interface AiSeriesResult {
  is_series: boolean;
  series_name?: string;
  /** 按 input index 引用的成员顺序 */
  members?: Array<{ index: number; sequence: number }>;
  confidence?: 'high' | 'medium' | 'low';
}

function readSummaryLength(db: Database.Database): string {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'ai_summary_length'").get() as
    | { value: string }
    | undefined;
  const n = parseInt(row?.value ?? '100', 10);
  if (!Number.isFinite(n) || n < 30 || n > 1000) return '100';
  return String(n);
}

/** 分类树的全部路径，AI 填充只能从中选择（多级分类见 utils/category-tree.ts） */
function readCategoryPaths(db: Database.Database): string {
  return categoryPaths(getCategoryTree(db)).join(',');
}

const TEST_TIMEOUT_MS = 60 * 1000;

/**
 * 用给定配置（可以是还没保存的）发一次最小的请求，确认 Key、模型、接口地址可用；失败时抛错。
 * 没有设置推理强度时用 low，测试不需要深度推理。
 */
export async function testAiPlugin(plugin: AiPlugin, config: Record<string, string>, timeoutMs = TEST_TIMEOUT_MS): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${timeoutMs / 1000} 秒内没有收到回复，请检查网络和接口地址`)), timeoutMs);
  });
  try {
    const reply = await Promise.race([plugin.chat('这是连接测试，请只回复：好', { reasoningEffort: 'low', ...config }), timeout]);
    if (!reply.trim()) throw new Error('接口有响应，但没有返回内容');
  } finally {
    clearTimeout(timer);
  }
}

export const aiManager = {
  async fillBookInfo(rawText: string, db: Database.Database, hint?: { title?: string; author?: string }): Promise<Partial<Book>> {
    const active = getActivePlugin(db);
    if (!active) throw new Error('未配置 AI 插件');
    return active.plugin.fillBookInfo(rawText, {
      ...active.config,
      summary_length: readSummaryLength(db),
      categories: readCategoryPaths(db),
    }, hint);
  },

  async classifyBook(bookInfo: Partial<Book>, db: Database.Database): Promise<string> {
    const active = getActivePlugin(db);
    if (!active) throw new Error('未配置 AI 插件');
    return active.plugin.classifyBook(bookInfo, active.config);
  },

  /** 设置里开启了联网搜索，且当前插件支持（只有 MiniMax 实现了 searchChat） */
  isWebSearchEnabled(db: Database.Database): boolean {
    const active = getActivePlugin(db);
    return !!active?.plugin.searchChat && active.config.webSearch === 'on';
  },

  /** 联网搜索后作答；插件不支持时抛错 */
  async searchChat(prompt: string, db: Database.Database): Promise<string> {
    const active = getActivePlugin(db);
    if (!active) throw new Error('未配置 AI 插件');
    if (!active.plugin.searchChat) throw new Error(`AI 插件「${active.plugin.label}」不支持联网搜索`);
    return active.plugin.searchChat(prompt, active.config);
  },

  /** defaults：调用方给的默认参数（如推理强度），用户在设置里配置的值优先 */
  async chat(prompt: string, db: Database.Database, defaults?: Record<string, string>): Promise<string> {
    const active = getActivePlugin(db);
    if (!active) throw new Error('未配置 AI 插件');
    return active.plugin.chat(prompt, { ...defaults, ...active.config });
  },

  async judgeDuplicates(
    candidates: AiDedupCandidate[],
    db: Database.Database,
  ): Promise<AiDedupResult> {
    if (candidates.length < 2) return { groups: [] };
    const prompt = buildDedupPrompt(candidates);
    const raw = await this.chat(prompt, db);
    return parseDedupResponse(raw, candidates.length);
  },

  async judgeSeries(
    candidates: AiSeriesCandidate[],
    db: Database.Database,
  ): Promise<AiSeriesResult> {
    if (candidates.length < 2) return { is_series: false };
    const prompt = buildSeriesPrompt(candidates);
    const raw = await this.chat(prompt, db);
    return parseSeriesResponse(raw, candidates.length);
  },

  /**
   * Normalize chapter titles to a consistent format. AI sees the original titles
   * and returns a normalized version for each (same array length). For very long
   * lists, caller should batch.
   */
  async normalizeChapterTitles(titles: string[], db: Database.Database): Promise<string[]> {
    if (titles.length === 0) return [];
    const numbered = titles.map((t, i) => `${i + 1}. ${t}`).join('\n');
    const prompt = `下面是一本小说的章节标题列表。请把它们统一格式（如统一为"第 N 章 标题"格式），保留每章原本的核心标题文字。

原标题（按顺序）：
${numbered}

请按以下 JSON 格式返回，**只输出 JSON**，数组长度必须等于 ${titles.length}：
{"normalized":["第一章 标题1","第二章 标题2", ...]}

约定：
- 数组顺序必须与输入完全对应
- 如果某章原标题已经规范，可保持不变
- 章节序号请使用阿拉伯数字或简体中文数字（保持本批一致）
- 不要丢失原标题中的关键描述文字`;
    try {
      const raw = await this.chat(prompt, db);
      const parsed = extractJsonObject(raw) as { normalized?: string[] } | undefined;
      if (!parsed) return titles;
      if (!Array.isArray(parsed.normalized) || parsed.normalized.length !== titles.length) {
        return titles;
      }
      return parsed.normalized.map((t, i) => (typeof t === 'string' && t.trim().length > 0) ? t.trim() : titles[i]);
    } catch {
      return titles;  // fall back to originals on any failure
    }
  },

  async judgeGarbled(sample: string, db: Database.Database): Promise<{ is_garbled: boolean; reason?: string }> {
    if (!sample || sample.trim().length === 0) return { is_garbled: true, reason: 'empty sample' };
    const prompt = `下面是一段从文件中读出的文本（前 512 字符）。请判断这是否为乱码：

---
${sample.slice(0, 512)}
---

判定准则：
- 正常的中文小说内容（即使有少量繁体字、古文、罕用字、夹杂英文）= 不是乱码
- 完全无法阅读的随机字符 / 大段问号方框 / 字符错位 = 乱码

请按以下 JSON 格式返回，**只输出 JSON**：
{"is_garbled": true, "reason": "简短说明"}
或
{"is_garbled": false}`;
    try {
      const raw = await this.chat(prompt, db);
      const parsed = extractJsonObject(raw) as { is_garbled?: boolean; reason?: string } | undefined;
      if (!parsed) return { is_garbled: true, reason: 'AI response unparseable' };
      return { is_garbled: parsed.is_garbled !== false, reason: parsed.reason };
    } catch (err) {
      return { is_garbled: true, reason: (err as Error).message };
    }
  },
};

function buildDedupPrompt(candidates: AiDedupCandidate[]): string {
  const blocks = candidates.map((c, i) => (
    `[#${i}]\n书名：${c.title}\n作者：${c.author ?? '未知'}\n章节数：${c.chapter_count ?? '?'}\n第一章节选：${c.first_chapter_preview.slice(0, 300)}`
  )).join('\n---\n');
  return `下面有 ${candidates.length} 本疑似重复的小说，请判断哪些是同一本书的不同版本（哪怕排版/章节标题略有不同）。

${blocks}

请按以下 JSON 格式返回，**只输出 JSON，不要任何其他文字**：
{"groups":[{"canonical_index":0,"duplicate_indices":[2,3]}]}

判定准则（必须严格遵守）：
- **同一本书**：书名、作者、第一章内容基本一致即可（章节数可以不同——常见的是同一本书有不同版本，章节数不同但都是同一本书）。
- canonical_index **必须选章节数最多的那本**（最完整版本）。
- duplicate_indices 是除 canonical 外的同一本书的其他版本。
- 如果没有任何重复，返回 {"groups":[]}。
- 不要把不同书名/作者明显不同的书归到同一组。`;
}

function parseDedupResponse(raw: string, total: number): AiDedupResult {
  try {
    const parsed = extractJsonObject(raw) as AiDedupResult | undefined;
    if (!parsed) return { groups: [] };
    // sanity check indices
    const valid = (parsed.groups ?? []).filter(g =>
      g.canonical_index >= 0 && g.canonical_index < total &&
      g.duplicate_indices.every(i => i >= 0 && i < total && i !== g.canonical_index)
    );
    return { groups: valid };
  } catch {
    return { groups: [] };
  }
}

function buildSeriesPrompt(candidates: AiSeriesCandidate[]): string {
  const blocks = candidates.map((c, i) => `[#${i}] 书名：${c.title} | 作者：${c.author ?? '未知'}`).join('\n');
  return `下面有 ${candidates.length} 本书，请判断它们是否属于同一个系列（如《女生宿舍 1》《女生宿舍 2》《女生宿舍 3》算一个系列）。

${blocks}

请按以下 JSON 格式返回，**只输出 JSON**：
{"is_series": true, "series_name": "女生宿舍", "members": [{"index": 0, "sequence": 1}, {"index": 1, "sequence": 2}], "confidence": "high"}

或如果不是系列：{"is_series": false}

约定：
- series_name 是去除编号后的公共部分
- sequence 是该书在系列中的序号（从 1 开始）
- confidence: high / medium / low
- 同作者 + 标题仅尾缀不同 → high
- 标题相似但作者不同 → low 或 is_series:false`;
}

function parseSeriesResponse(raw: string, total: number): AiSeriesResult {
  try {
    const parsed = extractJsonObject(raw) as AiSeriesResult | undefined;
    if (!parsed) return { is_series: false };
    if (!parsed.is_series) return { is_series: false };
    const members = (parsed.members ?? []).filter(m =>
      m.index >= 0 && m.index < total && m.sequence > 0
    );
    if (members.length < 2) return { is_series: false };
    return {
      is_series: true,
      series_name: parsed.series_name,
      members,
      confidence: parsed.confidence ?? 'medium',
    };
  } catch {
    return { is_series: false };
  }
}
