import { randomUUID } from 'crypto';
import type Database from 'better-sqlite3';
import { sameOrigin, resolveIsLan } from './fetch';

// 外部 OPDS 书源。密码只在服务内部（取数时）用，对外一律只给 has_password
export interface OpdsSource {
  id: string;
  name: string;
  url: string;
  username: string | null;
  password: string | null;
  /** 局域网书源（自己的主机允许内网地址）；null / 缺省 = 还没判断，按公网处理 */
  isLan?: boolean | null;
}

export interface OpdsSourceView {
  id: string;
  name: string;
  url: string;
  username: string | null;
  has_password: boolean;
  created_at: string;
  updated_at: string;
}

export interface OpdsSourceInput {
  name: string;
  url: string;
  username?: string | null;
  password?: string | null;
}

export interface OpdsSourcePatch {
  name?: string;
  url?: string;
  username?: string | null;
  // 空串或不传 = 不改，null = 清除
  password?: string | null;
}

// 换到别的主机时不能沿用旧密码（否则会把密码发给新地址，可能是填错或伪造的主机）
export class PasswordRequiredError extends Error {
  constructor() {
    super('换了书源地址，请重新输入密码（或勾选清除密码）');
    this.name = 'PasswordRequiredError';
  }
}

interface Row extends Omit<OpdsSource, 'isLan'> { is_lan: number | null; created_at: string; updated_at: string }

function toView(row: Row): OpdsSourceView {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    username: row.username,
    has_password: !!row.password,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function viewById(db: Database.Database, id: string): OpdsSourceView | undefined {
  const row = db.prepare('SELECT * FROM opds_sources WHERE id = ?').get(id) as Row | undefined;
  return row ? toView(row) : undefined;
}

export function listSources(db: Database.Database): OpdsSourceView[] {
  const rows = db.prepare('SELECT * FROM opds_sources ORDER BY created_at, name').all() as Row[];
  return rows.map(toView);
}

export function getSource(db: Database.Database, id: string): OpdsSource | undefined {
  const row = db.prepare('SELECT id, name, url, username, password, is_lan FROM opds_sources WHERE id = ?').get(id) as
    (Omit<OpdsSource, 'isLan'> & { is_lan: number | null }) | undefined;
  if (!row) return undefined;
  const { is_lan, ...rest } = row;
  return { ...rest, isLan: is_lan === null ? null : is_lan === 1 };
}

/**
 * 取书源并确保已判断是不是局域网书源（第一次使用时解析一次地址并保存）。
 * 判断结果固定下来：以后同一个域名改解析到内网，公网书源也不会被放行（防 DNS 重绑定）；改了地址会重新判断。
 */
export async function getSourceForFetch(db: Database.Database, id: string): Promise<OpdsSource | undefined> {
  const source = getSource(db, id);
  if (!source || source.isLan !== null) return source;
  const isLan = await resolveIsLan(source.url);
  db.prepare('UPDATE opds_sources SET is_lan = ? WHERE id = ? AND url = ?').run(isLan ? 1 : 0, id, source.url);
  return { ...source, isLan };
}

export function createSource(db: Database.Database, input: OpdsSourceInput): OpdsSourceView {
  const id = randomUUID();
  db.prepare('INSERT INTO opds_sources (id, name, url, username, password) VALUES (?, ?, ?, ?, ?)')
    .run(id, input.name, input.url, input.username || null, input.password || null);
  return viewById(db, id)!;
}

export function updateSource(db: Database.Database, id: string, input: OpdsSourcePatch): OpdsSourceView | undefined {
  const cur = getSource(db, id);
  if (!cur) return undefined;
  if (cur.password && input.url !== undefined && !sameOrigin(input.url, cur.url) && input.password !== null && !input.password) {
    throw new PasswordRequiredError();
  }
  const password = input.password === null ? null : input.password ? input.password : cur.password;
  const username = input.username === undefined ? cur.username : input.username || null;
  const url = input.url ?? cur.url;
  // 换了地址：局域网判断作废，下次使用时重新判断
  const isLan = url === cur.url ? (cur.isLan === null || cur.isLan === undefined ? null : cur.isLan ? 1 : 0) : null;
  db.prepare('UPDATE opds_sources SET name = ?, url = ?, username = ?, password = ?, is_lan = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(input.name ?? cur.name, url, username, password, isLan, id);
  return viewById(db, id);
}

export function deleteSource(db: Database.Database, id: string): boolean {
  return db.prepare('DELETE FROM opds_sources WHERE id = ?').run(id).changes > 0;
}
