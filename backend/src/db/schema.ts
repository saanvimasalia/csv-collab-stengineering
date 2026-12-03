import type { Pool } from 'pg';

/**
 * Idempotent schema, applied on startup. Kept as plain SQL so it is easy to read in review.
 */
export const SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS uploads (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename     TEXT NOT NULL,
  uploaded_by  TEXT NOT NULL,
  total_rows   INTEGER NOT NULL DEFAULT 0,
  inserted     INTEGER NOT NULL DEFAULT 0,
  unchanged    INTEGER NOT NULL DEFAULT 0,
  conflicts    INTEGER NOT NULL DEFAULT 0,
  already_pending INTEGER NOT NULL DEFAULT 0,
  invalid      INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The dataset. The CSV "id" column is the natural primary key.
CREATE TABLE IF NOT EXISTS records (
  id               INTEGER PRIMARY KEY,
  post_id          INTEGER NOT NULL,
  name             TEXT NOT NULL,
  email            TEXT NOT NULL,
  body             TEXT NOT NULL,
  version          INTEGER NOT NULL DEFAULT 1,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by       TEXT,
  source_upload_id UUID REFERENCES uploads(id)
);

-- Trigram indexes make substring search (ILIKE '%term%') fast on large tables.
CREATE INDEX IF NOT EXISTS records_name_trgm  ON records USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS records_email_trgm ON records USING gin (email gin_trgm_ops);
CREATE INDEX IF NOT EXISTS records_body_trgm  ON records USING gin (body gin_trgm_ops);
CREATE INDEX IF NOT EXISTS records_post_id    ON records (post_id);

-- A difference between an uploaded row and the stored row, waiting for a human decision.
CREATE TABLE IF NOT EXISTS conflicts (
  id              SERIAL PRIMARY KEY,
  upload_id       UUID NOT NULL REFERENCES uploads(id),
  record_id       INTEGER NOT NULL REFERENCES records(id),
  incoming        JSONB NOT NULL,
  existing        JSONB NOT NULL,
  base_version    INTEGER NOT NULL,
  changed_fields  JSONB NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved')),
  resolution      TEXT CHECK (resolution IN ('keep_existing', 'use_incoming', 'auto_identical')),
  created_by      TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_by     TEXT,
  resolved_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS conflicts_pending_record ON conflicts (record_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS conflicts_status ON conflicts (status, id);

-- Append-only trail of who did what.
CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGSERIAL PRIMARY KEY,
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  record_id   INTEGER,
  conflict_id INTEGER,
  upload_id   UUID,
  details     JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (at DESC);
`;

export async function migrate(pool: Pool): Promise<void> {
  // Serialise concurrent startups (e.g. several replicas) with an advisory lock.
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(SCHEMA_SQL);
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => undefined);
    client.release();
  }
}

/** Test helper: wipe all data. */
export async function truncateAll(pool: Pool): Promise<void> {
  await pool.query('TRUNCATE audit_log, conflicts, records, uploads RESTART IDENTITY CASCADE');
}
