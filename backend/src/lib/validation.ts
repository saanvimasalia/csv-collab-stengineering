import type { CommentRecord } from '../types';

export const LIMITS = {
  name: 500,
  email: 254, // RFC 5321 practical maximum
  body: 10_000,
} as const;

/** Postgres INTEGER upper bound; ids above this would overflow the column. */
export const MAX_INT = 2_147_483_647;

const UNSIGNED_INT_RE = /^\d+$/;
// Pragmatic email check: one @, no whitespace, a dot in the domain part.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ValidationResult =
  | { ok: true; value: CommentRecord }
  | { ok: false; errors: string[] };

function asTrimmedString(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number') return String(raw);
  if (typeof raw !== 'string') return undefined;
  return raw.trim();
}

function parsePositiveInt(raw: unknown, field: string, errors: string[]): number | undefined {
  const s = asTrimmedString(raw);
  if (s === undefined || s === '') {
    errors.push(`${field} is required`);
    return undefined;
  }
  if (!UNSIGNED_INT_RE.test(s)) {
    errors.push(`${field} must be a positive whole number (got "${truncate(s)}")`);
    return undefined;
  }
  const n = Number(s);
  if (n < 1 || n > MAX_INT) {
    errors.push(`${field} must be between 1 and ${MAX_INT}`);
    return undefined;
  }
  return n;
}

function parseText(
  raw: unknown,
  field: string,
  maxLength: number,
  errors: string[],
): string | undefined {
  const s = asTrimmedString(raw);
  if (s === undefined || s === '') {
    errors.push(`${field} is required`);
    return undefined;
  }
  if (s.length > maxLength) {
    errors.push(`${field} is too long (${s.length} > ${maxLength} characters)`);
    return undefined;
  }
  // Postgres TEXT cannot store NUL bytes; other control characters are a sign of a corrupt file.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(s)) {
    errors.push(`${field} contains invalid control characters`);
    return undefined;
  }
  return s;
}

function truncate(s: string, max = 30): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/**
 * Validates and normalises one record (from a CSV row or an edit request).
 * Values are trimmed; all fields are required.
 */
export function validateRecord(input: Record<string, unknown>): ValidationResult {
  const errors: string[] = [];
  const id = parsePositiveInt(input.id, 'id', errors);
  const postId = parsePositiveInt(input.postId, 'postId', errors);
  const name = parseText(input.name, 'name', LIMITS.name, errors);
  const email = parseText(input.email, 'email', LIMITS.email, errors);
  if (email !== undefined && !EMAIL_RE.test(email)) {
    errors.push(`email is not a valid address (got "${truncate(email)}")`);
  }
  const body = parseText(input.body, 'body', LIMITS.body, errors);

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { id: id!, postId: postId!, name: name!, email: email!, body: body! },
  };
}

/** Display names come from an untrusted header; keep them short and printable. */
export function sanitizeClientName(raw: unknown): string {
  if (typeof raw !== 'string') return 'anonymous';
  const cleaned = raw.replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 40);
  return cleaned || 'anonymous';
}
