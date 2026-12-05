import http from 'node:http';
import { createApp, startFeatures } from '../../src/app/app.js';
import { createContext } from '../../src/app/context.js';
import { migrate } from '../../src/app/migrate.js';
import { runSeed } from '../../src/app/seed.js';
import { loadConfig } from '../../src/config.js';

export function testConfig(overrides = {}) {
  return { ...loadConfig({ ...process.env, NODE_ENV: 'test' }), ...overrides };
}

// Banco de teste do zero: derruba o schema public, recria e aplica todas as migrações.
export async function resetDatabase(db) {
  await db.query('DROP SCHEMA public CASCADE');
  await db.query('CREATE SCHEMA public');
  await migrate(db);
}

// Sobe a aplicação inteira numa porta efêmera, com banco limpo e seed.
// prepare({ ctx, baseUrl }) roda antes de createApp e já conhece o endereço final
// (útil para quem precisa de URL de callback, como o gateway da F03).
export async function startTestApp({ config = {}, seed = true, features, prepare } = {}) {
  const ctx = createContext(testConfig(config));
  await resetDatabase(ctx.db);
  if (seed) await runSeed(ctx.db);

  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const cleanups = [];
  if (prepare) {
    const cleanup = await prepare({ ctx, baseUrl });
    if (typeof cleanup === 'function') cleanups.push(cleanup);
  }
  const options = features ? { features } : undefined;
  const app = createApp(ctx, options);
  server.on('request', app);
  const stopFeatures = await startFeatures(ctx, options);

  return {
    baseUrl,
    ctx,
    server,
    async close() {
      await stopFeatures();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      for (const cleanup of cleanups.reverse()) await cleanup();
      await ctx.db.close();
    },
  };
}
