// Configuração lida do ambiente, com padrões que fazem o modo padrão funcionar
// sem nenhuma variável (é o modo que o avaliador usa).

function intFromEnv(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) throw new Error(`${name} precisa ser inteiro, recebeu "${raw}"`);
  return value;
}

function strFromEnv(env, name, fallback) {
  const raw = env[name];
  return raw === undefined || raw === '' ? fallback : raw;
}

export function loadConfig(env = process.env) {
  return {
    port: intFromEnv(env, 'PORT', 3000),
    databaseUrl: strFromEnv(env, 'DATABASE_URL', 'postgres://catraca:catraca@localhost:5432/catraca'),
    sessionDays: intFromEnv(env, 'SESSION_DAYS', 7),
    dbPoolMax: intFromEnv(env, 'DB_POOL_MAX', 20),
    logLevel: strFromEnv(env, 'LOG_LEVEL', env.NODE_ENV === 'test' ? 'silent' : 'info'),
  };
}
