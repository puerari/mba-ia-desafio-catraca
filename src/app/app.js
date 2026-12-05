import express from 'express';
import defaultFeatures from './features/index.js';
import { createAuth, createSessionStore } from './http/auth.js';
import { createErrorHandler, notFoundHandler } from './http/errors.js';
import { createSlots } from './http/slots.js';

// Monta a aplicação: middlewares comuns, cada feature na ordem das waves, 404 e erros.
// O corpo JSON NÃO é lido globalmente: a API de parceiros precisa checar a chave antes
// de olhar o corpo (401 vem antes de 422), então cada feature que recebe JSON o lê na própria rota.
export function createApp(ctx, { features = defaultFeatures } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));

  app.get('/health', async (_req, res) => {
    await ctx.db.query('SELECT 1');
    res.json({ status: 'ok' });
  });

  ctx.auth = createAuth(createSessionStore(ctx.db, { days: ctx.config.sessionDays }));
  ctx.ui = createSlots();
  app.use(ctx.auth.loadUser);

  for (const feature of features) {
    feature.register({ app, ctx });
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(ctx.log));
  return app;
}

// Ganchos opcionais de inicialização (ex.: tarefas de fundo). Devolve a função que os encerra.
export async function startFeatures(ctx, { features = defaultFeatures } = {}) {
  const stops = [];
  for (const feature of features) {
    if (typeof feature.start === 'function') {
      const stop = await feature.start({ ctx });
      if (typeof stop === 'function') stops.push(stop);
    }
  }
  return async () => {
    for (const stop of stops.reverse()) await stop();
  };
}
