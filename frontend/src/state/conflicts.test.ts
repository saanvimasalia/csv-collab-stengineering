import type { Conflict } from '../api/types';
import {
  RESOLVED_TTL_MS,
  conflictsReducer,
  groupByUpload,
  initialConflictsState,
  selectConflicts,
  selectPendingCount,
  type ConflictsState,
} from './conflicts';

function conflict(id: number, overrides: Partial<Conflict> = {}): Conflict {
  const rec = { id: id * 10, postId: 1, name: 'n', email: 'a@b.co', body: 'b' };
  return {
    id,
    uploadId: 'u1',
    filename: 'f.csv',
    recordId: rec.id,
    existing: rec,
    incoming: { ...rec, name: 'changed' },
    baseVersion: 1,
    changedFields: ['name'],
    status: 'pending',
    resolution: null,
    createdBy: 'Alice',
    createdAt: '2026-01-01T00:00:00Z',
    resolvedBy: null,
    resolvedAt: null,
    ...overrides,
  };
}
const resolved = (id: number, by = 'Bob') =>
  conflict(id, { status: 'resolved', resolution: 'use_incoming', resolvedBy: by, resolvedAt: '2026-01-01T00:01:00Z' });

const load = (list: Conflict[], state: ConflictsState = initialConflictsState) =>
  conflictsReducer(state, { type: 'loaded', conflicts: list, now: 0 });

describe('conflictsReducer', () => {
  it('loads the pending list', () => {
    const s = load([conflict(2), conflict(1)]);
    expect(selectConflicts(s).map((c) => c.id)).toEqual([1, 2]);
    expect(selectPendingCount(s)).toBe(2);
  });

  it('adds newly created conflicts pushed by the server', () => {
    const s = conflictsReducer(load([conflict(1)]), { type: 'upserted', conflicts: [conflict(2)], now: 0 });
    expect(selectConflicts(s).map((c) => c.id)).toEqual([1, 2]);
  });

  it('marks a conflict resolved (kept visible) when someone resolves it', () => {
    const s = conflictsReducer(load([conflict(1)]), { type: 'upserted', conflicts: [resolved(1)], now: 1000 });
    const [c] = selectConflicts(s);
    expect(c).toMatchObject({ status: 'resolved', resolvedBy: 'Bob', resolvedSeenAt: 1000 });
    expect(selectPendingCount(s)).toBe(0);
  });

  it('removes resolved conflicts after the display period', () => {
    let s = conflictsReducer(load([conflict(1), conflict(2)]), { type: 'upserted', conflicts: [resolved(1)], now: 1000 });
    s = conflictsReducer(s, { type: 'expire', now: 1000 + RESOLVED_TTL_MS - 1 });
    expect(selectConflicts(s)).toHaveLength(2);
    s = conflictsReducer(s, { type: 'expire', now: 1000 + RESOLVED_TTL_MS });
    expect(selectConflicts(s).map((c) => c.id)).toEqual([2]);
  });

  it('is idempotent: the same event twice (socket + HTTP response) changes nothing more', () => {
    const once = conflictsReducer(load([conflict(1)]), { type: 'upserted', conflicts: [resolved(1)], now: 5 });
    const twice = conflictsReducer(once, { type: 'upserted', conflicts: [resolved(1)], now: 9 });
    expect(twice).toBe(once); // same object: no re-render
  });

  it('never moves a resolved conflict back to pending (out-of-order events)', () => {
    const s = conflictsReducer(load([conflict(1)]), { type: 'upserted', conflicts: [resolved(1)], now: 5 });
    const stale = conflictsReducer(s, { type: 'upserted', conflicts: [conflict(1)], now: 6 });
    expect(selectConflicts(stale)[0].status).toBe('resolved');
  });

  it('a slow list response cannot resurrect a just-resolved conflict', () => {
    const s = conflictsReducer(load([conflict(1)]), { type: 'upserted', conflicts: [resolved(1)], now: 5 });
    const reloaded = load([conflict(1), conflict(3)], s);
    expect(selectConflicts(reloaded).map((c) => [c.id, c.status])).toEqual([
      [1, 'resolved'],
      [3, 'pending'],
    ]);
  });

  it('reloading drops pending conflicts the server no longer has', () => {
    const s = load([conflict(1)], load([conflict(1), conflict(2)]));
    expect(selectConflicts(s).map((c) => c.id)).toEqual([1]);
  });

  it('updates a pending conflict that was re-based onto a newer version', () => {
    const rebased = conflict(1, { baseVersion: 2, existing: { id: 10, postId: 1, name: 'newer', email: 'a@b.co', body: 'b' } });
    const s = conflictsReducer(load([conflict(1)]), { type: 'upserted', conflicts: [rebased], now: 0 });
    expect(selectConflicts(s)[0]).toMatchObject({ baseVersion: 2, existing: { name: 'newer' } });
  });

  it('ignores resolved conflicts it never displayed', () => {
    const s = load([]);
    expect(conflictsReducer(s, { type: 'upserted', conflicts: [resolved(9)], now: 0 })).toBe(s);
  });
});

describe('groupByUpload', () => {
  it('groups by upload, keeping order', () => {
    const groups = groupByUpload([
      { ...conflict(1), uploadId: 'a' },
      { ...conflict(2), uploadId: 'b', filename: 'b.csv', createdBy: 'Bob' },
      { ...conflict(3), uploadId: 'a' },
    ]);
    expect(groups.map((g) => [g.uploadId, g.conflicts.map((c) => c.id)])).toEqual([
      ['a', [1, 3]],
      ['b', [2]],
    ]);
    expect(groups[1]).toMatchObject({ filename: 'b.csv', createdBy: 'Bob' });
  });
});
