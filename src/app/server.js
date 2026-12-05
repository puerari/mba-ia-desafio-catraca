import { loadConfig } from '../config.js';
import { createApp, startFeatures } from './app.js';
import { createContext } from './context.js';
import { migrate } from './migrate.js';
import { runSeed } from './seed.js';

// Ordem de subida: migrações → seed → features → HTTP. O healthcheck só responde
// depois disso, então "saudável" significa "com a seed carregada".
const config = loadConfig();
const ctx = createContext(config);

await migrate(ctx.db, { log: (msg) => ctx.log.info(msg) });
await runSeed(ctx.db, { log: (msg) => ctx.log.info(msg) });

const app = createApp(ctx);
const stopFeatures = await startFeatures(ctx);
const server = app.listen(config.port, () => {
  ctx.log.info(`Catraca ouvindo na porta ${config.port}`);
});

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  ctx.log.info(`${signal} recebido, encerrando`);
  server.close();
  await stopFeatures();
  await ctx.db.close();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
