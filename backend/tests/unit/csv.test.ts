import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors';
import { parseCommentsCsv } from '../../src/lib/csv';
import { sampleCsv, toCsv } from '../helpers';

const HEADER = '"postId","id","name","email","body"';
const buf = (s: string) => Buffer.from(s, 'utf8');

function expectAppError(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
    return err as AppError;
  }
  throw new Error(`expected AppError ${code}`);
}

describe('parseCommentsCsv: the provided sample file', () => {
  it('parses all 500 rows with no errors (including its UTF-8 BOM)', () => {
    const file = sampleCsv();
    expect([...file.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // the sample really has a BOM
    const r = parseCommentsCsv(file);
    expect(r.totalRows).toBe(500);
    expect(r.rows).toHaveLength(500);
    expect(r.errors).toEqual([]);
    expect(r.rows[0].record).toEqual({
      id: 1,
      postId: 1,
      name: 'id labore ex et quam laborum',
      email: 'Eliseo@gardner.biz',
      body: expect.stringContaining('laudantium enim quasi'),
    });
    expect(r.rows[499].record.id).toBe(500);
  });
});

describe('parseCommentsCsv: file-level rejection', () => {
  it('rejects an empty file', () => expectAppError(() => parseCommentsCsv(Buffer.alloc(0)), 'EMPTY_FILE'));
  it('rejects a whitespace-only file', () => expectAppError(() => parseCommentsCsv(buf(' \n\n  ')), 'EMPTY_FILE'));
  it('rejects a header with no data', () => expectAppError(() => parseCommentsCsv(buf(`${HEADER}\n`)), 'NO_DATA_ROWS'));
  it('rejects binary content', () =>
    expectAppError(() => parseCommentsCsv(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00])), 'NOT_TEXT'));
  it('rejects non-UTF-8 content', () =>
    expectAppError(() => parseCommentsCsv(Buffer.from([0x68, 0x69, 0xff, 0xfe, 0x41])), 'INVALID_ENCODING'));
  it('rejects malformed quoting', () =>
    expectAppError(() => parseCommentsCsv(buf(`${HEADER}\n"1","1","unclosed,"a@b.co","x"\n`)), 'MALFORMED_CSV'));

  it('rejects a header missing required columns and says which', () => {
    const err = expectAppError(() => parseCommentsCsv(buf('"postId","name","email"\n"1","n","a@b.co"\n')), 'INVALID_HEADER');
    expect(err.details).toMatchObject({ missing: ['id', 'body'] });
  });

  it('rejects duplicate column names', () =>
    expectAppError(() => parseCommentsCsv(buf('postId,id,id,name,email,body\n1,1,1,n,a@b.co,b\n')), 'INVALID_HEADER'));

  it('rejects data with no header row (first data row read as header)', () =>
    expectAppError(() => parseCommentsCsv(buf('"1","1","n","a@b.co","b"\n')), 'INVALID_HEADER'));
});

describe('parseCommentsCsv: header handling', () => {
  it('matches column names case-insensitively, in any order, ignoring whitespace', () => {
    const r = parseCommentsCsv(buf(' EMAIL ,Body,ID,name,POSTID\na@b.co,b,9,n,3\n'));
    expect(r.rows[0].record).toEqual({ id: 9, postId: 3, name: 'n', email: 'a@b.co', body: 'b' });
  });

  it('ignores unknown extra columns with a warning', () => {
    const r = parseCommentsCsv(buf('postId,id,name,email,body,extra\n1,1,n,a@b.co,b,zzz\n'));
    expect(r.rows).toHaveLength(1);
    expect(r.warnings.join()).toMatch(/extra/);
  });
});

describe('parseCommentsCsv: row-level validation', () => {
  it('imports valid rows and reports invalid ones with line numbers', () => {
    const file = buf(
      [HEADER, '"1","1","ok","a@b.co","b"', '"1","2","bad email","nope","b"', '"x","3","bad postId","c@d.co","b"', '"1","4","ok","e@f.co","b"'].join('\n'),
    );
    const r = parseCommentsCsv(file);
    expect(r.totalRows).toBe(4);
    expect(r.rows.map((x) => x.record.id)).toEqual([1, 4]);
    expect(r.errors).toEqual([
      { line: 3, id: '2', messages: [expect.stringMatching(/email/)] },
      { line: 4, id: '3', messages: [expect.stringMatching(/postId/)] },
    ]);
  });

  it('flags rows with the wrong number of columns', () => {
    const r = parseCommentsCsv(buf(`${HEADER}\n"1","1","n","a@b.co"\n"1","2","n","a@b.co","b","extra"\n"1","3","n","a@b.co","b"\n`));
    expect(r.rows.map((x) => x.record.id)).toEqual([3]);
    expect(r.errors.map((e) => e.messages[0])).toEqual([
      'Expected 5 columns but found 4',
      'Expected 5 columns but found 6',
    ]);
  });

  it('keeps the first occurrence of a duplicate id and flags later ones', () => {
    const r = parseCommentsCsv(toCsv([
      { postId: 1, id: 5, name: 'first', email: 'a@b.co', body: 'b' },
      { postId: 1, id: 6, name: 'other', email: 'a@b.co', body: 'b' },
      { postId: 1, id: 5, name: 'second', email: 'a@b.co', body: 'b' },
    ]));
    expect(r.rows.map((x) => x.record.name)).toEqual(['first', 'other']);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ line: 4, id: '5' });
    expect(r.errors[0].messages[0]).toMatch(/first seen on line 2/);
  });

  it('handles quoted commas, escaped quotes and real newlines inside fields', () => {
    const r = parseCommentsCsv(buf(`${HEADER}\n"1","1","Smith, John ""JJ""","a@b.co","line one\nline two"\n"1","2","n","c@d.co","b"\n`));
    expect(r.rows[0].record.name).toBe('Smith, John "JJ"');
    expect(r.rows[0].record.body).toBe('line one\nline two');
    // line numbers account for the multi-line field
    expect(r.rows[1].line).toBe(4);
  });

  it('supports Windows (CRLF) line endings', () => {
    const r = parseCommentsCsv(buf(`${HEADER}\r\n"1","1","n","a@b.co","b"\r\n"1","2","n","c@d.co","b"\r\n`));
    expect(r.rows).toHaveLength(2);
    expect(r.errors).toEqual([]);
  });

  it('supports unquoted CSV', () => {
    const r = parseCommentsCsv(buf('postId,id,name,email,body\n1,1,n,a@b.co,b\n'));
    expect(r.rows).toHaveLength(1);
  });

  it('skips blank lines and rows of empty cells with a warning', () => {
    const r = parseCommentsCsv(buf(`${HEADER}\n\n"1","1","n","a@b.co","b"\n,,,,\n\n`));
    expect(r.rows).toHaveLength(1);
    expect(r.totalRows).toBe(1);
    expect(r.warnings.join()).toMatch(/blank/);
  });

  it('returns zero valid rows (but no throw) when every row is invalid', () => {
    const r = parseCommentsCsv(buf(`${HEADER}\n"x","1","n","a@b.co","b"\n`));
    expect(r.rows).toEqual([]);
    expect(r.errors).toHaveLength(1);
  });
});
