import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, escapeLike, parseListQuery } from '../../src/lib/query';

describe('parseListQuery', () => {
  it('applies defaults', () => {
    expect(parseListQuery({})).toEqual({ page: 1, pageSize: DEFAULT_PAGE_SIZE, q: '' });
  });

  it('parses valid values and trims the search term', () => {
    expect(parseListQuery({ page: '3', pageSize: '50', q: '  hello ' })).toEqual({ page: 3, pageSize: 50, q: 'hello' });
  });

  it('treats empty strings as defaults', () => {
    expect(parseListQuery({ page: '', pageSize: '' })).toEqual({ page: 1, pageSize: DEFAULT_PAGE_SIZE, q: '' });
  });

  it.each([
    [{ page: '0' }],
    [{ page: '-1' }],
    [{ page: 'abc' }],
    [{ page: '1.5' }],
    [{ pageSize: '0' }],
    [{ pageSize: String(MAX_PAGE_SIZE + 1) }],
    [{ q: ['a', 'b'] }],
    [{ q: 'x'.repeat(201) }],
  ])('rejects %j with 400', (query) => {
    expect(() => parseListQuery(query)).toThrow(AppError);
    try {
      parseListQuery(query);
    } catch (e) {
      expect((e as AppError).status).toBe(400);
    }
  });

  it('accepts the maximum page size', () => {
    expect(parseListQuery({ pageSize: String(MAX_PAGE_SIZE) }).pageSize).toBe(MAX_PAGE_SIZE);
  });
});

describe('escapeLike', () => {
  it('leaves ordinary text alone', () => expect(escapeLike('hello world')).toBe('hello world'));
  it('escapes % and _ so they match literally', () => expect(escapeLike('50%_off')).toBe('50\\%\\_off'));
  it('escapes backslashes first', () => expect(escapeLike('a\\b')).toBe('a\\\\b'));
});
