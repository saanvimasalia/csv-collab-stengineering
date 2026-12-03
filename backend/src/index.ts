import http from 'node:http';
import { createApp } from './app';
import { config } from './config';
import { createPool } from './db/pool';
import { migrate } from './db/schema';
import { attachRealtime } from './realtime/socket';

async function waitForDatabase(pool: ReturnType<typeof createPool>, attempts = 30): Promise<void> {
  for (let i = 1; i <= attempts; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (i === attempts) throw err;
      console.log(`Waiting for database (${i}/${attempts})…`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

async function main() {
  const pool = createPool(config.databaseUrl);
  await waitForDatabase(pool);
  await migrate(pool);

  const server = http.createServer();
  const { io, notifier } = attachRealtime(server, config.corsOrigin);
  server.on('request', createApp({ pool, notifier }));

  server.listen(config.port, () => console.log(`API listening on :${config.port}`));

  const shutdown = () => {
    console.log('Shutting down…');
    io.close();
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
