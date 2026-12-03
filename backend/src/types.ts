/** One row of the dataset, as it appears in the CSV. `id` is the unique identifier. */
export interface CommentRecord {
  id: number;
  postId: number;
  name: string;
  email: string;
  body: string;
}

/** A record as stored in the database, with concurrency metadata. */
export interface StoredRecord extends CommentRecord {
  /** Incremented on every change. Used for optimistic concurrency control. */
  version: number;
  updatedAt: string;
  updatedBy: string | null;
  hasPendingConflict?: boolean;
}

/** Fields that are compared when deciding whether two versions of a record differ. */
export type ComparedField = 'postId' | 'name' | 'email' | 'body';
export const COMPARED_FIELDS: ComparedField[] = ['postId', 'name', 'email', 'body'];

export interface RowError {
  /** 1-based line number in the uploaded file (the header is line 1). */
  line: number;
  id?: string;
  messages: string[];
}

export type ConflictStatus = 'pending' | 'resolved';
export type Resolution = 'keep_existing' | 'use_incoming' | 'auto_identical';
export type ResolutionChoice = 'existing' | 'incoming';

export interface Conflict {
  id: number;
  uploadId: string;
  filename: string;
  recordId: number;
  /** Snapshot of the record in the database when the conflict was (last) evaluated. */
  existing: CommentRecord;
  /** The version of the record from the uploaded file. */
  incoming: CommentRecord;
  /** Record version the `existing` snapshot corresponds to. */
  baseVersion: number;
  changedFields: ComparedField[];
  status: ConflictStatus;
  resolution: Resolution | null;
  createdBy: string;
  createdAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
}

export interface UploadSummary {
  uploadId: string;
  filename: string;
  uploadedBy: string;
  totalRows: number;
  inserted: number;
  unchanged: number;
  conflicts: number;
  /** Rows that differ from the DB but match a conflict that is already pending. */
  alreadyPending: number;
  invalid: number;
  createdAt: string;
}
