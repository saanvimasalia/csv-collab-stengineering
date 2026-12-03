import fs from 'node:fs';
import path from 'node:path';
import type { CommentRecord } from '../src/types';

export const SAMPLE_CSV_PATH = path.resolve(__dirname, '../../sample-data/data.csv');

export function sampleCsv(): Buffer {
  return fs.readFileSync(SAMPLE_CSV_PATH);
}

const quote = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;

/** Builds a CSV buffer from records (all fields quoted, like the sample file). */
export function toCsv(rows: Array<Partial<CommentRecord> | Record<string, unknown>>, header = ['postId', 'id', 'name', 'email', 'body']): Buffer {
  const lines = [header.map(quote).join(',')];
  for (const r of rows) lines.push(header.map((h) => quote((r as Record<string, unknown>)[h] ?? '')).join(','));
  return Buffer.from(lines.join('\n') + '\n');
}

export function rec(id: number, overrides: Partial<CommentRecord> = {}): CommentRecord {
  return {
    id,
    postId: Math.ceil(id / 5),
    name: `name ${id}`,
    email: `user${id}@example.com`,
    body: `body ${id}`,
    ...overrides,
  };
}

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
export const hasDb = Boolean(TEST_DATABASE_URL);
if (!hasDb) {
  console.warn('TEST_DATABASE_URL not set: integration tests will be skipped (unit tests still run).');
}
