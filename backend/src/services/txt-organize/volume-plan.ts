import Database from 'better-sqlite3';
import { aiManager } from '../../ai/ai-manager';
import { extractJsonObject } from '../../ai/json-extract';
import { Candidate } from './candidates';
import { chatWithRetry, Label } from './judge';
import { buildOutline, chapterPrefix, isMarkerLine, Outline } from './outline';
import { headingParts, NUM_CHARS, trimTitleEdge } from './structure';

export interface PlanGroup { type: 'part' | 'volume'; startId: number; name: string }

export const VOLUME_PLAN_INSTRUCTIONS = `你是中文网络小说 TXT 的目录整理助手。下面是这本书的「全书目录提纲」：每行是 #id、标签（part 部 / volume 卷 / chapter 章）、原文标题行、正文字数，有时带 volumeTitle（逐批判断时推测的卷名，仅供参考）。连续的同类章节已被折叠，写作「…（省略 N 章）」，只保留每段的首尾。请像读者一样通览全书，判断这本书怎么分部、分卷。

判断要点：
1. 卷可能由独立的卷标题行开始，也可能由章名里的书名前缀变化开始（如「鬼吹灯之精绝古城 第一章」换成「鬼吹灯之龙岭迷窟 第一章」），也可能只在前一卷末尾写了「第X卷（完）」。
2. 卷末标记（如「第一卷（完）」「本卷终章」「这一卷的最后一章了」）不是新卷的开始，新卷从它之后的第一章开始。卷末标记必须明确说某一卷结束了；只是提到「卷」「部」字的作者附言或正文（如「这一卷的主线和结局早就想好了」「找一部好的剑经」）不是卷末标记，不能据此分卷。
3. 作者写错的卷号（重复、跳号、笔误）以前后文为准，不要照搬。
4. 正文里出现的书名、说明文字不是卷。
5. 卷名原样摘自原文，不含「第X卷」之类的编号、书名号、「前言」等字样；原文没有卷名就留空字符串。不要自己编号，编号由程序加。
6. 「正文」「正文卷」「作品相关」是栏目标签，不是卷名：这样的行仍可以是某个卷的起点，但卷名必须留空字符串。
7. startId 是该部 / 卷开始的那一行的 #id，必须是提纲里实际列出的 id（不能是「省略」的行）。若这一行是独立的部 / 卷标题行，startId 就是标题行；若是章节行，说明这个部 / 卷是推断出来的（没有独立标题行），这一章是它的第一章。部和它的第一卷可以使用同一个 startId。部、卷各自的 startId 必须严格递增。
8. 全书没有分卷就返回空数组。
9. 原文没有依据的地方（没有卷标题行、没有卷末标记、章名前缀也没变化）不要建卷，不要凭感觉切分。

另外，如果你确实熟悉这本书、清楚它的官方分卷，可以在 knownVolumes 里按先后顺序列出全书每一卷（包括原文已有标记的卷、番外），每卷写：
- name：卷名（不含「第X卷」编号）
- startChapterNo：该卷第一章在原文里的章号（阿拉伯数字）
- startChapterTitle：该卷第一章的章名（不含「第N章」）
程序会用原文逐卷核对章号和章名，任何一卷对不上，整张 knownVolumes 作废。不确定就返回空数组，不要猜。

只返回 JSON，格式：
{"groups":[{"type":"part","startId":3,"name":""},{"type":"volume","startId":3,"name":"精绝古城"},{"type":"volume","startId":120,"name":"云南虫谷"}],"knownVolumes":[{"name":"精绝古城","startChapterNo":1,"startChapterTitle":"……"}],"notes":[]}`;

/** 栏目标签，不是卷名 */
const SECTION_LABELS = ['正文', '正文卷', '作品相关'];
/** 卷末标记：非章节行、无章节编号，且以「完」结尾（可跟右括号），如「第一卷（完）」「（第三卷完）」 */
const isEndMarker = (text: string) => isMarkerLine(text) && headingParts(text).unit !== 'chapter' && /完\s*[)）]?\s*$/.test(text.trim());
const squash = (s: string) => s.replace(/\s+/g, '');

export function validatePlan(
  raw: string, candidates: Candidate[], labels: Label[], outline: Outline,
): { groups: PlanGroup[]; knownVolumes?: unknown } | { error: string } {
  const obj = extractJsonObject(raw);
  if (!obj || !Array.isArray(obj.groups)) return { error: '无法解析 JSON，或缺少 groups 数组' };

  const labelById = new Map<number, Label>();
  for (const l of labels) labelById.set(l.id, l);
  const textOf = (id: number) => candidates[id]?.text ?? '';
  const isChapter = (id: number) => labelById.get(id)?.type === 'chapter';

  const groups: PlanGroup[] = [];
  const lastStart: Record<string, number> = { part: -1, volume: -1 };
  for (const item of obj.groups as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object') return { error: 'groups 中有不是对象的项' };
    const { type, startId } = item;
    if (type !== 'part' && type !== 'volume') return { error: `type 必须是 part 或 volume（收到 ${JSON.stringify(type)}）` };
    if (typeof startId !== 'number' || !Number.isInteger(startId)) return { error: `startId 必须是整数（收到 ${JSON.stringify(startId)}）` };
    if (item.name !== undefined && typeof item.name !== 'string') return { error: 'name 必须是字符串' };
    if (!outline.ids.has(startId)) return { error: `startId ${startId} 不在提纲里（不能指向「省略」的行或不存在的 id）` };

    let start = startId;
    const text = textOf(start);
    const lab = labelById.get(start)?.type;
    if (isEndMarker(text)) {
      // 卷末标记不是新卷的开始：顺延到它之后的第一个章节行
      let next = -1;
      for (let i = start + 1; i < candidates.length; i++) if (isChapter(i)) { next = i; break; }
      if (next < 0) return { error: `startId ${startId} 是卷末标记，其后没有章节行` };
      start = next;
    } else if (lab !== 'part' && lab !== 'volume' && lab !== 'chapter' && !isMarkerLine(text)) {
      return { error: `startId ${startId} 所指行不是部 / 卷 / 章节行` };
    }
    if (start <= lastStart[type]) return { error: `${type} 的 startId 必须严格递增（${startId} 之前已有 ${lastStart[type]}）` };
    lastStart[type] = start;
    groups.push({ type, startId: start, name: typeof item.name === 'string' ? item.name : '' });
  }

  const hasVolume = groups.some(g => g.type === 'volume');
  const batchHadVolumes = labels.some(l => l.type === 'part' || l.type === 'volume' || !!l.volumeTitle);
  if (batchHadVolumes && !hasVolume) return { error: '逐批判断已发现部 / 卷，但没有返回任何卷，不能整体丢掉分卷' };

  if (hasVolume) {
    const first = Math.min(...groups.map(g => g.startId));
    let before = 0;
    for (let i = 0; i < first && i < candidates.length; i++) if (isChapter(i)) before++;
    if (before > 3) return { error: `第一个部 / 卷（#${first}）之前还有 ${before} 个章节行，开头的卷被漏掉了` };
  }

  // 卷名必须出自起点行或其后前 3 个章节行，否则清空（不影响整体）
  for (const g of groups) {
    const name = squash(trimTitleEdge(g.name));
    if (!name || SECTION_LABELS.includes(name)) { g.name = ''; continue; }
    const sources = [textOf(g.startId)];
    for (let i = g.startId, n = 0; i < candidates.length && n < 3; i++) {
      if (isChapter(i)) { sources.push(textOf(i)); n++; }
    }
    g.name = sources.some(s => squash(s).includes(name)) ? trimTitleEdge(g.name) : '';
  }
  return { groups: dropBaselessVolumes(groups, candidates, labels), knownVolumes: obj.knownVolumes };
}

/** 提到某一卷 / 部：第N卷、本卷、这一卷、此卷、该卷、上一卷（部同） */
const VOLUME_REF = `(?:第\\s*${NUM_CHARS}\\s*|本|这一|此|该|上一)[卷部]`;
/** 卷末标记：提到某一卷后 8 字以内说它完 / 终 / 结束 / 最后一章，如「第二卷《山水郎》结束」「本卷终章」「这一卷的最后一章了」 */
const VOLUME_END_RE = new RegExp(`${VOLUME_REF}[^。！？!?]{0,8}?(?:完|终|结束|最后一章)`);
/** 独立的卷 / 部标题行：短行、以「第N卷 / 第N部」开头 */
const VOLUME_HEADING_RE = new RegExp(`^[（(【\\[]?第\\s*${NUM_CHARS}\\s*[卷部]`);
const VOLUME_HEADING_MAX = 30;

/** 能作为无名卷界依据的行：卷末标记或独立卷标题行。只是提到「卷」「部」字的附言、正文不算 */
export function isVolumeEvidence(text: string): boolean {
  const t = text.trim();
  return VOLUME_END_RE.test(t) || (t.length <= VOLUME_HEADING_MAX && VOLUME_HEADING_RE.test(t));
}

/**
 * 去掉原文无依据的无名卷：卷名为空、起点是章节行，且与前一章节行章名前缀相同、两者之间没有卷末标记 / 卷标题行
 * （isVolumeEvidence）。这样的卷是 AI 凭空猜的分界或看错了附言，不建
 */
export function dropBaselessVolumes(groups: PlanGroup[], candidates: Candidate[], labels: Label[]): PlanGroup[] {
  const isChapter = (id: number) => labels[id]?.type === 'chapter';
  return groups.filter(g => {
    if (g.type !== 'volume' || g.name !== '' || !isChapter(g.startId)) return true;
    let prev = -1;
    for (let i = g.startId - 1; i >= 0; i--) if (isChapter(i)) { prev = i; break; }
    if (prev < 0) return true;
    for (let i = prev + 1; i < g.startId; i++) if (isVolumeEvidence(candidates[i].text)) return true;
    const a = chapterPrefix(candidates[prev].text);
    const b = chapterPrefix(candidates[g.startId].text);
    return a === null || b === null || a !== b;
  });
}

/** 联网查分卷的提示词：只要卷名和起始章号（要章名会让模型逐卷反复搜索，又慢又贵） */
export function buildSearchPrompt(book: { title: string; author?: string | null }): string {
  return `请联网查询网络小说《${book.title}》（作者：${book.author || '未知'}）的官方分卷：按先后顺序列出全书每一卷（含番外），每卷只要卷名（不含「第X卷」编号）和该卷第一章的章号（阿拉伯数字）。
搜索一两次、找到一份完整可信的分卷目录（如百科、正版站目录）就直接作答，不要逐卷反复核实，不需要章名。查不到的卷不要猜；查不到这本书的分卷就返回空数组。
只返回 JSON：{"knownVolumes":[{"name":"卷名","startChapterNo":1}],"sources":["url"]}`;
}

/** 用核对通过的分卷表替换 groups 中的卷，部沿用 groups */
function mergeVolumes(groups: PlanGroup[], volumes: PlanGroup[]): PlanGroup[] {
  return [...groups.filter(g => g.type === 'part'), ...volumes]
    .sort((a, b) => a.startId - b.startId || (a.type === 'part' ? -1 : 1) - (b.type === 'part' ? -1 : 1));
}

export async function planVolumes(
  candidates: Candidate[], labels: Label[],
  book: { title: string; author?: string | null }, db: Database.Database,
  opts: { webSearch?: boolean } = {},
): Promise<{ plan: PlanGroup[] | null; notes: string[] }> {
  const outline = buildOutline(candidates, labels);
  if (!outline) return { plan: null, notes: ['全书定卷未采用：目录提纲过长'] };

  const base = `${VOLUME_PLAN_INSTRUCTIONS}\n\n书名：${book.title}\n作者：${book.author || '未知'}\n\n全书目录提纲：\n${outline.text}`;
  let reason = '';
  let res: { groups: PlanGroup[]; knownVolumes?: unknown } | null = null;
  try {
    for (let attempt = 0; attempt < 2 && !res; attempt++) {
      const prompt = attempt === 0 ? base
        : `${base}\n\n你上一次的回答不合格：${reason}\n请改正后重新只返回 JSON。`;
      const r = validatePlan(await chatWithRetry(prompt, db), candidates, labels, outline);
      if ('groups' in r) res = r;
      else reason = r.error;
    }
  } catch (e) {
    return { plan: null, notes: [`全书定卷未采用：AI 调用失败（${e instanceof Error ? e.message : String(e)}）`] };
  }
  if (!res) return { plan: null, notes: [`全书定卷未采用：${reason}`] };

  const extra: string[] = [];
  // AI 凭对本书的了解给出的分卷表：须逐卷核对起始章名
  if (Array.isArray(res.knownVolumes) && res.knownVolumes.length > 0) {
    const known = validateKnownVolumes(res.knownVolumes, res.groups, candidates, labels);
    if ('volumes' in known) {
      return { plan: mergeVolumes(res.groups, known.volumes), notes: [`全书定卷：采用 AI 对本书的了解定出 ${known.volumes.length} 卷（各卷起始章名均与原文核对一致）`] };
    }
    extra.push(`AI 提供的本书分卷未采用：${known.error}`);
  }

  // 联网查分卷（发起整理时勾选）：按起始章号核对，失败不影响整理
  if (opts.webSearch) {
    try {
      const obj = extractJsonObject(await aiManager.searchChat(buildSearchPrompt(book), db));
      const table = obj?.knownVolumes;
      if (!Array.isArray(table) || table.length === 0) {
        extra.push('联网未查到本书的分卷');
      } else {
        const found = validateKnownVolumes(table, res.groups, candidates, labels, { requireTitle: false });
        if ('volumes' in found) {
          const sources = Array.isArray(obj!.sources) ? (obj!.sources as unknown[]).filter(x => typeof x === 'string').slice(0, 3) : [];
          const from = sources.length ? `（来源：${sources.join('、')}）` : '';
          return { plan: mergeVolumes(res.groups, found.volumes), notes: [`全书定卷：联网查到本书分卷 ${found.volumes.length} 卷，起始章号与原文核对一致${from}`, ...extra] };
        }
        extra.push(`联网查到的分卷未采用：${found.error}`);
      }
    } catch (e) {
      extra.push(`联网查询分卷失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const parts = res.groups.filter(g => g.type === 'part').length;
  const volumes = res.groups.length - parts;
  const note = res.groups.length === 0 ? '全书定卷：AI 判断全书不分卷' : `全书定卷：AI 定出 ${parts} 部 ${volumes} 卷`;
  return { plan: res.groups, notes: [note, ...extra] };
}

export interface KnownVolume { name: string; startChapterNo: number; startChapterTitle?: string }

/** 章名 / 卷名比较用：去掉标点、符号和空白 */
const titleKey = (s: string) => s.replace(/[\p{P}\p{S}\s]/gu, '');

/**
 * 核对 AI 给出的分卷表（凭记忆或联网查到）：每卷按起始章号在原文里定位（从上一卷起点之后向后找）；
 * requireTitle（默认）时还须给出起始章名且与原文一致，否则取该章号的第一个章节行。
 * 原文的卷界（groups 中的卷）：有卷名的必须在表里从同一章开始且卷名一致；无名的（附言等推断）对上超过半数即可。
 * 任何一卷对不上整张表作废。与原文卷界对应的卷，起点沿用原文的起点行（如卷标题行）
 */
export function validateKnownVolumes(
  raw: unknown, groups: PlanGroup[], candidates: Candidate[], labels: Label[],
  opts: { requireTitle?: boolean } = {},
): { volumes: PlanGroup[] } | { error: string } {
  const requireTitle = opts.requireTitle !== false;
  if (!Array.isArray(raw)) return { error: '分卷表不是数组' };
  if (raw.length < 2) return { error: '分卷表少于 2 卷' };
  const isChapter = (id: number) => labels[id]?.type === 'chapter';
  const known: KnownVolume[] = [];
  for (const item of raw as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !titleKey(item.name)
      || typeof item.startChapterNo !== 'number' || !Number.isInteger(item.startChapterNo)
      || (requireTitle && (typeof item.startChapterTitle !== 'string' || !titleKey(item.startChapterTitle)))) {
      return { error: '分卷表中有字段缺失或类型不对的项' };
    }
    known.push({
      name: item.name.trim(), startChapterNo: item.startChapterNo,
      startChapterTitle: requireTitle ? item.startChapterTitle as string : undefined,
    });
  }

  // 逐卷定位
  const located: number[] = [];
  let from = 0;
  for (const [k, v] of known.entries()) {
    const label = `第${k + 1}卷《${v.name}》`;
    const want = v.startChapterTitle === undefined ? null : titleKey(v.startChapterTitle);
    let firstSameNo = -1;
    let hit = -1;
    for (let i = from; i < candidates.length; i++) {
      if (!isChapter(i)) continue;
      const hp = headingParts(candidates[i].text);
      if (hp.num !== v.startChapterNo) continue;
      if (firstSameNo < 0) firstSameNo = i;
      if (want === null || titleKey(hp.name) === want) { hit = i; break; }
    }
    if (hit < 0) {
      if (firstSameNo < 0) return { error: `${label}：原文找不到第 ${v.startChapterNo} 章` };
      return { error: `${label}：原文第 ${v.startChapterNo} 章章名是「${headingParts(candidates[firstSameNo].text).name}」，与 AI 说的「${v.startChapterTitle}」不符` };
    }
    located.push(hit);
    from = hit + 1;
  }

  // 对照原文的卷界
  const volumes: PlanGroup[] = known.map((v, k) => ({ type: 'volume', startId: located[k], name: v.name }));
  // 只按章号核对（联网表）时，原文必须至少有一个卷界可以对照，否则等于没核对
  if (!requireTitle && !groups.some(g => g.type === 'volume')) {
    return { error: '原文没有可核对的卷界，只按章号无法确认这张表' };
  }
  // 有卷名的原文卷界必须全部对上；无名的推断卷界（附言、卷末标记推断，AI 可能看错）对上超过半数即可
  let unnamedTotal = 0;
  const unnamedMissed: string[] = [];
  for (const g of groups) {
    if (g.type !== 'volume') continue;
    let first = g.startId;
    while (first < candidates.length && !isChapter(first)) first++;
    const k = located.indexOf(first);
    const what = g.name ? `原文的《${g.name}》` : '原文的一个卷界';
    if (!g.name) unnamedTotal++;
    if (k < 0 && !g.name) { unnamedMissed.push(candidates[first]?.text ?? ''); continue; }
    if (k < 0) return { error: `${what}从「${candidates[first]?.text ?? ''}」开始，表里没有从这一章开始的卷` };
    const a = titleKey(g.name);
    const b = titleKey(known[k].name);
    if (a && !(a.includes(b) || b.includes(a))) {
      return { error: `${what}从「${candidates[first]?.text ?? ''}」开始，表里这一卷叫《${known[k].name}》，卷名不一致` };
    }
    volumes[k].startId = g.startId;
  }
  if (unnamedTotal > 0 && (unnamedTotal - unnamedMissed.length) * 2 <= unnamedTotal) {
    return { error: `原文推断的 ${unnamedTotal} 个卷界只对上 ${unnamedTotal - unnamedMissed.length} 个（对不上：${unnamedMissed.map(t => `「${t}」`).join('、')}）` };
  }
  return { volumes };
}
