import { describe, expect, it } from 'vitest';
import { LIMITS, MAX_INT, sanitizeClientName, validateRecord } from '../../src/lib/validation';

const valid = { id: '1', postId: '1', name: 'A name', email: 'a@b.co', body: 'Some body' };

describe('validateRecord', () => {
  it('accepts a valid record and converts ids to numbers', () => {
    expect(validateRecord(valid)).toEqual({
      ok: true,
      value: { id: 1, postId: 1, name: 'A name', email: 'a@b.co', body: 'Some body' },
    });
  });

  it('trims surrounding whitespace from every field', () => {
    const r = validateRecord({ id: ' 7 ', postId: '\t2', name: '  n  ', email: ' x@y.io ', body: ' b ' });
    expect(r).toEqual({ ok: true, value: { id: 7, postId: 2, name: 'n', email: 'x@y.io', body: 'b' } });
  });

  it('accepts numeric values (from JSON) as well as strings', () => {
    const r = validateRecord({ ...valid, id: 3, postId: 4 });
    expect(r.ok && r.value.id).toBe(3);
  });

  it('accepts leading zeros in ids', () => {
    const r = validateRecord({ ...valid, id: '007' });
    expect(r.ok && r.value.id).toBe(7);
  });

  it('accepts unicode text', () => {
    const r = validateRecord({ ...valid, name: 'José Ñandú 日本 😀' });
    expect(r.ok).toBe(true);
  });

  it.each(['id', 'postId', 'name', 'email', 'body'])('rejects a missing %s', (field) => {
    const input: Record<string, unknown> = { ...valid };
    delete input[field];
    const r = validateRecord(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain(`${field} is required`);
  });

  it.each(['', '   '])('rejects blank values (%j)', (blank) => {
    const r = validateRecord({ ...valid, name: blank });
    expect(r.ok).toBe(false);
  });

  it.each(['0', '-1', '1.5', 'abc', '1e3', '0x10', String(MAX_INT + 1), '99999999999'])(
    'rejects invalid id %j',
    (bad) => {
      const r = validateRecord({ ...valid, id: bad });
      expect(r.ok).toBe(false);
    },
  );

  it('accepts the maximum id', () => {
    expect(validateRecord({ ...valid, id: String(MAX_INT) }).ok).toBe(true);
  });

  it.each(['no-at-sign', 'a@b', 'a b@c.co', '@b.co', 'a@@b.co', 'a@b .co'])('rejects invalid email %j', (bad) => {
    const r = validateRecord({ ...valid, email: bad });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/email/);
  });

  it.each(['Eliseo@gardner.biz', 'Abigail.OConnell@june.org', 'Khalil@emile.co.uk', 'a+tag@sub.domain.io'])(
    'accepts valid email %j',
    (good) => {
      expect(validateRecord({ ...valid, email: good }).ok).toBe(true);
    },
  );

  it('enforces length limits exactly at the boundary', () => {
    expect(validateRecord({ ...valid, name: 'x'.repeat(LIMITS.name) }).ok).toBe(true);
    expect(validateRecord({ ...valid, name: 'x'.repeat(LIMITS.name + 1) }).ok).toBe(false);
    expect(validateRecord({ ...valid, body: 'x'.repeat(LIMITS.body + 1) }).ok).toBe(false);
  });

  it('rejects NUL and other control characters but allows tabs and newlines', () => {
    expect(validateRecord({ ...valid, body: 'bad\u0000byte' }).ok).toBe(false);
    expect(validateRecord({ ...valid, name: 'bell\u0007' }).ok).toBe(false);
    expect(validateRecord({ ...valid, body: 'line1\nline2\tend' }).ok).toBe(true);
  });

  it('rejects non-string, non-number values', () => {
    expect(validateRecord({ ...valid, name: { evil: true } }).ok).toBe(false);
    expect(validateRecord({ ...valid, id: [1] }).ok).toBe(false);
  });

  it('reports every problem at once, not just the first', () => {
    const r = validateRecord({ id: 'x', postId: '', name: '', email: 'bad', body: '' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBe(5);
  });
});

describe('sanitizeClientName', () => {
  it('keeps simple names', () => expect(sanitizeClientName('Tab A')).toBe('Tab A'));
  it('strips unsafe characters', () => expect(sanitizeClientName('<script>x</script>')).toBe('scriptxscript'));
  it('truncates to 40 characters', () => expect(sanitizeClientName('a'.repeat(100))).toHaveLength(40));
  it.each([undefined, null, 42, '', '   ', '!!!'])('falls back to anonymous for %j', (v) =>
    expect(sanitizeClientName(v)).toBe('anonymous'),
  );
});
