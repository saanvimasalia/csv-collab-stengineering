import { COMPARED_FIELDS, type CommentRecord, type ComparedField } from '../types';

/** Which fields differ between two versions of the same record. */
export function changedFields(a: CommentRecord, b: CommentRecord): ComparedField[] {
  return COMPARED_FIELDS.filter((f) => a[f] !== b[f]);
}

export interface Classification<E extends CommentRecord> {
  /** Ids not yet in the database. */
  toInsert: CommentRecord[];
  /** Same id, identical content. Nothing to do. */
  unchanged: CommentRecord[];
  /** Same id, different content. Must be decided by a person. */
  conflicts: Array<{ incoming: CommentRecord; existing: E; changedFields: ComparedField[] }>;
}

/**
 * Sorts incoming rows into new / unchanged / conflicting by comparing against the
 * current database state. Pure function: no I/O, so it is trivially unit-testable.
 */
export function classifyRows<E extends CommentRecord>(
  incoming: CommentRecord[],
  existingById: Map<number, E>,
): Classification<E> {
  const result: Classification<E> = { toInsert: [], unchanged: [], conflicts: [] };
  for (const row of incoming) {
    const existing = existingById.get(row.id);
    if (!existing) {
      result.toInsert.push(row);
      continue;
    }
    const diff = changedFields(existing, row);
    if (diff.length === 0) result.unchanged.push(row);
    else result.conflicts.push({ incoming: row, existing, changedFields: diff });
  }
  return result;
}

/** Strips DB metadata so a record can be stored as a snapshot / compared as plain data. */
export function toPlainRecord(r: CommentRecord): CommentRecord {
  return { id: r.id, postId: r.postId, name: r.name, email: r.email, body: r.body };
}
