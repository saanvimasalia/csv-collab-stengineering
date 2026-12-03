import { parse } from 'csv-parse/sync';
import { AppError } from '../errors';
import type { CommentRecord, RowError } from '../types';
import { validateRecord } from './validation';

/** Required columns, matched case-insensitively and in any order. */
export const REQUIRED_COLUMNS = ['postId', 'id', 'name', 'email', 'body'] as const;

export interface ParsedRow {
  line: number;
  record: CommentRecord;
}

export interface ParseResult {
  /** Valid rows, in file order, with duplicate ids removed (first occurrence kept). */
  rows: ParsedRow[];
  /** Rows that failed validation, with reasons. */
  errors: RowError[];
  /** Number of data rows in the file (excluding header and blank lines). */
  totalRows: number;
  warnings: string[];
}

/**
 * Parses and validates an uploaded CSV.
 *
 * File-level problems (not text, malformed quoting, bad header, no rows) throw an AppError
 * and the whole upload is rejected. Row-level problems are collected so that the valid
 * rows can still be imported and the user sees exactly which lines were skipped and why.
 */
export function parseCommentsCsv(input: Buffer): ParseResult {
  if (input.length === 0) {
    throw new AppError(422, 'EMPTY_FILE', 'The file is empty.');
  }
  // A NUL byte in the first few KB almost always means a binary file renamed to .csv.
  if (input.subarray(0, 8192).includes(0)) {
    throw new AppError(422, 'NOT_TEXT', 'The file does not look like a text CSV file.');
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(input);
  } catch {
    throw new AppError(422, 'INVALID_ENCODING', 'The file must be UTF-8 encoded.');
  }
  if (text.trim() === '') {
    throw new AppError(422, 'EMPTY_FILE', 'The file is empty.');
  }

  let parsed: Array<{ record: string[]; info: { lines: number } }>;
  try {
    parsed = parse(text, {
      bom: true,
      info: true,
      relax_column_count: true, // we report wrong column counts per row ourselves
      skip_empty_lines: true,
    }) as unknown as Array<{ record: string[]; info: { lines: number } }>;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new AppError(422, 'MALFORMED_CSV', `The file is not valid CSV: ${message}`);
  }

  const [headerEntry, ...dataEntries] = parsed;
  const header = headerEntry.record.map((h) => h.trim());
  const columnIndex = resolveHeader(header);
  const warnings: string[] = [];
  const extra = header.filter(
    (h) => !REQUIRED_COLUMNS.some((c) => c.toLowerCase() === h.toLowerCase()),
  );
  if (extra.length > 0) {
    warnings.push(`Ignored unknown column(s): ${extra.join(', ')}`);
  }

  const rows: ParsedRow[] = [];
  const errors: RowError[] = [];
  const firstSeenLine = new Map<number, number>();
  let totalRows = 0;
  let blankRows = 0;

  for (const { record: cells, info } of dataEntries) {
    const line = info.lines;
    if (cells.every((c) => c.trim() === '')) {
      blankRows++;
      continue;
    }
    totalRows++;

    if (cells.length !== header.length) {
      errors.push({
        line,
        messages: [`Expected ${header.length} columns but found ${cells.length}`],
      });
      continue;
    }

    const raw: Record<string, string> = {};
    for (const col of REQUIRED_COLUMNS) raw[col] = cells[columnIndex[col]];

    const result = validateRecord(raw);
    if (!result.ok) {
      errors.push({ line, id: raw.id?.trim() || undefined, messages: result.errors });
      continue;
    }

    const seen = firstSeenLine.get(result.value.id);
    if (seen !== undefined) {
      errors.push({
        line,
        id: String(result.value.id),
        messages: [`Duplicate id ${result.value.id} in this file (first seen on line ${seen}); row skipped`],
      });
      continue;
    }
    firstSeenLine.set(result.value.id, line);
    rows.push({ line, record: result.value });
  }

  if (blankRows > 0) warnings.push(`Skipped ${blankRows} blank row(s)`);

  if (totalRows === 0) {
    throw new AppError(422, 'NO_DATA_ROWS', 'The file has a header but no data rows.');
  }

  return { rows, errors, totalRows, warnings };
}

function resolveHeader(header: string[]): Record<(typeof REQUIRED_COLUMNS)[number], number> {
  const lower = header.map((h) => h.toLowerCase());
  const duplicates = lower.filter((h, i) => h !== '' && lower.indexOf(h) !== i);
  if (duplicates.length > 0) {
    throw new AppError(422, 'INVALID_HEADER', `Duplicate column name(s): ${[...new Set(duplicates)].join(', ')}`, {
      found: header,
    });
  }
  const missing = REQUIRED_COLUMNS.filter((c) => !lower.includes(c.toLowerCase()));
  if (missing.length > 0) {
    throw new AppError(
      422,
      'INVALID_HEADER',
      `Missing required column(s): ${missing.join(', ')}. Expected: ${REQUIRED_COLUMNS.join(', ')}.`,
      { missing, found: header },
    );
  }
  const index = {} as Record<(typeof REQUIRED_COLUMNS)[number], number>;
  for (const col of REQUIRED_COLUMNS) index[col] = lower.indexOf(col.toLowerCase());
  return index;
}
