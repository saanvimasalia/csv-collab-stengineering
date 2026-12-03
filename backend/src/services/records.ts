import type { Pool } from 'pg';
import { withTransaction } from '../db/pool';
import { CONFLICT_COLUMNS, mapConflict, mapRecord } from '../db/mappers';
import { AppError } from '../errors';
import { changedFields } from '../lib/compare';
import { escapeLike, type ListQuery } from '../lib/query';
import { validateRecord } from '../lib/validation';
import type { Conflict, StoredRecord } from '../types';
import { writeAudit } from './audit';
import { rebasePendingConflicts } from './conflicts';

export interface Page<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/**
 * Server-side pagination and search. Only one page of rows ever leaves the database,
 * so the UI stays fast regardless of dataset size.
 * Search: case-insensitive substring over name/email/body (trigram-indexed);
 * a numeric query also matches id or postId exactly.
 */
export async function listRecords(pool: Pool, query: ListQuery): Promise<Page<StoredRecord>> {
  const params: unknown[] = [];
  let where = '';
  if (query.q) {
    params.push(`%${escapeLike(query.q)}%`);
    const conds = [
      `r.name ILIKE $1 ESCAPE '\\'`,
      `r.email ILIKE $1 ESCAPE '\\'`,
      `r.body ILIKE $1 ESCAPE '\\'`,
    ];
    if (/^\d{1,9}$/.test(query.q)) {
      params.push(Number(query.q));
      conds.push(`r.id = $2`, `r.post_id = $2`);
    }
    where = `WHERE (${conds.join(' OR ')})`;
  }

  const offset = (query.page - 1) * query.pageSize;
  const n = params.length;
  const [dataRes, countRes] = await Promise.all([
    pool.query(
      `SELECT r.*, EXISTS (
                SELECT 1 FROM conflicts c WHERE c.record_id = r.id AND c.status = 'pending'
              ) AS has_pending_conflict
         FROM records r ${where}
        ORDER BY r.id
        LIMIT $${n + 1} OFFSET $${n + 2}`,
      [...params, query.pageSize, offset],
    ),
    pool.query(`SELECT count(*)::int AS total FROM records r ${where}`, params),
  ]);

  const total: number = countRes.rows[0].total;
  return {
    data: dataRes.rows.map(mapRecord),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

export async function getRecord(pool: Pool, id: number): Promise<StoredRecord> {
  const { rows } = await pool.query('SELECT * FROM records WHERE id = $1', [id]);
  if (rows.length === 0) throw new AppError(404, 'RECORD_NOT_FOUND', `Record ${id} not found`);
  return mapRecord(rows[0]);
}

export interface UpdateResult {
  record: StoredRecord;
  changed: boolean;
  /** Pending conflicts on this record that were refreshed / auto-resolved. */
  affected: Conflict[];
}

/**
 * Edits one record with optimistic concurrency: the client sends the version it was looking
 * at. If someone else saved in the meantime, the versions differ and we return 409 with the
 * current record instead of overwriting their change.
 */
export async function updateRecord(
  pool: Pool,
  id: number,
  body: Record<string, unknown>,
  actor: string,
): Promise<UpdateResult> {
  const expectedVersion = body.version;
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new AppError(400, 'VERSION_REQUIRED', 'version (the record version you edited) is required');
  }
  const validation = validateRecord({ ...body, id });
  if (!validation.ok) {
    throw new AppError(400, 'VALIDATION_FAILED', 'The record is invalid.', { errors: validation.errors });
  }
  const next = validation.value;

  return withTransaction(pool, async (client) => {
    const res = await client.query('SELECT * FROM records WHERE id = $1 FOR UPDATE', [id]);
    if (res.rowCount === 0) throw new AppError(404, 'RECORD_NOT_FOUND', `Record ${id} not found`);
    const current = mapRecord(res.rows[0]);

    if (current.version !== expectedVersion) {
      throw new AppError(
        409,
        'VERSION_CONFLICT',
        `${current.updatedBy ?? 'Someone'} changed this record while you were editing it.`,
        { current },
      );
    }

    const diff = changedFields(current, next);
    if (diff.length === 0) return { record: current, changed: false, affected: [] };

    const upd = await client.query(
      `UPDATE records SET post_id = $2, name = $3, email = $4, body = $5,
              version = version + 1, updated_at = now(), updated_by = $6
        WHERE id = $1 RETURNING *`,
      [id, next.postId, next.name, next.email, next.body, actor],
    );
    const record = mapRecord(upd.rows[0]);
    await writeAudit(client, {
      actor,
      action: 'edit_record',
      recordId: id,
      details: { changedFields: diff, fromVersion: current.version, toVersion: record.version },
    });

    const touched = await rebasePendingConflicts(client, record);
    let affected: Conflict[] = [];
    if (touched.length > 0) {
      const { rows } = await client.query(
        `SELECT ${CONFLICT_COLUMNS} FROM conflicts c JOIN uploads u ON u.id = c.upload_id
          WHERE c.id = ANY($1::int[]) ORDER BY c.id`,
        [touched],
      );
      affected = rows.map(mapConflict);
    }
    return { record, changed: true, affected };
  });
}
