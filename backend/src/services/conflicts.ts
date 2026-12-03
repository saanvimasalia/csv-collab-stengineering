import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../db/pool';
import { CONFLICT_COLUMNS, mapConflict, mapRecord } from '../db/mappers';
import { AppError } from '../errors';
import { changedFields, toPlainRecord } from '../lib/compare';
import type { Conflict, ConflictStatus, ResolutionChoice, StoredRecord } from '../types';
import { writeAudit } from './audit';

export async function listConflicts(
  pool: Pool,
  opts: { status?: ConflictStatus; limit?: number } = {},
): Promise<Conflict[]> {
  const status = opts.status ?? 'pending';
  const limit = Math.min(Math.max(opts.limit ?? 1000, 1), 5000);
  const { rows } = await pool.query(
    `SELECT ${CONFLICT_COLUMNS} FROM conflicts c JOIN uploads u ON u.id = c.upload_id
      WHERE c.status = $1 ORDER BY c.id ${status === 'pending' ? 'ASC' : 'DESC'} LIMIT $2`,
    [status, limit],
  );
  return rows.map(mapConflict);
}

async function fetchConflicts(client: PoolClient | Pool, ids: number[]): Promise<Conflict[]> {
  if (ids.length === 0) return [];
  const { rows } = await client.query(
    `SELECT ${CONFLICT_COLUMNS} FROM conflicts c JOIN uploads u ON u.id = c.upload_id
      WHERE c.id = ANY($1::int[]) ORDER BY c.id`,
    [ids],
  );
  return rows.map(mapConflict);
}

/**
 * After a record changes, any other pending conflicts on it were computed against an
 * out-of-date "existing" snapshot. Re-evaluate them against the new current version:
 *  - if the incoming version now equals the record, the conflict is moot -> auto-resolve it;
 *  - otherwise refresh its snapshot and base version so the diff shown is accurate.
 * Must run inside the transaction that changed the record (the record row is locked).
 * Returns the ids of conflicts that were touched.
 */
export async function rebasePendingConflicts(
  client: PoolClient,
  current: StoredRecord,
  excludeConflictId?: number,
): Promise<number[]> {
  const { rows } = await client.query(
    `SELECT id, incoming FROM conflicts
      WHERE record_id = $1 AND status = 'pending' AND id <> $2
      ORDER BY id FOR UPDATE`,
    [current.id, excludeConflictId ?? -1],
  );
  const touched: number[] = [];
  for (const row of rows) {
    const diff = changedFields(current, row.incoming);
    if (diff.length === 0) {
      await client.query(
        `UPDATE conflicts SET status = 'resolved', resolution = 'auto_identical',
                resolved_by = 'system', resolved_at = now()
          WHERE id = $1`,
        [row.id],
      );
      await writeAudit(client, {
        actor: 'system',
        action: 'auto_resolve_conflict',
        conflictId: row.id,
        recordId: current.id,
        details: { reason: 'incoming version now matches the record' },
      });
    } else {
      await client.query(
        `UPDATE conflicts SET existing = $2, base_version = $3, changed_fields = $4 WHERE id = $1`,
        [row.id, JSON.stringify(toPlainRecord(current)), current.version, JSON.stringify(diff)],
      );
    }
    touched.push(row.id);
  }
  return touched;
}

export interface ResolveResult {
  conflict: Conflict;
  record: StoredRecord;
  /** Other conflicts on the same record that were refreshed or auto-resolved as a result. */
  affected: Conflict[];
}

/**
 * Applies a person's decision to one conflict.
 *
 * Concurrency rules:
 *  - Locks are always taken record-first, then conflict(s), everywhere in the codebase,
 *    so two transactions can't deadlock waiting on each other.
 *  - The conflict row is locked and its status re-checked inside the transaction: if two
 *    people click at the same time, the second sees "resolved" and gets 409 ALREADY_RESOLVED.
 *  - "Use incoming" is only applied if the record is still at the version the conflict was
 *    computed against (optimistic concurrency); otherwise 409 STALE_CONFLICT.
 */
export async function resolveConflict(
  pool: Pool,
  conflictId: number,
  choice: ResolutionChoice,
  actor: string,
): Promise<ResolveResult> {
  if (choice !== 'existing' && choice !== 'incoming') {
    throw new AppError(400, 'INVALID_CHOICE', 'choice must be "existing" or "incoming"');
  }

  const lookup = await pool.query('SELECT record_id FROM conflicts WHERE id = $1', [conflictId]);
  if (lookup.rowCount === 0) throw new AppError(404, 'CONFLICT_NOT_FOUND', `Conflict ${conflictId} not found`);
  const recordId: number = lookup.rows[0].record_id;

  return withTransaction(pool, async (client) => {
    const recRes = await client.query('SELECT * FROM records WHERE id = $1 FOR UPDATE', [recordId]);
    let record = mapRecord(recRes.rows[0]);

    const cRes = await client.query('SELECT * FROM conflicts WHERE id = $1 FOR UPDATE', [conflictId]);
    const row = cRes.rows[0];
    if (row.status !== 'pending') {
      const [current] = await fetchConflicts(client, [conflictId]);
      throw new AppError(
        409,
        'ALREADY_RESOLVED',
        `This conflict was already resolved by ${row.resolved_by ?? 'someone else'}.`,
        { conflict: current },
      );
    }
    if (row.base_version !== record.version) {
      throw new AppError(409, 'STALE_CONFLICT', 'The record changed since this conflict was detected. Refresh and try again.', {
        record,
      });
    }

    let affectedIds: number[] = [];
    if (choice === 'incoming') {
      const inc = row.incoming;
      const upd = await client.query(
        `UPDATE records SET post_id = $2, name = $3, email = $4, body = $5,
                version = version + 1, updated_at = now(), updated_by = $6, source_upload_id = $7
          WHERE id = $1 RETURNING *`,
        [recordId, inc.postId, inc.name, inc.email, inc.body, actor, row.upload_id],
      );
      record = mapRecord(upd.rows[0]);
    }

    await client.query(
      `UPDATE conflicts SET status = 'resolved', resolution = $2, resolved_by = $3, resolved_at = now()
        WHERE id = $1`,
      [conflictId, choice === 'incoming' ? 'use_incoming' : 'keep_existing', actor],
    );
    await writeAudit(client, {
      actor,
      action: 'resolve_conflict',
      conflictId,
      recordId,
      uploadId: row.upload_id,
      details: { choice, changedFields: row.changed_fields },
    });

    if (choice === 'incoming') {
      affectedIds = await rebasePendingConflicts(client, record, conflictId);
    }

    const [conflict, ...affected] = await fetchConflicts(client, [conflictId, ...affectedIds]).then((list) => {
      const main = list.find((c) => c.id === conflictId)!;
      return [main, ...list.filter((c) => c.id !== conflictId)];
    });
    return { conflict, record, affected };
  });
}

export interface BulkResolveResult {
  resolved: ResolveResult[];
  failed: Array<{ id: number; code: string; message: string }>;
}

/**
 * Resolves several conflicts with the same choice. Each one is its own transaction, so a
 * conflict someone else already handled is reported as failed without undoing the rest.
 */
export async function resolveConflicts(
  pool: Pool,
  ids: number[],
  choice: ResolutionChoice,
  actor: string,
): Promise<BulkResolveResult> {
  const result: BulkResolveResult = { resolved: [], failed: [] };
  for (const id of [...new Set(ids)]) {
    try {
      result.resolved.push(await resolveConflict(pool, id, choice, actor));
    } catch (err) {
      if (err instanceof AppError) result.failed.push({ id, code: err.code, message: err.message });
      else throw err;
    }
  }
  return result;
}
