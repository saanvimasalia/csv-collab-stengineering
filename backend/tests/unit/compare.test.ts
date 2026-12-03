import { describe, expect, it } from 'vitest';
import { changedFields, classifyRows, toPlainRecord } from '../../src/lib/compare';
import type { StoredRecord } from '../../src/types';
import { rec } from '../helpers';

const stored = (id: number, o = {}): StoredRecord => ({
  ...rec(id, o),
  version: 3,
  updatedAt: '2026-01-01T00:00:00.000Z',
  updatedBy: 'someone',
});

describe('changedFields', () => {
  it('returns nothing for identical records', () => {
    expect(changedFields(rec(1), rec(1))).toEqual([]);
  });

  it('lists exactly the fields that differ, in a stable order', () => {
    expect(changedFields(rec(1), rec(1, { body: 'x', email: 'y@z.co' }))).toEqual(['email', 'body']);
    expect(changedFields(rec(1), rec(1, { postId: 99, name: 'n', email: 'e@e.co', body: 'b' }))).toEqual([
      'postId',
      'name',
      'email',
      'body',
    ]);
  });

  it('is case-sensitive (an email case change is a real change)', () => {
    expect(changedFields(rec(1, { email: 'A@b.co' }), rec(1, { email: 'a@b.co' }))).toEqual(['email']);
  });

  it('ignores database metadata such as version', () => {
    expect(changedFields(stored(1), rec(1))).toEqual([]);
  });
});

describe('classifyRows', () => {
  it('sorts rows into insert / unchanged / conflict', () => {
    const existing = new Map([
      [1, stored(1)],
      [2, stored(2)],
    ]);
    const result = classifyRows([rec(1), rec(2, { name: 'changed' }), rec(3)], existing);
    expect(result.toInsert.map((r) => r.id)).toEqual([3]);
    expect(result.unchanged.map((r) => r.id)).toEqual([1]);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toMatchObject({
      incoming: { id: 2, name: 'changed' },
      existing: { id: 2, version: 3 },
      changedFields: ['name'],
    });
  });

  it('treats everything as new when the database is empty', () => {
    const r = classifyRows([rec(1), rec(2)], new Map());
    expect(r.toInsert).toHaveLength(2);
    expect(r.unchanged).toHaveLength(0);
    expect(r.conflicts).toHaveLength(0);
  });

  it('handles an empty upload', () => {
    expect(classifyRows([], new Map([[1, stored(1)]]))).toEqual({ toInsert: [], unchanged: [], conflicts: [] });
  });
});

describe('toPlainRecord', () => {
  it('drops metadata fields', () => {
    expect(toPlainRecord(stored(4))).toEqual(rec(4));
  });
});
