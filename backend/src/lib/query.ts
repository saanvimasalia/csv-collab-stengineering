import { AppError } from '../errors';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
export const MAX_QUERY_LENGTH = 200;

export interface ListQuery {
  page: number;
  pageSize: number;
  q: string;
}

function parseIntParam(raw: unknown, name: string, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw === '') return fallback;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new AppError(400, 'INVALID_QUERY', `${name} must be a whole number`);
  }
  const n = Number(raw);
  if (n < min || n > max) {
    throw new AppError(400, 'INVALID_QUERY', `${name} must be between ${min} and ${max}`);
  }
  return n;
}

/** Validates ?page=&pageSize=&q= for the records listing. */
export function parseListQuery(query: Record<string, unknown>): ListQuery {
  const page = parseIntParam(query.page, 'page', 1, 1, 1_000_000);
  const pageSize = parseIntParam(query.pageSize, 'pageSize', DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);
  const rawQ = query.q;
  if (rawQ !== undefined && typeof rawQ !== 'string') {
    throw new AppError(400, 'INVALID_QUERY', 'q must be a single string');
  }
  const q = (rawQ ?? '').trim();
  if (q.length > MAX_QUERY_LENGTH) {
    throw new AppError(400, 'INVALID_QUERY', `q must be at most ${MAX_QUERY_LENGTH} characters`);
  }
  return { page, pageSize, q };
}

/**
 * Escapes LIKE/ILIKE wildcards so user input is matched literally
 * (typing "%" should search for a percent sign, not match everything).
 * Used with `ESCAPE '\'`.
 */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
