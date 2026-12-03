import type { CommentRecord, Conflict, StoredRecord, UploadSummary } from '../types';

/* Convert snake_case database rows into the camelCase API shapes. */

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

export function mapRecord(row: Record<string, unknown>): StoredRecord {
  const rec: StoredRecord = {
    id: row.id as number,
    postId: row.post_id as number,
    name: row.name as string,
    email: row.email as string,
    body: row.body as string,
    version: row.version as number,
    updatedAt: iso(row.updated_at),
    updatedBy: (row.updated_by as string | null) ?? null,
  };
  if (row.has_pending_conflict !== undefined) rec.hasPendingConflict = Boolean(row.has_pending_conflict);
  return rec;
}

export function mapConflict(row: Record<string, unknown>): Conflict {
  return {
    id: row.id as number,
    uploadId: row.upload_id as string,
    filename: (row.filename as string) ?? '',
    recordId: row.record_id as number,
    existing: row.existing as CommentRecord,
    incoming: row.incoming as CommentRecord,
    baseVersion: row.base_version as number,
    changedFields: row.changed_fields as Conflict['changedFields'],
    status: row.status as Conflict['status'],
    resolution: (row.resolution as Conflict['resolution']) ?? null,
    createdBy: row.created_by as string,
    createdAt: iso(row.created_at),
    resolvedBy: (row.resolved_by as string | null) ?? null,
    resolvedAt: row.resolved_at ? iso(row.resolved_at) : null,
  };
}

export function mapUpload(row: Record<string, unknown>): UploadSummary {
  return {
    uploadId: row.id as string,
    filename: row.filename as string,
    uploadedBy: row.uploaded_by as string,
    totalRows: row.total_rows as number,
    inserted: row.inserted as number,
    unchanged: row.unchanged as number,
    conflicts: row.conflicts as number,
    alreadyPending: row.already_pending as number,
    invalid: row.invalid as number,
    createdAt: iso(row.created_at),
  };
}

/** SELECT list for conflicts joined with their upload's filename. */
export const CONFLICT_COLUMNS = `
  c.id, c.upload_id, u.filename, c.record_id, c.incoming, c.existing, c.base_version,
  c.changed_fields, c.status, c.resolution, c.created_by, c.created_at, c.resolved_by, c.resolved_at
`;
