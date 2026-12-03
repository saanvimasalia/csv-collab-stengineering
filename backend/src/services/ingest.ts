import type { Pool } from 'pg';
import { withTransaction } from '../db/pool';
import { CONFLICT_COLUMNS, mapConflict, mapRecord, mapUpload } from '../db/mappers';
import { classifyRows, toPlainRecord } from '../lib/compare';
import type { CommentRecord, Conflict, StoredRecord, UploadSummary } from '../types';
import { writeAudit } from './audit';

/** Advisory lock key that serialises the write phase of uploads. */
export const INGEST_LOCK_KEY = 727002;

export interface IngestInput {
  filename: string;
  uploadedBy: string;
  rows: CommentRecord[];
  /** Rows rejected during parsing; recorded on the upload for the summary. */
  invalidCount: number;
  chunkSize?: number;
  onProgress?: (processed: number, total: number) => void;
}

export interface IngestResult {
  summary: UploadSummary;
  /** Conflicts created by this upload (status "pending"). */
  conflicts: Conflict[];
  insertedIds: number[];
}

/** Identity of an incoming version, used to avoid queueing the same change twice. */
function versionKey(r: CommentRecord): string {
  return JSON.stringify([r.id, r.postId, r.name, r.email, r.body]);
}

/**
 * Writes validated rows to the database in one transaction.
 *
 * Design decisions:
 *  - The whole write phase holds a transaction-scoped advisory lock, so two uploads never
 *    interleave. Whichever commits first becomes the baseline the second is compared against.
 *    Parsing/validation happen before this and still run in parallel.
 *  - New ids are inserted. Identical rows are skipped. Rows that differ are NOT applied:
 *    they become pending conflicts holding both versions, for a person to decide.
 *  - Existing rows are read with FOR UPDATE so a concurrent edit or resolution can't change
 *    them between "compare" and "record the conflict".
 */
export async function ingestRows(pool: Pool, input: IngestInput): Promise<IngestResult> {
  const chunkSize = Math.max(1, input.chunkSize ?? 100);
  const total = input.rows.length;

  return withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [INGEST_LOCK_KEY]);

    const {
      rows: [upload],
    } = await client.query(
      `INSERT INTO uploads (filename, uploaded_by, total_rows, invalid)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [input.filename, input.uploadedBy, total + input.invalidCount, input.invalidCount],
    );
    const uploadId: string = upload.id;

    let unchanged = 0;
    let conflictCount = 0;
    let alreadyPending = 0;
    const insertedIds: number[] = [];

    for (let start = 0; start < total; start += chunkSize) {
      const chunk = input.rows.slice(start, start + chunkSize);
      const ids = chunk.map((r) => r.id);

      const existingRes = await client.query(
        'SELECT * FROM records WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE',
        [ids],
      );
      const existing = new Map<number, StoredRecord>(
        existingRes.rows.map((row) => {
          const rec = mapRecord(row);
          return [rec.id, rec];
        }),
      );

      const { toInsert, unchanged: same, conflicts } = classifyRows(chunk, existing);
      unchanged += same.length;

      if (toInsert.length > 0) {
        await client.query(
          `INSERT INTO records (id, post_id, name, email, body, updated_by, source_upload_id)
           SELECT x.id, x."postId", x.name, x.email, x.body, $2, $3
             FROM jsonb_to_recordset($1::jsonb)
               AS x(id int, "postId" int, name text, email text, body text)`,
          [JSON.stringify(toInsert), input.uploadedBy, uploadId],
        );
        insertedIds.push(...toInsert.map((r) => r.id));
      }

      if (conflicts.length > 0) {
        // If exactly this incoming version is already waiting for a decision (e.g. the same
        // file uploaded twice), don't queue it again.
        const pending = await client.query(
          `SELECT incoming FROM conflicts WHERE status = 'pending' AND record_id = ANY($1::int[])`,
          [conflicts.map((c) => c.incoming.id)],
        );
        const pendingKeys = new Set(pending.rows.map((r) => versionKey(r.incoming)));
        const fresh = conflicts.filter((c) => !pendingKeys.has(versionKey(c.incoming)));
        alreadyPending += conflicts.length - fresh.length;

        if (fresh.length > 0) {
          await client.query(
            `INSERT INTO conflicts (upload_id, record_id, incoming, existing, base_version, changed_fields, created_by)
             SELECT $2, x.record_id, x.incoming, x.existing, x.base_version, x.changed_fields, $3
               FROM jsonb_to_recordset($1::jsonb)
                 AS x(record_id int, incoming jsonb, existing jsonb, base_version int, changed_fields jsonb)`,
            [
              JSON.stringify(
                fresh.map((c) => ({
                  record_id: c.incoming.id,
                  incoming: c.incoming,
                  existing: toPlainRecord(c.existing),
                  base_version: c.existing.version,
                  changed_fields: c.changedFields,
                })),
              ),
              uploadId,
              input.uploadedBy,
            ],
          );
          conflictCount += fresh.length;
        }
      }

      input.onProgress?.(Math.min(start + chunk.length, total), total);
    }

    const { rows: uploadRows } = await client.query(
      `UPDATE uploads SET inserted = $2, unchanged = $3, conflicts = $4, already_pending = $5
        WHERE id = $1 RETURNING *`,
      [uploadId, insertedIds.length, unchanged, conflictCount, alreadyPending],
    );
    const summary = mapUpload(uploadRows[0]);

    const conflictRes = await client.query(
      `SELECT ${CONFLICT_COLUMNS} FROM conflicts c JOIN uploads u ON u.id = c.upload_id
        WHERE c.upload_id = $1 ORDER BY c.record_id`,
      [uploadId],
    );

    await writeAudit(client, {
      actor: input.uploadedBy,
      action: 'upload',
      uploadId,
      details: {
        filename: summary.filename,
        inserted: summary.inserted,
        unchanged: summary.unchanged,
        conflicts: summary.conflicts,
        alreadyPending: summary.alreadyPending,
        invalid: summary.invalid,
      },
    });

    return { summary, conflicts: conflictRes.rows.map(mapConflict), insertedIds };
  });
}
