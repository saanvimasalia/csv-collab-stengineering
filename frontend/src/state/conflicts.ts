import type { Conflict } from '../api/types';

/** How long a conflict stays visible after someone resolves it, so others see what happened. */
export const RESOLVED_TTL_MS = 6000;

export interface ConflictEntry extends Conflict {
  /** Local time we learned it was resolved; drives the fade-out. */
  resolvedSeenAt?: number;
}

export interface ConflictsState {
  byId: Record<number, ConflictEntry>;
}

export type ConflictsAction =
  /** Full list of pending conflicts from the server (initial load / resync after reconnect). */
  | { type: 'loaded'; conflicts: Conflict[]; now: number }
  /** New or changed conflicts pushed by the server or returned by our own request. */
  | { type: 'upserted'; conflicts: Conflict[]; now: number }
  /** Drop resolved conflicts that have been shown long enough. */
  | { type: 'expire'; now: number };

export const initialConflictsState: ConflictsState = { byId: {} };

/**
 * Pure reducer, so the real-time merge rules are unit-testable:
 *  - events may arrive more than once (socket + HTTP response): applying twice is harmless;
 *  - a conflict never goes back from "resolved" to "pending", even if a slower
 *    list request returns stale data after the resolve event arrived.
 */
export function conflictsReducer(state: ConflictsState, action: ConflictsAction): ConflictsState {
  switch (action.type) {
    case 'loaded': {
      const byId: Record<number, ConflictEntry> = {};
      // Keep recently resolved ones that are still fading out.
      for (const c of Object.values(state.byId)) if (c.status === 'resolved') byId[c.id] = c;
      for (const c of action.conflicts) {
        if (byId[c.id]?.status === 'resolved') continue;
        byId[c.id] = c;
      }
      return { byId };
    }
    case 'upserted': {
      let changed = false;
      const byId = { ...state.byId };
      for (const c of action.conflicts) {
        const current = byId[c.id];
        if (c.status === 'pending') {
          if (current?.status === 'resolved') continue; // never resurrect
          byId[c.id] = c;
          changed = true;
        } else if (current && current.status === 'pending') {
          byId[c.id] = { ...c, resolvedSeenAt: action.now };
          changed = true;
        }
        // A resolved conflict we never displayed: nothing to show.
      }
      return changed ? { byId } : state;
    }
    case 'expire': {
      const expired = Object.values(state.byId).filter(
        (c) => c.status === 'resolved' && (c.resolvedSeenAt ?? 0) + RESOLVED_TTL_MS <= action.now,
      );
      if (expired.length === 0) return state;
      const byId = { ...state.byId };
      for (const c of expired) delete byId[c.id];
      return { byId };
    }
  }
}

export function selectConflicts(state: ConflictsState): ConflictEntry[] {
  return Object.values(state.byId).sort((a, b) => a.id - b.id);
}

export function selectPendingCount(state: ConflictsState): number {
  return Object.values(state.byId).filter((c) => c.status === 'pending').length;
}

export interface ConflictGroup {
  uploadId: string;
  filename: string;
  createdBy: string;
  conflicts: ConflictEntry[];
}

/** Groups conflicts by the upload that produced them, preserving order. */
export function groupByUpload(conflicts: ConflictEntry[]): ConflictGroup[] {
  const groups = new Map<string, ConflictGroup>();
  for (const c of conflicts) {
    let g = groups.get(c.uploadId);
    if (!g) {
      g = { uploadId: c.uploadId, filename: c.filename, createdBy: c.createdBy, conflicts: [] };
      groups.set(c.uploadId, g);
    }
    g.conflicts.push(c);
  }
  return [...groups.values()];
}
