import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { createPool } from '../../src/db/pool';
import { migrate, truncateAll } from '../../src/db/schema';
import { attachRealtime } from '../../src/realtime/socket';
import type { Conflict } from '../../src/types';
import { TEST_DATABASE_URL, hasDb, rec, toCsv } from '../helpers';

/** Real server + two real Socket.IO clients, to prove the 3-second requirement end to end. */
describe.skipIf(!hasDb)('real-time collaboration between two browser sessions', () => {
  const pool = hasDb ? createPool(TEST_DATABASE_URL!) : (undefined as never);
  let server: http.Server;
  let io: ReturnType<typeof attachRealtime>['io'];
  let base: string;
  let tabA: Socket;
  let tabB: Socket;

  const once = <T>(socket: Socket, event: string, timeoutMs = 3000) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no "${event}" within ${timeoutMs}ms`)), timeoutMs);
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

  const open = (name: string) =>
    new Promise<Socket>((resolve) => {
      const s = connect(base, { auth: { clientName: name }, transports: ['websocket'] });
      s.on('connect', () => resolve(s));
    });

  const upload = (file: Buffer, actor: string, socketId?: string) => {
    const fd = new FormData();
    fd.append('file', new Blob([file]), 'data.csv');
    const headers: Record<string, string> = { 'x-client-name': actor };
    if (socketId) headers['x-socket-id'] = socketId;
    return fetch(`${base}/api/uploads`, { method: 'POST', body: fd, headers });
  };

  beforeAll(async () => {
    await migrate(pool);
    await truncateAll(pool);
    server = http.createServer();
    const rt = attachRealtime(server, '*');
    io = rt.io;
    const notifier = rt.notifier;
    server.on('request', createApp({ pool, notifier }));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
    tabA = await open('Tab A');
    tabB = await open('Tab B');
  });

  afterAll(async () => {
    tabA?.close();
    tabB?.close();
    await new Promise((r) => io.close(() => r(undefined)));
    await pool?.end();
  });

  it('both tabs see who is online', async () => {
    const seen = new Promise<string[]>((resolve) => {
      tabA.on('presence', (p: { users: Array<{ name: string }> }) => {
        const names = p.users.map((u) => u.name).sort();
        if (names.length === 3) resolve(names);
      });
    });
    const tabC = connect(base, { auth: { clientName: 'Tab C' }, transports: ['websocket'] });
    expect(await seen).toEqual(['Tab A', 'Tab B', 'Tab C']);
    tabA.off('presence');
    tabC.close();
  });

  it("tab B receives tab A's conflicts in under 3 seconds, and only A gets A's progress", async () => {
    expect((await upload(toCsv([rec(1), rec(2)]), 'Tab A')).status).toBe(201);

    let bGotProgress = false;
    tabB.on('upload:progress', () => (bGotProgress = true));
    const aProgress = once(tabA, 'upload:progress');
    const started = Date.now();
    const received = once<{ actor: string; conflicts: Conflict[] }>(tabB, 'conflicts:created');

    const res = await upload(toCsv([rec(1, { email: 'changed@x.co' }), rec(2)]), 'Tab A', tabA.id);
    expect(res.status).toBe(201);

    const payload = await received;
    expect(Date.now() - started).toBeLessThan(3000);
    expect(payload.actor).toBe('Tab A');
    expect(payload.conflicts).toEqual([
      expect.objectContaining({
        recordId: 1,
        changedFields: ['email'],
        existing: expect.objectContaining({ email: 'user1@example.com' }),
        incoming: expect.objectContaining({ email: 'changed@x.co' }),
      }),
    ]);
    await aProgress;
    expect(bGotProgress).toBe(false);
  });

  it("tab A sees tab B's decision in under 3 seconds", async () => {
    const list = (await (await fetch(`${base}/api/conflicts`)).json()).data as Conflict[];
    const started = Date.now();
    const updated = once<{ actor: string; conflicts: Conflict[] }>(tabA, 'conflicts:updated');
    const changed = once<{ recordIds: number[] }>(tabA, 'records:changed');

    const res = await fetch(`${base}/api/conflicts/${list[0].id}/resolve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-name': 'Tab B' },
      body: JSON.stringify({ choice: 'incoming' }),
    });
    expect(res.status).toBe(200);

    const payload = await updated;
    expect(Date.now() - started).toBeLessThan(3000);
    expect(payload).toMatchObject({ actor: 'Tab B', conflicts: [{ id: list[0].id, resolution: 'use_incoming', resolvedBy: 'Tab B' }] });
    expect((await changed).recordIds).toEqual([1]);
  });
});
