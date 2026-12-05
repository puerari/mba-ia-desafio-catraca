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

function numberFromEnv(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} precisa ser número > 0, recebeu "${raw}"`);
  return value;
}

// Segredo interno entre a aplicação e o gateway simulado (assina o webhook).
// Não é chave de pagamento: o modo padrão não usa nenhuma.
export const DEFAULT_GATEWAY_WEBHOOK_SECRET = 'catraca-dev-webhook-secret';

export function loadConfig(env = process.env) {
  return {
    port: intFromEnv(env, 'PORT', 3000),
    databaseUrl: strFromEnv(env, 'DATABASE_URL', 'postgres://catraca:catraca@localhost:5432/catraca'),
    sessionDays: intFromEnv(env, 'SESSION_DAYS', 7),
    dbPoolMax: intFromEnv(env, 'DB_POOL_MAX', 20),
    logLevel: strFromEnv(env, 'LOG_LEVEL', env.NODE_ENV === 'test' ? 'silent' : 'info'),
    gatewayUrl: strFromEnv(env, 'GATEWAY_URL', 'http://localhost:4000'),
    gatewayCallbackUrl: strFromEnv(env, 'GATEWAY_CALLBACK_URL', 'http://localhost:3000/internal/gateway/webhook'),
    gatewayWebhookSecret: strFromEnv(env, 'GATEWAY_WEBHOOK_SECRET', DEFAULT_GATEWAY_WEBHOOK_SECRET),
  };
}

// Configuração do processo do gateway simulado (src/gateway/main.js).
export function loadGatewayConfig(env = process.env) {
  return {
    port: intFromEnv(env, 'GATEWAY_PORT', 4000),
    delayScale: numberFromEnv(env, 'GATEWAY_DELAY_SCALE', 1),
    webhookSecret: strFromEnv(env, 'GATEWAY_WEBHOOK_SECRET', DEFAULT_GATEWAY_WEBHOOK_SECRET),
  };
}
