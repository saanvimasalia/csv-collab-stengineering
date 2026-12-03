import type { AuditEntry, ComparedField } from '../api/types';

export const FIELD_LABELS: Record<ComparedField, string> = {
  postId: 'Post ID',
  name: 'Name',
  email: 'Email',
  body: 'Body',
};

/** The sample data stores line breaks as the two characters "\n"; show them as real breaks. */
export function displayText(value: string | number): string {
  return String(value).replace(/\\n/g, '\n');
}

export function oneLine(value: string): string {
  return displayText(value).replace(/\s*\n\s*/g, ' ');
}

export function timeAgo(iso: string, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function plural(n: number, word: string, pluralWord = `${word}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? word : pluralWord}`;
}

const RESOLUTION_TEXT: Record<string, string> = {
  existing: 'kept the current version',
  incoming: 'applied the uploaded version',
};

/** One-line, human description of an audit log entry. */
export function describeAudit(e: AuditEntry): string {
  switch (e.action) {
    case 'upload': {
      const d = e.details as { filename?: string; inserted?: number; conflicts?: number; invalid?: number };
      const parts = [`${d.inserted ?? 0} new`];
      if (d.conflicts) parts.push(plural(d.conflicts, 'conflict'));
      if (d.invalid) parts.push(`${d.invalid} invalid`);
      return `uploaded ${d.filename ?? 'a file'} (${parts.join(', ')})`;
    }
    case 'resolve_conflict':
      return `${RESOLUTION_TEXT[String(e.details.choice)] ?? 'resolved'} for record #${e.recordId}`;
    case 'auto_resolve_conflict':
      return `closed a duplicate conflict on record #${e.recordId}`;
    case 'edit_record':
      return `edited record #${e.recordId}`;
    default:
      return e.action;
  }
}
