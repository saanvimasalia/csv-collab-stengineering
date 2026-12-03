/**
 * Instant client-side checks so obviously wrong files fail before any upload.
 * The server repeats every check; these exist only for faster feedback.
 */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const REQUIRED_COLUMNS = ['postId', 'id', 'name', 'email', 'body'];

export function precheckFile(file: { name: string; size: number }): string | null {
  if (!/\.csv$/i.test(file.name)) return 'Only .csv files are accepted.';
  if (file.size === 0) return 'The file is empty.';
  if (file.size > MAX_UPLOAD_BYTES) {
    return `The file is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`;
  }
  return null;
}

/** Parses the header line from the start of a file (handles a BOM and quoted names). */
export function parseHeaderLine(text: string): string[] {
  const firstLine = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? '';
  return firstLine.split(',').map((c) => c.trim().replace(/^"(.*)"$/, '$1').trim());
}

export function missingColumns(header: string[]): string[] {
  const lower = header.map((h) => h.toLowerCase());
  return REQUIRED_COLUMNS.filter((c) => !lower.includes(c.toLowerCase()));
}

/** Reads only the first few KB of the file to validate its header. */
export async function checkHeader(file: Blob): Promise<string | null> {
  const head = await file.slice(0, 4096).text();
  const missing = missingColumns(parseHeaderLine(head));
  if (missing.length === 0) return null;
  return `Missing required column(s): ${missing.join(', ')}. Expected: ${REQUIRED_COLUMNS.join(', ')}.`;
}
