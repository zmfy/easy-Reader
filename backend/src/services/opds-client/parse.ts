import { JSDOM } from 'jsdom';

// OPDS 1.x（Atom）feed 与 OpenSearch 描述的解析。纯解析：不联网、不读库

export type BookFormat = 'epub' | 'txt' | 'pdf' | 'umd';

export interface NavEntry { kind: 'nav'; title: string; href: string; summary?: string }

export interface BookEntry {
  kind: 'book';
  id: string;
  title: string;
  authors: string[];
  summary?: string;
  categories: string[];
  cover?: string;
  thumbnail?: string;
  download?: { href: string; format: BookFormat };
  unsupported?: string;
}

export interface ParsedFeed {
  title: string;
  entries: Array<NavEntry | BookEntry>;
  next?: string;
  prev?: string;
  searchDescription?: string;
}

export class OpdsParseError extends Error {
  constructor(message = '不是 OPDS 目录') {
    super(message);
    this.name = 'OpdsParseError';
  }
}

const REL_ACQ = 'http://opds-spec.org/acquisition';
const REL_OPEN = 'http://opds-spec.org/acquisition/open-access';
const REL_ACQ_PREFIX = 'http://opds-spec.org/acquisition/';
const REL_IMAGE = 'http://opds-spec.org/image';
const REL_THUMB = 'http://opds-spec.org/image/thumbnail';

// 数值越小优先级越高
const FORMAT_PRIORITY: BookFormat[] = ['epub', 'txt', 'pdf', 'umd'];

function parseXml(xml: string): Document {
  try {
    return new JSDOM(xml, { contentType: 'application/xml' }).window.document;
  } catch {
    throw new OpdsParseError();
  }
}

function children(el: Element, name: string): Element[] {
  return Array.from(el.children).filter(c => c.localName === name);
}

function childText(el: Element, name: string): string {
  const c = children(el, name)[0];
  return c?.textContent?.trim() ?? '';
}

function resolve(href: string | null, baseUrl: string): string | undefined {
  if (!href) return undefined;
  try {
    return new URL(href.trim(), baseUrl).href;
  } catch {
    return undefined;
  }
}

interface LinkInfo { rel: string; href: string; type: string }

function linksOf(el: Element, baseUrl: string): LinkInfo[] {
  const out: LinkInfo[] = [];
  for (const l of children(el, 'link')) {
    const href = resolve(l.getAttribute('href'), baseUrl);
    if (!href) continue;
    out.push({ rel: l.getAttribute('rel') ?? '', href, type: l.getAttribute('type') ?? '' });
  }
  return out;
}

let htmlDoc: Document | undefined;
function htmlToText(html: string): string {
  if (!htmlDoc) htmlDoc = new JSDOM('').window.document;
  const box = htmlDoc.createElement('div');
  box.innerHTML = html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d)>/gi, '\n');
  return (box.textContent ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();
}

function summaryOf(entry: Element): string | undefined {
  const el = children(entry, 'summary')[0] ?? children(entry, 'content')[0];
  if (!el) return undefined;
  const type = el.getAttribute('type') ?? 'text';
  let text: string;
  if (type === 'xhtml') text = htmlToText(el.innerHTML);
  else if (type === 'html' || type === 'text/html') text = htmlToText(el.textContent ?? '');
  else text = (el.textContent ?? '').trim();
  return text || undefined;
}

function formatOf(type: string, href: string): BookFormat | undefined {
  const mime = type.split(';')[0].trim().toLowerCase();
  const pathname = href.split(/[?#]/)[0].toLowerCase();
  if (mime === 'application/epub+zip') return 'epub';
  if (mime === 'text/plain') return 'txt';
  if (mime === 'application/pdf') return 'pdf';
  if (pathname.endsWith('.umd')) return 'umd';
  return undefined;
}

function unsupportedFormatName(type: string, href: string): string {
  const mime = type.split(';')[0].trim().toLowerCase();
  const pathname = href.split(/[?#]/)[0].toLowerCase();
  if (mime === 'application/x-mobipocket-ebook' || pathname.endsWith('.mobi')) return 'MOBI';
  if (mime === 'application/vnd.amazon.ebook' || mime === 'application/x-mobi8-ebook' || /\.azw3?$/.test(pathname)) return 'AZW3';
  if (mime.includes('fb2') || /\.fb2(\.zip)?$/.test(pathname)) return 'FB2';
  const ext = /\.([a-z0-9]{2,5})$/.exec(pathname)?.[1];
  if (ext) return ext.toUpperCase();
  const sub = mime.split('/')[1];
  return (sub || '未知').toUpperCase();
}

function parseEntry(entry: Element, baseUrl: string): NavEntry | BookEntry | undefined {
  const links = linksOf(entry, baseUrl);
  const title = childText(entry, 'title');
  const acq = links.filter(l => l.rel === REL_ACQ || l.rel === REL_OPEN);
  const restricted = links.filter(l => l.rel.startsWith(REL_ACQ_PREFIX) && l.rel !== REL_OPEN);

  if (acq.length === 0 && restricted.length === 0) {
    const nav = links.find(l => l.type.includes('profile=opds-catalog') && !['self', 'alternate', 'related'].includes(l.rel));
    if (!nav) return undefined;
    const summary = summaryOf(entry);
    return { kind: 'nav', title, href: nav.href, ...(summary ? { summary } : {}) };
  }

  const book: BookEntry = {
    kind: 'book',
    id: childText(entry, 'id'),
    title,
    authors: children(entry, 'author').map(a => childText(a, 'name')).filter(Boolean),
    categories: children(entry, 'category').map(c => (c.getAttribute('label') || c.getAttribute('term') || '').trim()).filter(Boolean),
  };
  const summary = summaryOf(entry);
  if (summary) book.summary = summary;
  const cover = links.find(l => l.rel === REL_IMAGE);
  const thumb = links.find(l => l.rel === REL_THUMB);
  if (cover) book.cover = cover.href;
  if (thumb) book.thumbnail = thumb.href;

  let best: { href: string; format: BookFormat } | undefined;
  for (const l of acq) {
    const format = formatOf(l.type, l.href);
    if (!format) continue;
    if (!best || FORMAT_PRIORITY.indexOf(format) < FORMAT_PRIORITY.indexOf(best.format)) best = { href: l.href, format };
  }
  if (best) book.download = best;
  else if (acq.length > 0) book.unsupported = `只有 ${unsupportedFormatName(acq[0].type, acq[0].href)} 格式`;
  else book.unsupported = '需要购买或借阅';
  // 没有 <id> 的条目要有各自的 id：否则选中一本等于选中全部、封面错位
  if (!book.id) book.id = book.download?.href || book.cover || book.thumbnail || title;
  return book;
}

export function parseFeed(xml: string, baseUrl: string): ParsedFeed {
  const doc = parseXml(xml);
  const root = doc.documentElement;
  if (!root || root.localName !== 'feed') throw new OpdsParseError();

  const links = linksOf(root, baseUrl);
  const feed: ParsedFeed = { title: childText(root, 'title'), entries: [] };
  for (const e of children(root, 'entry')) {
    const parsed = parseEntry(e, baseUrl);
    if (parsed) feed.entries.push(parsed);
  }
  const next = links.find(l => l.rel === 'next');
  const prev = links.find(l => l.rel === 'previous' || l.rel === 'prev');
  const search = links.find(l => l.rel === 'search' && l.type.includes('opensearchdescription')) ?? links.find(l => l.rel === 'search');
  if (next) feed.next = next.href;
  if (prev) feed.prev = prev.href;
  if (search) feed.searchDescription = search.href;
  return feed;
}

export function parseOpenSearch(xml: string, baseUrl: string): string | undefined {
  let doc: Document;
  try {
    doc = parseXml(xml);
  } catch {
    return undefined;
  }
  const urls = Array.from(doc.getElementsByTagNameNS('*', 'Url'))
    .filter(u => (u.getAttribute('template') ?? '').includes('{searchTerms}'));
  const atom = urls.find(u => (u.getAttribute('type') ?? '').includes('atom+xml'));
  const template = atom?.getAttribute('template');
  if (!template) return undefined;
  const abs = resolve(template, baseUrl);
  // new URL 会把路径里的花括号转义，占位符要还原
  return abs?.replace(/%7BsearchTerms%7D/gi, '{searchTerms}').replace(/%7BstartPage\?%7D/gi, '{startPage?}');
}
