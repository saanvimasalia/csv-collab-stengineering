import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from './setup';
import { hasDb, rec, sampleCsv, toCsv } from '../helpers';

describe.skipIf(!hasDb)('GET /api/records (pagination + search)', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
    await t.reset();
    await t.upload(sampleCsv()).expect(201);
  });
  afterAll(async () => t?.pool.end());

  const get = (qs: string) => request(t.app).get(`/api/records${qs}`);

  it('returns the first page of 20 by default, ordered by id', async () => {
    const res = await get('').expect(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: 500, totalPages: 25 });
    expect(res.body.data.map((r: { id: number }) => r.id)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(res.body.data[0]).toMatchObject({ id: 1, postId: 1, email: 'Eliseo@gardner.biz', version: 1, hasPendingConflict: false });
  });

  it('returns later pages and the last (partial) page', async () => {
    const p3 = await get('?page=3&pageSize=50').expect(200);
    expect(p3.body.data[0].id).toBe(101);
    const last = await get('?page=17&pageSize=30').expect(200);
    expect(last.body.data.map((r: { id: number }) => r.id)).toEqual(Array.from({ length: 20 }, (_, i) => 481 + i));
    expect(last.body.totalPages).toBe(17);
  });

  it('returns an empty page (with correct total) past the end', async () => {
    const res = await get('?page=999').expect(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.total).toBe(500);
  });

  it('searches name/email/body case-insensitively', async () => {
    const res = await get('?q=ELISEO').expect(200);
    expect(res.body.total).toBe(1);
    expect(res.body.data[0].email).toBe('Eliseo@gardner.biz');

    const byName = await get('?q=id%20labore%20ex').expect(200);
    expect(byName.body.data[0].id).toBe(1);
  });

  it('matches id and postId exactly when the query is a number', async () => {
    const res = await get('?q=42&pageSize=100').expect(200);
    const ids = res.body.data.map((r: { id: number }) => r.id);
    expect(ids).toContain(42); // id 42
    expect(ids).toEqual(expect.arrayContaining([206, 207, 208, 209, 210])); // postId 42
  });

  it('paginates search results', async () => {
    const all = await get('?q=biz&pageSize=100').expect(200);
    const p2 = await get('?q=biz&pageSize=5&page=2').expect(200);
    expect(p2.body.total).toBe(all.body.total);
    expect(p2.body.data.map((r: { id: number }) => r.id)).toEqual(all.body.data.slice(5, 10).map((r: { id: number }) => r.id));
  });

  it('treats % and _ literally (no wildcard injection)', async () => {
    expect((await get('?q=%25').expect(200)).body.total).toBe(0);
    const underscore = await get('?q=_&pageSize=100').expect(200);
    expect(underscore.body.total).toBeGreaterThan(0);
    expect(underscore.body.total).toBeLessThan(500);
    for (const r of underscore.body.data) expect(`${r.name}${r.email}${r.body}`).toContain('_');
  });

  it('is safe against SQL injection in the search term', async () => {
    const res = await get(`?q=${encodeURIComponent("' OR 1=1; DROP TABLE records; --")}`).expect(200);
    expect(res.body.total).toBe(0);
    expect((await get('').expect(200)).body.total).toBe(500);
  });

  it('returns no results (not an error) for an unmatched term', async () => {
    const res = await get('?q=zzzznotfound').expect(200);
    expect(res.body).toMatchObject({ data: [], total: 0, totalPages: 1 });
  });

  it.each(['?page=0', '?page=x', '?pageSize=500', '?q=a&q=b'])('400 for invalid query %s', async (qs) => {
    const res = await get(qs).expect(400);
    expect(res.body.error.code).toBe('INVALID_QUERY');
  });

  it('GET /records/:id returns one record, 404 if missing, 400 if malformed', async () => {
    expect((await get('/7').expect(200)).body.id).toBe(7);
    expect((await get('/9999').expect(404)).body.error.code).toBe('RECORD_NOT_FOUND');
    expect((await get('/abc').expect(400)).body.error.code).toBe('INVALID_ID');
  });

  it('unknown API routes return a JSON 404', async () => {
    const res = await request(t.app).get('/api/nope').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe.skipIf(!hasDb)('PUT /api/records/:id (editing)', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(async () => t?.pool.end());
  beforeEach(async () => {
    await t.reset();
    await t.upload(toCsv([rec(1), rec(2)])).expect(201);
    t.notifier.clear();
  });

  const put = (id: number | string, body: object, actor = 'Tab A') =>
    request(t.app).put(`/api/records/${id}`).set('x-client-name', actor).send(body);

  it('saves an edit, bumps the version and broadcasts it', async () => {
    const res = await put(1, { ...rec(1, { name: 'renamed' }), version: 1 }).expect(200);
    expect(res.body).toMatchObject({ changed: true, record: { name: 'renamed', version: 2, updatedBy: 'Tab A' } });
    expect(t.notifier.of('records:changed')).toHaveLength(1);
  });

  it('409 when someone else saved first (stale version), returning the current record', async () => {
    await put(1, { ...rec(1, { name: 'first' }), version: 1 }, 'Tab A').expect(200);
    const res = await put(1, { ...rec(1, { name: 'second' }), version: 1 }, 'Tab B').expect(409);
    expect(res.body.error.code).toBe('VERSION_CONFLICT');
    expect(res.body.error.message).toMatch(/Tab A/);
    expect(res.body.error.details.current).toMatchObject({ name: 'first', version: 2 });
  });

  it('only one of two simultaneous edits wins', async () => {
    const results = await Promise.all([
      put(1, { ...rec(1, { name: 'A' }), version: 1 }, 'Tab A'),
      put(1, { ...rec(1, { name: 'B' }), version: 1 }, 'Tab B'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('a no-op edit does not bump the version', async () => {
    const res = await put(1, { ...rec(1), version: 1 }).expect(200);
    expect(res.body).toMatchObject({ changed: false, record: { version: 1 } });
    expect(t.notifier.of('records:changed')).toHaveLength(0);
  });

  it('400 without a version, 400 with invalid fields, 404 for unknown id', async () => {
    expect((await put(1, rec(1)).expect(400)).body.error.code).toBe('VERSION_REQUIRED');
    const bad = await put(1, { ...rec(1, { email: 'nope' }), version: 1 }).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    expect(bad.body.error.details.errors[0]).toMatch(/email/);
    expect((await put(99, { ...rec(99), version: 1 }).expect(404)).body.error.code).toBe('RECORD_NOT_FOUND');
  });

  it('cannot change the id via the body (id comes from the URL)', async () => {
    const res = await put(1, { ...rec(1, { name: 'x' }), id: 2, version: 1 }).expect(200);
    expect(res.body.record.id).toBe(1);
    const two = await request(t.app).get('/api/records/2').expect(200);
    expect(two.body.name).toBe('name 2');
  });

  it('400 for a malformed JSON body', async () => {
    const res = await request(t.app).put('/api/records/1').set('content-type', 'application/json').send('{bad').expect(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});
