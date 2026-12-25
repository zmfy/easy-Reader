export interface User {
  id: string;
  username: string;
  password_hash: string;
  role: 'admin' | 'user';
  token_version?: number;
  /** 1 = 仍在使用默认密码，必须先改密码 */
  must_change_password?: number;
  created_at: string;
}

export interface Book {
  id: string;
  title: string;
  author?: string;
  file_path: string;
  file_format: string;
  cover_url?: string;
  summary?: string;
  category?: string;
  tags?: string; // JSON array string
  publish_date?: string;
  finish_date?: string;
  is_finished: number;
  file_size?: number;
  imported_at: string;
  // 扫描增强字段（Plan 1）
  status?: 'normal' | 'duplicate' | 'garbled' | 'encoding_fixed' | 'damaged' | 'pending_review';
  organized_from?: string | null;
  organized_job_id?: string | null;
  damage_reason?: string | null;
  health_check_version?: number | null;
  ai_fill_status?: 'filled' | 'failed' | null;
  duplicate_of?: string | null;
  series_id?: string | null;
  chapter_count?: number;
  fingerprint?: string;
  first_chapter_hash?: string;
  encoding_detected?: string;
  manually_edited_fields?: string; // JSON array string
  rating?: number | null;
}

export interface ShelfItem {
  id: string;
  user_id: string;
  book_id: string;
  added_at: string;
  last_read_at?: string;
}

export interface ReadingProgress {
  id: string;
  user_id: string;
  book_id: string;
  chapter_index: number;
  chapter_title?: string;
  scroll_top: number;
  paragraph_index?: number | null;
  paragraph_offset?: number | null;
  updated_at: string;
}

export interface Bookmark {
  id: string;
  user_id: string;
  book_id: string;
  chapter_index: number;
  scroll_top: number;
  note?: string;
  created_at: string;
}

export interface InviteCode {
  code: string;
  created_by?: string;
  used_by?: string;
  used_at?: string;
  expires_at?: string;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  code: string;
  message: string;
  data?: T;
  meta?: {
    requestId: string;
    timestamp: string;
  };
}

export interface PaginatedResponse<T> {
  success: boolean;
  code: string;
  data: T[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface JwtPayload {
  userId: string;
  role: 'admin' | 'user';
  type?: 'access' | 'refresh';
  /** users.token_version at issue time; bumping it revokes all earlier tokens */
  tv?: number;
}

export interface AiPlugin {
  name: string;
  label: string;
  fields: string[];
  placeholders?: Record<string, string>;
  /** 取值固定的字段：设置页显示为下拉框（value 为空表示不设置、使用接口默认值） */
  options?: Record<string, Array<{ value: string; label: string }>>;
  /** 可以自己填、也提供现成选项的字段（如模型）：设置页显示为带下拉建议的输入框；填了某一项时在下方显示它的 notice */
  suggestions?: Record<string, Array<{ value: string; label: string; notice?: string }>>;
  fillBookInfo(rawText: string, config: Record<string, string>, hint?: { title?: string; author?: string }): Promise<Partial<Book>>;
  classifyBook(bookInfo: Partial<Book>, config: Record<string, string>): Promise<string>;
  /**
   * Low-level chat primitive. Used by AI dedup/series judgement.
   * Plugins must implement this so judgement logic can stay centralized.
   */
  chat(prompt: string, config: Record<string, string>): Promise<string>;
  /** 可选：允许模型联网搜索后作答（服务端搜索），返回最终文本。不支持联网的插件不实现 */
  searchChat?(prompt: string, config: Record<string, string>): Promise<string>;
  /** 当前配置已失效（如模型下线）时返回提醒文案，否则返回 null */
  configWarning?(config: Record<string, string>): string | null;
}

export interface ReaderPlugin {
  format: string;
  load(filePath: string): Promise<void>;
  /**
   * level: 目录层级（0 为顶层），没有多层目录时省略。
   * groupTitle: 从这一章开始的分组标题（如 TXT「第一部 小丑」），该分组本身不是章节
   */
  getChapters(): Promise<Array<{ index: number; title: string; href?: string; level?: number; groupTitle?: string }>>;
  getChapterContent(index: number): Promise<string>;
  getTotalProgress(): Promise<number>;
  getProgress(): Promise<number>;
  /** Optional: release held resources when evicted from the plugin cache. */
  dispose?(): void;
  /** Optional: 文件内置的书目信息（EPUB OPF / PDF 文档属性 / UMD 头部），供 AI 填充作依据 */
  getMetadata?(): Promise<BookFileMetadata>;
  /** Optional: 文件内置的封面图片（目前只有 EPUB），没有时返回 null */
  getCoverImage?(): Promise<{ buffer: Buffer; mimeType: string } | null>;
}

export interface BookFileMetadata {
  title?: string;
  author?: string;
  publisher?: string;
  date?: string;
  subjects?: string[];
  description?: string;
  isbn?: string;
}

export type ScanStage = 'walking' | 'fingerprinting' | 'dedup' | 'staging' | 'ai_fill';

export interface ScanTask {
  id: string;
  status: 'pending' | 'running' | 'completed' | 'cancelled' | 'failed' | 'paused';  // paused：AI 额度用完等，error 存原因
  stage: ScanStage | null;
  total_files: number;
  processed_files: number;
  options: string;            // JSON
  started_by: string;
  started_at: string;
  finished_at?: string | null;
  error?: string | null;
}

export interface ScanOptions {
  mode: 'auto' | 'review';
  ai_fill: boolean;
  full_rescan: boolean;
}

export interface Series {
  id: string;
  name: string;
  summary?: string;
  cover_url?: string;
  author?: string;
  created_at: string;
}

export type ScanBatchStatus = 'pending' | 'applied' | 'discarded';

export interface ScanBatch {
  id: string;
  task_id: string;
  status: ScanBatchStatus;
  summary_counts: string;   // JSON
  created_at: string;
  applied_at?: string | null;
  applied_by?: string | null;
  applied_by_name?: string | null; // 详情接口：应用人的用户名
  apply_summary?: string | null;  // JSON of ApplyResult (audit trail)
  part_index?: number | null;     // 同一次扫描拆成多批时：第几批 / 共几批
  part_count?: number | null;
  kind?: 'scan' | 'organize';
  organize_title?: string | null;  // 列表接口：整理审核批次的原书名
}

export type ScanBatchItemType =
  | 'new'
  | 'duplicate_group'
  | 'series'
  | 'garbled'
  | 'encoding_fixed'
  | 'damaged'
  | 'ai_fill_failed';

export interface ScanBatchItem {
  id: string;
  batch_id: string;
  type: ScanBatchItemType;
  payload: string;          // JSON
  admin_decision?: 'accept' | 'reject' | 'modified' | null;
  admin_payload?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
}

export interface NewBookPayload {
  file_path: string;
  title: string;
  author?: string;
  file_format: string;
  file_size: number;
  chapter_count?: number;
  fingerprint?: string;
  first_chapter_hash?: string;
  encoding_detected?: string;
  status?: 'normal' | 'encoding_fixed';
  file_mtime?: number;
  fingerprint_version?: number;
  repaired?: boolean;            // EPUB 打开时被自动修正过
  health_check_version?: number;
}

export interface DuplicateGroupPayload {
  canonical_file_path: string;        // 正本文件路径
  members: Array<{
    file_path: string;
    fingerprint: string;
    decision_type: 'hard' | 'ai' | 'soft';     // hard=指纹相同；soft=书名相同（作者一致或为空）；ai=AI判定
    ai_confidence?: number;           // 0..1
  }>;
}

export interface SeriesGroupPayload {
  series_name: string;
  author?: string;
  members: Array<{
    file_path: string;
    sequence: number;
  }>;
  source: 'regex' | 'ai';
  confidence?: 'high' | 'medium' | 'low';
}

export interface GarbledPayload {
  file_path: string;
  reason: string;
}

export interface EncodingFixedPayload {
  file_path: string;
  from_encoding: string;
  to_encoding: 'utf-8';
}

export interface DamagedPayload {
  file_path: string;
  file_size: number;
  file_mtime: number | null;
  reason: string;
}

export type ManualOverrideType =
  | 'not_duplicate'
  | 'not_in_series'
  | 'forced_duplicate'
  | 'forced_series_member';

export interface ManualOverride {
  id: string;
  type: ManualOverrideType;
  book_id_a: string | null;
  book_id_b: string | null;
  series_id: string | null;
  created_by: string;
  created_at: string;
}

export interface ManualOverrideWithNames extends ManualOverride {
  title_a: string | null;
  title_b: string | null;
  series_name: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

export type AuditAction =
  | 'delete_book_file'
  | 'delete_book_record'
  | 'apply_batch'
  | 'discard_batch'
  | 'create_manual_override'
  | 'delete_manual_override'
  | 'ai_fill_book'
  | 'ai_fetch_cover'
  | 'ai_suggestion_apply'
  | 'opds_enable'
  | 'opds_reset'
  | 'opds_disable'
  | 'opds_import'
  | 'organize_apply'
  | 'organize_restore';

export interface AuditLog {
  id: string;
  user_id: string;
  action: AuditAction;
  resource_id?: string | null;
  file_path?: string | null;
  details?: string | null;
  created_at: string;
}

export interface BookAiMetadata {
  book_id: string;
  recommended_tags: string[];
  similar_works: Array<{ title: string; author?: string; reason?: string }>;
  /** 改编作品（见 services/adaptations.ts） */
  adaptations: Array<{ type: string; title: string; year?: string; source: string; url: string }>;
  generated_by?: string | null;
  generated_at: string;
}

export interface Highlight {
  id: string;
  user_id: string;
  book_id: string;
  chapter_index: number;
  start_offset: number;
  end_offset: number;
  text: string;
  note: string | null;
  created_at: string;
  updated_at: string;
}
