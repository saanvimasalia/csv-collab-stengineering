import type { AuditEntry } from '../api/types';
import { describeAudit, displayText, oneLine, plural, timeAgo } from './format';

describe('displayText / oneLine', () => {
  it('turns the literal two-character "\\n" from the sample data into real line breaks', () => {
    expect(displayText('a\\nb')).toBe('a\nb');
    expect(oneLine('a\\n  b\nc')).toBe('a b c');
  });
  it('accepts numbers', () => expect(displayText(42)).toBe('42'));
});

describe('timeAgo', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  it.each([
    ['2026-01-01T12:00:00Z', 'just now'],
    ['2026-01-01T11:59:30Z', '30s ago'],
    ['2026-01-01T11:55:00Z', '5m ago'],
    ['2026-01-01T09:00:00Z', '3h ago'],
  ])('%s -> %s', (iso, expected) => expect(timeAgo(iso, now)).toBe(expected));
  it('never shows negative times (clock skew)', () => expect(timeAgo('2026-01-01T12:00:30Z', now)).toBe('just now'));
});

describe('plural', () => {
  it('handles one and many', () => {
    expect(plural(1, 'conflict')).toBe('1 conflict');
    expect(plural(3, 'conflict')).toBe('3 conflicts');
    expect(plural(0, 'row')).toBe('0 rows');
  });
});

describe('describeAudit', () => {
  const base: AuditEntry = { id: 1, at: '', actor: 'A', action: 'upload', recordId: null, conflictId: null, uploadId: null, details: {} };
  it('describes uploads', () =>
    expect(describeAudit({ ...base, details: { filename: 'x.csv', inserted: 3, conflicts: 2, invalid: 1 } })).toBe(
      'uploaded x.csv (3 new, 2 conflicts, 1 invalid)',
    ));
  it('describes resolutions', () => {
    expect(describeAudit({ ...base, action: 'resolve_conflict', recordId: 7, details: { choice: 'incoming' } })).toBe(
      'applied the uploaded version for record #7',
    );
    expect(describeAudit({ ...base, action: 'resolve_conflict', recordId: 7, details: { choice: 'existing' } })).toBe(
      'kept the current version for record #7',
    );
  });
  it('describes edits and automatic closes', () => {
    expect(describeAudit({ ...base, action: 'edit_record', recordId: 2 })).toBe('edited record #2');
    expect(describeAudit({ ...base, action: 'auto_resolve_conflict', recordId: 2 })).toMatch(/record #2/);
  });
});
