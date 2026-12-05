import { pathToFileURL } from 'node:url';
import { newId } from './lib/ids.js';
import { hashPassword } from './lib/password.js';

// Contas da seed (credenciais também no README). Organizadores só existem por aqui.
export const SEED_ACCOUNTS = [
  { name: 'Ana Organizadora', email: 'organizador.a@catraca.dev', password: 'catraca123', role: 'organizer', label: 'Organizador A' },
  { name: 'Bruno Organizador', email: 'organizador.b@catraca.dev', password: 'catraca123', role: 'organizer', label: 'Organizador B' },
  { name: 'Paula Participante', email: 'participante@catraca.dev', password: 'catraca123', role: 'participant', label: 'Participante' },
];

// Idempotente: ON CONFLICT (email) DO NOTHING. Rodar de novo não falha nem duplica,
// e não sobrescreve uma conta que já exista.
export async function runSeed(db, { log = () => {} } = {}) {
  let created = 0;
  for (const account of SEED_ACCOUNTS) {
    const { rowCount } = await db.query(
      `INSERT INTO users(id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO NOTHING`,
      [newId('usr'), account.name, account.email, await hashPassword(account.password), account.role],
    );
    created += rowCount;
  }
  log(`seed concluída: ${created} conta(s) criada(s), ${SEED_ACCOUNTS.length - created} já existia(m)`);
  return { created };
}

// Execução direta: `node src/app/seed.js` (usado por scripts/seed.sh dentro do container).
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { loadConfig } = await import('../config.js');
  const { createDb } = await import('./db.js');
  const { migrate } = await import('./migrate.js');
  const config = loadConfig();
  const db = createDb({ databaseUrl: config.databaseUrl, max: 2 });
  try {
    await migrate(db, { log: console.log });
    await runSeed(db, { log: console.log });
  } finally {
    await db.close();
  }
}
