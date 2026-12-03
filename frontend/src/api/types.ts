/* Shapes returned by the backend API (mirrors backend/src/types.ts). */

export interface CommentRecord {
  id: number;
  postId: number;
  name: string;
  email: string;
  body: string;
}

export interface StoredRecord extends CommentRecord {
  version: number;
  updatedAt: string;
  updatedBy: string | null;
  hasPendingConflict?: boolean;
}

export type ComparedField = 'postId' | 'name' | 'email' | 'body';
export const COMPARED_FIELDS: ComparedField[] = ['postId', 'name', 'email', 'body'];

export type ResolutionChoice = 'existing' | 'incoming';

export interface Conflict {
  id: number;
  uploadId: string;
  filename: string;
  recordId: number;
  existing: CommentRecord;
  incoming: CommentRecord;
  baseVersion: number;
  changedFields: ComparedField[];
  status: 'pending' | 'resolved';
  resolution: 'keep_existing' | 'use_incoming' | 'auto_identical' | null;
  createdBy: string;
  createdAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
}

export interface Page<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface RowError {
  line: number;
  id?: string;
  messages: string[];
}

export interface UploadResult {
  uploadId: string;
  filename: string;
  uploadedBy: string;
  totalRows: number;
  inserted: number;
  unchanged: number;
  conflicts: number;
  alreadyPending: number;
  invalid: number;
  createdAt: string;
  errors: RowError[];
  errorsTruncated: boolean;
  warnings: string[];
}

export interface AuditEntry {
  id: number;
  at: string;
  actor: string;
  action: 'upload' | 'resolve_conflict' | 'auto_resolve_conflict' | 'edit_record';
  recordId: number | null;
  conflictId: number | null;
  uploadId: string | null;
  details: Record<string, unknown>;
}

export interface PresenceUser {
  socketId: string;
  name: string;
}

export interface UploadProgressEvent {
  uploadToken: string;
  phase: 'validating' | 'saving' | 'done';
  processed: number;
  total: number;
}
