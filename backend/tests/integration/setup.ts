import type { Pool } from 'pg';
import request from 'supertest';
import { createApp } from '../../src/app';
import { createPool } from '../../src/db/pool';
import { migrate, truncateAll } from '../../src/db/schema';
import { RecordingNotifier } from '../../src/realtime/notifier';
import { TEST_DATABASE_URL } from '../helpers';

export interface TestContext {
  pool: Pool;
  notifier: RecordingNotifier;
  app: ReturnType<typeof createApp>;
  upload: (file: Buffer, opts?: { actor?: string; filename?: string; socketId?: string }) => request.Test;
  resolve: (conflictId: number, choice: string, actor?: string) => request.Test;
  reset: () => Promise<void>;
}

export async function createTestContext(opts: { maxUploadBytes?: number } = {}): Promise<TestContext> {
  const pool = createPool(TEST_DATABASE_URL!);
  await migrate(pool);
  const notifier = new RecordingNotifier();
  const app = createApp({ pool, notifier, maxUploadBytes: opts.maxUploadBytes, ingestChunkSize: 100 });

  return {
    pool,
    notifier,
    app,
    upload: (file, o = {}) => {
      const req = request(app).post('/api/uploads').set('x-client-name', o.actor ?? 'Tester');
      if (o.socketId) req.set('x-socket-id', o.socketId).set('x-upload-token', 'tok-1');
      return req.attach('file', file, o.filename ?? 'data.csv');
    },
    resolve: (conflictId, choice, actor = 'Tester') =>
      request(app)
        .post(`/api/conflicts/${conflictId}/resolve`)
        .set('x-client-name', actor)
        .send({ choice }),
    reset: async () => {
      await truncateAll(pool);
      notifier.clear();
    },
  };
}
