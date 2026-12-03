import Database from 'better-sqlite3';
import { extractJsonObject } from '../../../ai/json-extract';
import { chatWithRetry, ContentBlocked } from '../judge';
import type { LineIndex } from './summary';
import { HeadingPattern, PatternMatch, validatePattern } from './validate';

export interface LearnedPatterns {
  accepted: Array<{ pattern: HeadingPattern; matches: PatternMatch[] }>;
  notes: string[];
}

/** 最多让 AI 认几轮（含第一轮） */
export const MAX_PATTERN_ROUNDS = 3;
/** 每轮最多处理几条写法，多余的忽略 */
const MAX_PATTERNS_PER_ROUND = 10;
/** 上一轮回复附在反馈提示里的长度上限（字） */
const MAX_ECHO_CHARS = 3000;

export const PATTERN_INSTRUCTIONS = `你是中文网络小说 TXT 的目录整理助手。下面是这本书的「短行统计摘要」：只统计去掉首尾空白后 ≤60 字的非空行，按「写法形状」归类（# 表示编号），每类给出出现次数、位置分布、均匀度和头 / 中 / 尾样例，并附现有规则的识别结果作对照。请判断这本书的章节标题、卷 / 部分组标题分别是哪些写法，并为每种写法给出一条正则。

只返回 JSON。下面的例子只示意 JSON 格式，不要照搬其中的卷名 / 单位字 / 正则；这本书的真实写法可能和例子完全不同，请按摘要里的实际写法来写。格式如下：
{"patterns":[{"role":"chapter","regex":"^(?<vol>[上下]卷)\\\\s*(?<num>第[一二三四五六七八九十百零〇两]+回)","examples":["上卷 第一回　灵根育孕源流出　心性修持大道生","下卷 第五十回　情乱性从因爱欲　神昏心动遇魔头"],"volumeGroup":"vol"}],"notes":"可为空：给审核人的说明"}

要求：
1. role 取 chapter（章节标题）/ volume（卷标题）/ part（部标题）。
2. regex 用 JavaScript 语法，作用于去掉首尾空白后的单行，长度不超过 200 字；不要写嵌套量词（如 (a+)+、(.*)*），不要写会匹配大量正文短句的宽泛写法。
3. 可选命名分组：num（章节编号，用于检查编号递增）、vol（行内带的卷 / 部名，如「上卷」；若用别的分组名，在 volumeGroup 里写出分组名）。
4. examples 给 2～3 条该写法的书中原文行，必须是摘要里出现过的样例或书中真实存在的行，去掉首尾空白后与原文完全相同。
5. 现有规则已能认出的写法可以不重复给；现有规则已够用时 patterns 返回空数组。
6. 一条正则要覆盖该写法在全书的所有标题，而不只是样例里出现的那几行：编号部分用能覆盖全书的字符类，中文数字要含 零〇一二三四五六七八九十百千万两，同时兼顾阿拉伯数字和全角数字，不要只写样例里见到的字。
7. 一种写法一条，不要为同一种写法给多条几乎相同的正则。`;

interface Accepted { pattern: HeadingPattern; matches: PatternMatch[] }

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 去掉摘要里的全部样例行（「    第N行：…」），只留统计 */
function stripSamples(summary: string): string {
  return summary.split('\n').filter(l => !/^ {4}第\d+行：/.test(l)).join('\n');
}

function toPattern(raw: unknown): HeadingPattern | string {
  if (!raw || typeof raw !== 'object') return '有一条写法不是对象';
  const o = raw as Record<string, unknown>;
  if (o.role !== 'chapter' && o.role !== 'volume' && o.role !== 'part') {
    return `写法『${String(o.regex)}』的 role 必须是 chapter / volume / part`;
  }
  if (typeof o.regex !== 'string') return '有一条写法缺少 regex';
  const p: HeadingPattern = {
    role: o.role,
    regex: o.regex,
    examples: Array.isArray(o.examples) ? o.examples.map(x => String(x)) : [],
  };
  if (typeof o.volumeGroup === 'string' && o.volumeGroup) p.volumeGroup = o.volumeGroup;
  return p;
}

/**
 * 让 AI 通览短行统计摘要，归纳这本书的标题写法；程序验收，不合格则带具体问题重认（最多 3 轮）。
 * 永不抛错：失败时 accepted 为空，原因写进 notes。
 */
export async function learnHeadingPatterns(
  input: {
    index: LineIndex;
    summary: string;
    existingLineNos: Set<number>;
    book: { title: string; author?: string | null };
    /** 规则已识别的卷 / 部标题行号，供章节编号「跳回」检查放行 */
    restartLineNos?: number[];
  },
  db: Database.Database,
): Promise<LearnedPatterns> {
  const accepted: Accepted[] = [];
  const restartLineNos = new Set<number>(input.restartLineNos || []);
  let summary = input.summary;
  let stripped = false;
  let lastReply = '';
  let problems: string[] = [];
  let failNote = '';

  try {
    for (let round = 0; round < MAX_PATTERN_ROUNDS; round++) {
      const base = `${PATTERN_INSTRUCTIONS}\n\n${summary}`;
      let prompt = base;
      if (round > 0) {
        const keep = accepted.length
          ? `\n\n以下写法已合格、固定保留：${accepted.map(a => `『${a.pattern.regex}』`).join('、')}，只需改正或补充其余。`
          : '';
        prompt = `${base}\n\n你上一次的回答：\n${lastReply.slice(0, MAX_ECHO_CHARS)}\n\n程序验收发现以下问题：\n${problems.map((p, i) => `${i + 1}. ${p}`).join('\n')}${keep}\n请改正后重新只返回 JSON。`;
      }

      let reply: string;
      try {
        reply = await chatWithRetry(prompt, db);
      } catch (e) {
        if (e instanceof ContentBlocked && !stripped) {
          // 无法定位被拦的样例行：去掉全部样例只留统计，重试一次
          stripped = true;
          summary = stripSamples(summary);
          round--;
          continue;
        }
        failNote = e instanceof ContentBlocked ? `AI 内容审核拦截（${e.message}）` : `AI 调用失败（${errMsg(e)}）`;
        break;
      }
      lastReply = reply;

      const obj = extractJsonObject(reply);
      if (!obj || !Array.isArray(obj.patterns)) {
        problems = ['返回的不是规定格式的 JSON'];
        continue;
      }
      if (obj.patterns.length === 0) {
        problems = [];
        break;
      }

      problems = [];
      const proposed: HeadingPattern[] = [];
      for (const raw of (obj.patterns as unknown[]).slice(0, MAX_PATTERNS_PER_ROUND)) {
        const p = toPattern(raw);
        if (typeof p === 'string') problems.push(p);
        else if (!accepted.some(a => a.pattern.regex === p.regex) && !proposed.some(q => q.regex === p.regex)) proposed.push(p);
      }
      // 卷 / 部先验：其匹配行作为章节编号重新开始的位置
      proposed.sort((a, b) => Number(a.role === 'chapter') - Number(b.role === 'chapter'));
      for (const p of proposed) {
        const check = validatePattern(p, input.index, input.existingLineNos, [...restartLineNos]);
        if (check.ok) {
          accepted.push({ pattern: p, matches: check.matches });
          if (p.role !== 'chapter') check.matches.forEach(m => restartLineNos.add(m.lineNo));
        } else {
          problems.push(...check.problems);
        }
      }
      if (problems.length === 0) break;
    }
  } catch (e) {
    // 兜底：本步任何意外都不能中断整理
    failNote = `内部错误（${errMsg(e)}）`;
  }

  const notes: string[] = [];
  if (accepted.length > 0) {
    const eg = accepted.slice(0, 3).map(a => `${a.pattern.role}『${a.pattern.examples[0] || a.pattern.regex}』匹配 ${a.matches.length} 行`).join('；');
    notes.push(`AI 识别标题写法：采用 ${accepted.length} 条（例：${eg}）`);
    if (problems.length > 0) notes.push(`另有写法未采用：${problems.slice(0, 3).join('；')}`);
  } else if (failNote) {
    notes.push(`未采用 AI 识别的标题写法：${failNote}`);
  } else if (problems.length > 0) {
    notes.push(`未采用 AI 识别的标题写法：${problems.slice(0, 3).join('；')}`);
  }
  return { accepted, notes };
}
