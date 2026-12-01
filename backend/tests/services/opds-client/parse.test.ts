import fs from 'fs';
import path from 'path';
import { parseFeed, parseOpenSearch, OpdsParseError, BookEntry, NavEntry } from '../../../src/services/opds-client/parse';

const fx = (name: string) => fs.readFileSync(path.join(__dirname, '../../fixtures/opds-client', name), 'utf8');
const BASE = 'https://lib.example.com/opds/root';

describe('opds-client parseFeed', () => {
  it('导航 feed 解析出 nav 条目与绝对地址', () => {
    const feed = parseFeed(fx('easyreader-root.xml'), BASE);
    expect(feed.title).toBe('easyReader 书库');
    expect(feed.searchDescription).toBe('https://lib.example.com/opds/opensearch.xml');
    const navs = feed.entries as NavEntry[];
    expect(navs.map(e => e.kind)).toEqual(['nav', 'nav', 'nav']);
    expect(navs[0]).toMatchObject({ title: '最近添加', href: 'https://lib.example.com/opds/recent', summary: '最近导入的书' });
    expect(navs[1].href).toBe('https://lib.example.com/opds/categories');
    expect(navs[2].href).toBe('https://lib.example.com/authors');
  });

  it('书目：作者、简介去 HTML、分类、封面与缩略图', () => {
    const feed = parseFeed(fx('calibre-books.xml'), 'https://cal.example.com/opds/navcatalog/4f6e');
    const b = feed.entries[0] as BookEntry;
    expect(b.kind).toBe('book');
    expect(b.id).toBe('urn:uuid:11111111-2222-3333-4444-555555555555');
    expect(b.title).toBe('Pride and Prejudice');
    expect(b.authors).toEqual(['Jane Austen', 'Editor Two']);
    expect(b.categories).toEqual(['Romance', 'Classic']);
    expect(b.cover).toBe('https://cal.example.com/get/cover/1');
    expect(b.thumbnail).toBe('https://cal.example.com/get/thumb/1');
    expect(b.summary).toContain('A classic novel.');
    expect(b.summary).toContain('Second & last paragraph.');
    expect(b.summary).not.toMatch(/<|&amp;/);
    const h = feed.entries[1] as BookEntry;
    expect(h.summary).toBe('Escaped html summary');
    const e = parseFeed(fx('easyreader-books.xml'), 'https://lib.example.com/opds/recent');
    expect((e.entries[0] as BookEntry).summary).toBe('地球文明与三体文明的接触。\n第二行');
  });

  it('条目没有 <id>：用下载地址 / 封面 / 缩略图 / 书名兜底，彼此不同', () => {
    const ACQ = 'http://opds-spec.org/acquisition';
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>无 id</title>
      <entry><title>甲</title><link rel="${ACQ}" href="/a.epub" type="application/epub+zip"/></entry>
      <entry><title>乙</title><link rel="http://opds-spec.org/image" href="/b.jpg"/><link rel="${ACQ}" href="/b.mobi" type="application/x-mobipocket-ebook"/></entry>
      <entry><title>丙</title><link rel="http://opds-spec.org/image/thumbnail" href="/c-t.jpg"/><link rel="http://opds-spec.org/acquisition/buy" href="/c"/></entry>
      <entry><title>丁</title><link rel="http://opds-spec.org/acquisition/buy" href="/d"/></entry>
      <entry><id> urn:x </id><title>戊</title><link rel="${ACQ}" href="/e.epub" type="application/epub+zip"/></entry>
    </feed>`;
    const ids = (parseFeed(xml, 'https://lib.example.com/opds/').entries as BookEntry[]).map(b => b.id);
    expect(ids).toEqual([
      'https://lib.example.com/a.epub',
      'https://lib.example.com/b.jpg',
      'https://lib.example.com/c-t.jpg',
      '丁',
      'urn:x',
    ]);
  });

  it('多个下载链接选 EPUB', () => {
    const feed = parseFeed(fx('calibre-books.xml'), 'https://cal.example.com/opds/x');
    const b = feed.entries[0] as BookEntry;
    expect(b.download).toEqual({ href: 'https://cal.example.com/get/EPUB/1', format: 'epub' });
    expect(b.unsupported).toBeUndefined();
    const gb = parseFeed(fx('open-access.xml'), 'https://www.example.org/x').entries as BookEntry[];
    expect(gb[0].download).toEqual({ href: 'https://www.example.org/ebooks/98.epub.noimages', format: 'epub' });
  });

  it('格式优先级 EPUB > TXT > PDF > UMD，UMD 按扩展名识别', () => {
    const feed = parseFeed(fx('open-access.xml'), 'https://www.example.org/x');
    const umdPdf = feed.entries[1] as BookEntry;
    expect(umdPdf.download?.format).toBe('pdf');
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>t</title><entry><id>1</id><title>a</title>
      <link rel="http://opds-spec.org/acquisition" href="/a.umd" type="application/octet-stream"/></entry></feed>`;
    expect((parseFeed(xml, BASE).entries[0] as BookEntry).download).toEqual({ href: 'https://lib.example.com/a.umd', format: 'umd' });
    const b = parseFeed(fx('easyreader-books.xml'), BASE).entries as BookEntry[];
    expect(b[0].download?.format).toBe('epub');
    expect(b[1].download?.format).toBe('txt');
    expect(b[1].authors).toEqual([]);
    expect(b[1].categories).toEqual([]);
  });

  it('只有 MOBI → unsupported「只有 MOBI 格式」', () => {
    const feed = parseFeed(fx('calibre-books.xml'), BASE);
    const m = feed.entries[1] as BookEntry;
    expect(m.download).toBeUndefined();
    expect(m.unsupported).toBe('只有 MOBI 格式');
  });

  it('只有其他不支持格式时按格式名提示', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>t</title><entry><id>1</id><title>a</title>
      <link rel="http://opds-spec.org/acquisition" href="/a.fb2.zip" type="application/x-zip-compressed-fb2"/></entry></feed>`;
    expect((parseFeed(xml, BASE).entries[0] as BookEntry).unsupported).toBe('只有 FB2 格式');
  });

  it('buy / borrow / sample 链接不算下载，无其他链接时 unsupported「需要购买或借阅」', () => {
    const feed = parseFeed(fx('calibre-books.xml'), BASE);
    const paid = feed.entries[2] as BookEntry;
    expect(paid.kind).toBe('book');
    expect(paid.download).toBeUndefined();
    expect(paid.unsupported).toBe('需要购买或借阅');
    const mixed = feed.entries[3] as BookEntry;
    expect(mixed.download).toEqual({ href: 'https://lib.example.com/get/TXT/4', format: 'txt' });
  });

  it('next / previous 分页', () => {
    const feed = parseFeed(fx('easyreader-books.xml'), 'https://lib.example.com/opds/recent?page=2');
    expect(feed.next).toBe('https://lib.example.com/opds/recent?page=3');
    expect(feed.prev).toBe('https://lib.example.com/opds/recent?page=1');
    expect(parseFeed(fx('easyreader-root.xml'), BASE).next).toBeUndefined();
  });

  it('rel=search 给出 searchDescription，parseOpenSearch 取 atom 模板', () => {
    const feed = parseFeed(fx('calibre-books.xml'), 'https://cal.example.com/opds/navcatalog/4f6e');
    expect(feed.searchDescription).toBe('https://cal.example.com/opds/osd');
    expect(parseOpenSearch(fx('opensearch.xml'), 'https://cal.example.com/opds/osd'))
      .toBe('https://cal.example.com/opds/search?q={searchTerms}&page={startPage?}');
    expect(parseOpenSearch('<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"/>', BASE)).toBeUndefined();
  });

  it('HTML 页面 → OpdsParseError', () => {
    expect(() => parseFeed('<!DOCTYPE html><html><body>login</body></html>', BASE)).toThrow(OpdsParseError);
    expect(() => parseFeed('<html><body>login', BASE)).toThrow('不是 OPDS 目录');
    expect(() => parseFeed('', BASE)).toThrow(OpdsParseError);
  });
});
