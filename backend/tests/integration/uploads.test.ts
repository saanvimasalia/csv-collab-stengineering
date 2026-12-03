import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from './setup';
import { hasDb, rec, sampleCsv, toCsv } from '../helpers';

describe.skipIf(!hasDb)('POST /api/uploads', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext({ maxUploadBytes: 200 * 1024 });
  });
  afterAll(async () => t?.pool.end());
  beforeEach(async () => t.reset());

  it('imports the sample file: 500 new records', async () => {
    const res = await t.upload(sampleCsv(), { actor: 'Tab A' }).expect(201);
    expect(res.body).toMatchObject({
      filename: 'data.csv',
      uploadedBy: 'Tab A',
      totalRows: 500,
      inserted: 500,
      unchanged: 0,
      conflicts: 0,
      invalid: 0,
      errors: [],
    });
    const { rows } = await t.pool.query('SELECT count(*)::int AS n FROM records');
    expect(rows[0].n).toBe(500);
  });

  it('broadcasts completion and a data-changed event to every client', async () => {
    await t.upload(sampleCsv()).expect(201);
    expect(t.notifier.of('upload:completed')).toHaveLength(1);
    expect(t.notifier.of('records:changed')).toHaveLength(1);
    expect(t.notifier.of('conflicts:created')).toHaveLength(0);
    expect(t.notifier.of('upload:completed')[0].target).toBe('all');
  });

  it('sends progress events only to the uploading client', async () => {
    await t.upload(sampleCsv(), { socketId: 'sock-123' }).expect(201);
    const progress = t.notifier.of('upload:progress');
    expect(progress.length).toBeGreaterThanOrEqual(3);
    expect(progress.every((e) => e.target === 'sock-123')).toBe(true);
    const phases = progress.map((e) => (e.payload as { phase: string }).phase);
    expect(phases[0]).toBe('validating');
    expect(phases.at(-1)).toBe('done');
    // 500 rows in chunks of 100 -> 5 "saving" steps, monotonically increasing
    const saving = progress.filter((e) => (e.payload as { phase: string }).phase === 'saving').map((e) => (e.payload as { processed: number }).processed);
    expect(saving).toEqual([100, 200, 300, 400, 500]);
  });

  it('re-uploading the same file changes nothing', async () => {
    await t.upload(sampleCsv()).expect(201);
    t.notifier.clear();
    const res = await t.upload(sampleCsv()).expect(201);
    expect(res.body).toMatchObject({ inserted: 0, unchanged: 500, conflicts: 0 });
    expect(t.notifier.of('records:changed')).toHaveLength(0);
  });

  it('imports valid rows and reports invalid ones with line numbers', async () => {
    const file = toCsv([rec(1), { ...rec(2), email: 'broken' }, rec(3), { ...rec(3), name: 'dupe' }]);
    const res = await t.upload(file).expect(201);
    expect(res.body).toMatchObject({ totalRows: 4, inserted: 2, invalid: 2 });
    expect(res.body.errors).toEqual([
      { line: 3, id: '2', messages: [expect.stringMatching(/email/)] },
      { line: 5, id: '3', messages: [expect.stringMatching(/Duplicate id 3/)] },
    ]);
  });

  it('caps the error list at 100 entries and says so', async () => {
    const rows = Array.from({ length: 150 }, (_, i) => ({ ...rec(i + 1), email: 'bad' }));
    rows.push(rec(999));
    const res = await t.upload(toCsv(rows)).expect(201);
    expect(res.body.invalid).toBe(150);
    expect(res.body.errors).toHaveLength(100);
    expect(res.body.errorsTruncated).toBe(true);
  });

  it('400 when no file is attached', async () => {
    const res = await request(t.app).post('/api/uploads').expect(400);
    expect(res.body.error.code).toBe('NO_FILE');
  });

  it('400 when the file is sent under the wrong field name', async () => {
    const res = await request(t.app).post('/api/uploads').attach('document', sampleCsv(), 'data.csv').expect(400);
    expect(res.body.error.code).toBe('BAD_UPLOAD');
  });

  it('415 for a non-.csv file name', async () => {
    const res = await t.upload(Buffer.from('hello'), { filename: 'notes.txt' }).expect(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
  });

  it('accepts an upper-case .CSV extension', async () => {
    await t.upload(toCsv([rec(1)]), { filename: 'DATA.CSV' }).expect(201);
  });

  it('413 when the file exceeds the size limit', async () => {
    const big = Buffer.alloc(300 * 1024, 'a');
    const res = await t.upload(big).expect(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
  });

  it.each([
    ['empty file', Buffer.alloc(0), 'EMPTY_FILE'],
    ['header only', Buffer.from('postId,id,name,email,body\n'), 'NO_DATA_ROWS'],
    ['wrong header', Buffer.from('a,b,c\n1,2,3\n'), 'INVALID_HEADER'],
    ['malformed quotes', Buffer.from('postId,id,name,email,body\n"1,1,n,a@b.co,b\n'), 'MALFORMED_CSV'],
    ['binary', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00]), 'NOT_TEXT'],
  ])('422 and nothing stored for %s', async (_label, file, code) => {
    const res = await t.upload(file).expect(422);
    expect(res.body.error.code).toBe(code);
    const { rows } = await t.pool.query('SELECT count(*)::int AS n FROM uploads');
    expect(rows[0].n).toBe(0);
  });

  it('422 NO_VALID_ROWS when every row is invalid, with the reasons', async () => {
    const res = await t.upload(toCsv([{ ...rec(1), email: 'x' }, { ...rec(2), id: 'abc' }])).expect(422);
    expect(res.body.error.code).toBe('NO_VALID_ROWS');
    expect(res.body.error.details.errors).toHaveLength(2);
  });

  it('sanitises the client name header', async () => {
    const res = await t.upload(toCsv([rec(1)]), { actor: '<img src=x onerror=alert(1)>' }).expect(201);
    expect(res.body.uploadedBy).toBe('img srcx onerroralert1');
  });

  it('stores an audit entry for the upload', async () => {
    await t.upload(toCsv([rec(1), rec(2)]), { actor: 'Tab A' }).expect(201);
    const res = await request(t.app).get('/api/audit').expect(200);
    expect(res.body.data[0]).toMatchObject({ actor: 'Tab A', action: 'upload', details: { inserted: 2 } });
  });
});
