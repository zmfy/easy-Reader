import fs from 'fs';
import DOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import { getDb } from '../db';
import { Book } from '../types';
import { getReaderPlugin } from '../plugins/plugin-manager';
import { rewriteEpubAssetUrls } from '../utils/epub-asset-url';

const window = new JSDOM('').window;
// @ts-ignore
const purify = DOMPurify(window);

// 单章内容：插件取内容 → EPUB 资源地址改写 → 净化（单章接口与整本离线接口共用）
export async function getSafeChapterContent(book: Book, index: number): Promise<string> {
  const plugin = await getReaderPlugin(book);
  const rawContent = await plugin.getChapterContent(index);
  let processedContent = rawContent;
  if (book.file_format.toLowerCase() === 'epub') {
    const chapters = await plugin.getChapters();
    const chapterHref = chapters[index]?.href || '';
    processedContent = rewriteEpubAssetUrls(rawContent, book.id, chapterHref);
  }
  return purify.sanitize(processedContent);
}

// 文件版本：文件改动（如重新整理、替换）后变化，供离线缓存判断是否过期
export function bookVersion(filePath: string): string {
  const st = fs.statSync(filePath);
  return `${Math.floor(st.mtimeMs)}:${st.size}`;
}

// 被 AI 整理版取代的书：返回取代者的书 id；取代者不存在则返回 null（照常可读）
export function replacedBy(book: Book): string | null {
  if (book.status !== 'duplicate' || !book.duplicate_of) return null;
  const row = getDb().prepare('SELECT id FROM books WHERE id = ?').get(book.duplicate_of) as { id: string } | undefined;
  return row ? row.id : null;
}
