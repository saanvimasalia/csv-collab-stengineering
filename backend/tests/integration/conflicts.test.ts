import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Conflict } from '../../src/types';
import { createTestContext, type TestContext } from './setup';
import { hasDb, rec, toCsv } from '../helpers';

describe.skipIf(!hasDb)('conflict detection and resolution', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(async () => t?.pool.end());
  beforeEach(async () => {
    await t.reset();
    await t.upload(toCsv([rec(1), rec(2), rec(3)]), { actor: 'Tab A' }).expect(201);
    t.notifier.clear();
  });

  const pending = async (): Promise<Conflict[]> => (await request(t.app).get('/api/conflicts').expect(200)).body.data;
  const record = async (id: number) => (await request(t.app).get(`/api/records/${id}`).expect(200)).body;

  it('detects changed rows as conflicts WITHOUT modifying the stored data', async () => {
    const res = await t
      .upload(toCsv([rec(1, { email: 'new@x.co' }), rec(2), rec(3, { name: 'n', body: 'b' }), rec(4)]), { actor: 'Tab B' })
      .expect(201);
    expect(res.body).toMatchObject({ inserted: 1, unchanged: 1, conflicts: 2 });

    const list = await pending();
    expect(list.map((c) => [c.recordId, c.changedFields])).toEqual([
      [1, ['email']],
      [3, ['name', 'body']],
    ]);
    expect(list[0]).toMatchObject({
      existing: { email: 'user1@example.com' },
      incoming: { email: 'new@x.co' },
      baseVersion: 1,
      status: 'pending',
      createdBy: 'Tab B',
      filename: 'data.csv',
    });
    // Stored data untouched until someone decides.
    expect(await record(1)).toMatchObject({ email: 'user1@example.com', version: 1 });
  });

  it('pushes the new conflicts to every connected client', async () => {
    await t.upload(toCsv([rec(1, { email: 'new@x.co' })]), { actor: 'Tab B' }).expect(201);
    const events = t.notifier.of('conflicts:created');
    expect(events).toHaveLength(1);
    expect(events[0].target).toBe('all');
    expect(events[0].payload).toMatchObject({ actor: 'Tab B', conflicts: [{ recordId: 1 }] });
  });

  it('marks records that have pending conflicts in the listing', async () => {
    await t.upload(toCsv([rec(2, { name: 'x' })])).expect(201);
    const res = await request(t.app).get('/api/records').expect(200);
    expect(res.body.data.map((r: { hasPendingConflict: boolean }) => r.hasPendingConflict)).toEqual([false, true, false]);
  });

  it('does not queue the same incoming change twice', async () => {
    const file = toCsv([rec(1, { email: 'new@x.co' })]);
    await t.upload(file).expect(201);
    const again = await t.upload(file).expect(201);
    expect(again.body).toMatchObject({ conflicts: 0, alreadyPending: 1 });
    expect(await pending()).toHaveLength(1);
  });

  it('"use incoming" applies the uploaded version and bumps the version', async () => {
    await t.upload(toCsv([rec(1, { email: 'new@x.co' })])).expect(201);
    const [c] = await pending();
    t.notifier.clear();

    const res = await t.resolve(c.id, 'incoming', 'Tab A').expect(200);
    expect(res.body.conflict).toMatchObject({ status: 'resolved', resolution: 'use_incoming', resolvedBy: 'Tab A' });
    expect(res.body.record).toMatchObject({ email: 'new@x.co', version: 2, updatedBy: 'Tab A' });
    expect(await pending()).toHaveLength(0);

    expect(t.notifier.of('conflicts:updated')[0].payload).toMatchObject({ conflicts: [{ id: c.id, status: 'resolved' }] });
    expect(t.notifier.of('records:changed')).toHaveLength(1);
  });

  it('"keep existing" discards the uploaded version and leaves the record alone', async () => {
    await t.upload(toCsv([rec(1, { email: 'new@x.co' })])).expect(201);
    const [c] = await pending();
    t.notifier.clear();
    const res = await t.resolve(c.id, 'existing').expect(200);
    expect(res.body.conflict.resolution).toBe('keep_existing');
    expect(await record(1)).toMatchObject({ email: 'user1@example.com', version: 1 });
    expect(t.notifier.of('records:changed')).toHaveLength(0);
  });

  it('409 when resolving a conflict that was already resolved, naming who did it', async () => {
    await t.upload(toCsv([rec(1, { email: 'new@x.co' })])).expect(201);
    const [c] = await pending();
    await t.resolve(c.id, 'existing', 'Tab A').expect(200);
    const res = await t.resolve(c.id, 'incoming', 'Tab B').expect(409);
    expect(res.body.error.code).toBe('ALREADY_RESOLVED');
    expect(res.body.error.message).toMatch(/Tab A/);
    expect(res.body.error.details.conflict.resolution).toBe('keep_existing');
    expect(await record(1)).toMatchObject({ email: 'user1@example.com' });
  });

  it('when two tabs click at the same moment, exactly one decision wins', async () => {
    await t.upload(toCsv([rec(1, { email: 'new@x.co' })])).expect(201);
    const [c] = await pending();
    const results = await Promise.all([t.resolve(c.id, 'incoming', 'Tab A'), t.resolve(c.id, 'existing', 'Tab B')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);

    const winner = results.find((r) => r.status === 200)!;
    const rec1 = await record(1);
    if (winner.body.conflict.resolution === 'use_incoming') expect(rec1.email).toBe('new@x.co');
    else expect(rec1.email).toBe('user1@example.com');
  });

  it('400 for an invalid choice, 404 for an unknown conflict', async () => {
    await t.upload(toCsv([rec(1, { email: 'new@x.co' })])).expect(201);
    const [c] = await pending();
    expect((await t.resolve(c.id, 'both').expect(400)).body.error.code).toBe('INVALID_CHOICE');
    expect((await t.resolve(9999, 'incoming').expect(404)).body.error.code).toBe('CONFLICT_NOT_FOUND');
  });

  describe('two uploads that both change the same record', () => {
    beforeEach(async () => {
      await t.upload(toCsv([rec(1, { email: 'a@x.co' })]), { actor: 'Tab A' }).expect(201);
      await t.upload(toCsv([rec(1, { email: 'b@x.co' })]), { actor: 'Tab B' }).expect(201);
    });

    it('keeps both as separate pending conflicts', async () => {
      const list = await pending();
      expect(list.map((c) => [c.createdBy, c.incoming.email])).toEqual([
        ['Tab A', 'a@x.co'],
        ['Tab B', 'b@x.co'],
      ]);
    });

    it('applying one re-bases the other onto the new version (diff stays accurate)', async () => {
      const [a, b] = await pending();
      const res = await t.resolve(a.id, 'incoming').expect(200);
      expect(res.body.affected).toEqual([
        expect.objectContaining({ id: b.id, status: 'pending', baseVersion: 2, existing: expect.objectContaining({ email: 'a@x.co' }) }),
      ]);
      // B's change can still be applied afterwards, on top of A's.
      await t.resolve(b.id, 'incoming').expect(200);
      expect(await record(1)).toMatchObject({ email: 'b@x.co', version: 3 });
    });

    it('keeping the existing version for one does not affect the other', async () => {
      const [a, b] = await pending();
      const res = await t.resolve(a.id, 'existing').expect(200);
      expect(res.body.affected).toEqual([]);
      const list = await pending();
      expect(list.map((c) => c.id)).toEqual([b.id]);
      expect(list[0].baseVersion).toBe(1);
    });
  });

  it('auto-resolves a pending conflict that becomes identical to the record', async () => {
    await t.upload(toCsv([rec(1, { email: 'same@x.co' })]), { actor: 'Tab A' }).expect(201);
    // A second, different change to the same record:
    await t.upload(toCsv([rec(1, { email: 'same@x.co', name: 'n2' })]), { actor: 'Tab B' }).expect(201);
    const [a] = await pending();
    // Someone edits the record so it now equals Tab A's incoming version:
    await request(t.app).put('/api/records/1').set('x-client-name', 'Editor').send({ ...rec(1, { email: 'same@x.co' }), version: 1 }).expect(200);
    const res = await request(t.app).get('/api/conflicts?status=resolved').expect(200);
    expect(res.body.data).toEqual([expect.objectContaining({ id: a.id, resolution: 'auto_identical', resolvedBy: 'system' })]);
    // Tab B's conflict is still pending, rebased to version 2.
    const left = await pending();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ baseVersion: 2, changedFields: ['name'] });
  });

  it('editing a record refreshes its pending conflicts and broadcasts the update', async () => {
    await t.upload(toCsv([rec(2, { body: 'from upload' })])).expect(201);
    t.notifier.clear();
    await request(t.app).put('/api/records/2').send({ ...rec(2, { name: 'edited' }), version: 1 }).expect(200);
    const [c] = await pending();
    expect(c).toMatchObject({ baseVersion: 2, existing: { name: 'edited' }, changedFields: ['name', 'body'] });
    expect(t.notifier.of('conflicts:updated')).toHaveLength(1);
  });

  it('concurrent uploads are applied one after the other (no lost or duplicated rows)', async () => {
    await t.reset();
    // Both files add id 10, with different content, at the same time.
    const fileA = toCsv([rec(10, { name: 'from A' }), rec(11)]);
    const fileB = toCsv([rec(10, { name: 'from B' }), rec(12)]);
    const [ra, rb] = await Promise.all([t.upload(fileA, { actor: 'Tab A' }), t.upload(fileB, { actor: 'Tab B' })]);
    expect(ra.status).toBe(201);
    expect(rb.status).toBe(201);

    const { rows } = await t.pool.query('SELECT id, name FROM records ORDER BY id');
    expect(rows.map((r) => r.id)).toEqual([10, 11, 12]);
    // Whichever committed first owns id 10; the other one became a conflict.
    expect(ra.body.inserted + rb.body.inserted).toBe(3);
    expect(ra.body.conflicts + rb.body.conflicts).toBe(1);
    const [c] = await pending();
    expect(c.recordId).toBe(10);
    expect(c.existing.name).not.toBe(c.incoming.name);
  });

  describe('bulk resolve', () => {
    beforeEach(async () => {
      await t.upload(toCsv([rec(1, { name: 'x' }), rec(2, { name: 'y' }), rec(3, { name: 'z' })])).expect(201);
    });

    it('resolves many at once and reports the ones already handled', async () => {
      const list = await pending();
      await t.resolve(list[0].id, 'existing', 'Tab B').expect(200);
      const res = await request(t.app)
        .post('/api/conflicts/resolve-bulk')
        .set('x-client-name', 'Tab A')
        .send({ ids: list.map((c) => c.id), choice: 'incoming' })
        .expect(200);
      expect(res.body.resolved).toEqual([list[1].id, list[2].id]);
      expect(res.body.failed).toEqual([{ id: list[0].id, code: 'ALREADY_RESOLVED', message: expect.stringMatching(/Tab B/) }]);
      expect((await record(2)).name).toBe('y');
      expect((await record(1)).name).toBe('name 1');
    });

    it.each([
      [{ ids: [], choice: 'incoming' }, 'INVALID_IDS'],
      [{ ids: ['a'], choice: 'incoming' }, 'INVALID_IDS'],
      [{ ids: [1], choice: 'maybe' }, 'INVALID_CHOICE'],
    ])('400 for %j', async (body, code) => {
      const res = await request(t.app).post('/api/conflicts/resolve-bulk').send(body).expect(400);
      expect(res.body.error.code).toBe(code);
    });
  });

  it('writes an audit trail of every decision', async () => {
    await t.upload(toCsv([rec(1, { email: 'new@x.co' })]), { actor: 'Tab B' }).expect(201);
    const [c] = await pending();
    await t.resolve(c.id, 'incoming', 'Tab A').expect(200);
    const res = await request(t.app).get('/api/audit').expect(200);
    expect(res.body.data[0]).toMatchObject({
      actor: 'Tab A',
      action: 'resolve_conflict',
      conflictId: c.id,
      recordId: 1,
      details: { choice: 'incoming', changedFields: ['email'] },
    });
  });
});
