import type { Pool, PoolClient } from 'pg';

export interface AuditEntry {
  actor: string;
  action: 'upload' | 'resolve_conflict' | 'auto_resolve_conflict' | 'edit_record';
  recordId?: number;
  conflictId?: number;
  uploadId?: string;
  details?: Record<string, unknown>;
}

/** Written inside the same transaction as the change it describes, so the trail can't drift. */
export async function writeAudit(client: PoolClient, e: AuditEntry): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (actor, action, record_id, conflict_id, upload_id, details)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [e.actor, e.action, e.recordId ?? null, e.conflictId ?? null, e.uploadId ?? null, JSON.stringify(e.details ?? {})],
  );
}

export interface AuditRow {
  id: number;
  at: string;
  actor: string;
  action: string;
  recordId: number | null;
  conflictId: number | null;
  uploadId: string | null;
  details: Record<string, unknown>;
}

export async function listAudit(pool: Pool, limit = 50): Promise<AuditRow[]> {
  const { rows } = await pool.query(
    `SELECT id, at, actor, action, record_id, conflict_id, upload_id, details
       FROM audit_log ORDER BY id DESC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 200)],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    at: r.at instanceof Date ? r.at.toISOString() : String(r.at),
    actor: r.actor,
    action: r.action,
    recordId: r.record_id,
    conflictId: r.conflict_id,
    uploadId: r.upload_id,
    details: r.details,
  }));
}
