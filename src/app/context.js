import { createDb } from './db.js';

function createLogger(level) {
  const silent = level === 'silent';
  return {
    info: (...args) => {
      if (!silent) console.log(new Date().toISOString(), ...args);
    },
    error: (...args) => {
      if (!silent) console.error(new Date().toISOString(), ...args);
    },
  };
}

// ctx é o ponto de encontro das features: a F01 cria config, db e log; cada feature
// seguinte publica aqui os serviços que provê (ctx.events, ctx.gateway, ctx.tickets, …).
export function createContext(config, overrides = {}) {
  const db = overrides.db ?? createDb({ databaseUrl: config.databaseUrl, max: config.dbPoolMax });
  return {
    config,
    db,
    log: overrides.log ?? createLogger(config.logLevel),
  };
}
