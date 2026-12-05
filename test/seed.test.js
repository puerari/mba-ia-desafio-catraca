import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createDb } from '../src/app/db.js';
import { migrate } from '../src/app/migrate.js';
import { runSeed, SEED_ACCOUNTS } from '../src/app/seed.js';
import { resetDatabase, testConfig } from './helpers/env.js';

describe('F01 seed e migrações', () => {
  let db;
  before(async () => {
    db = createDb({ databaseUrl: testConfig().databaseUrl, max: 4 });
    await resetDatabase(db);
  });
  after(async () => {
    await db.close();
  });

  test('seed cria dois organizadores e um participante (CA-F01-04)', async () => {
    const first = await runSeed(db);
    assert.equal(first.created, 3);
    const { rows } = await db.query('SELECT email, role FROM users ORDER BY email');
    assert.deepEqual(
      rows,
      SEED_ACCOUNTS.map((a) => ({ email: a.email, role: a.role })).sort((x, y) => x.email.localeCompare(y.email)),
    );
    assert.equal(rows.filter((r) => r.role === 'organizer').length, 2);
    assert.equal(rows.filter((r) => r.role === 'participant').length, 1);
  });

  test('seed roda de novo sem erro e sem duplicar (CA-F01-04)', async () => {
    const second = await runSeed(db);
    const third = await runSeed(db);
    assert.equal(second.created, 0);
    assert.equal(third.created, 0);
    const { rows } = await db.query('SELECT count(*) AS n FROM users');
    assert.equal(rows[0].n, 3);
  });

  test('migrações já aplicadas não rodam de novo', async () => {
    const again = await migrate(db);
    assert.deepEqual(again, []);
  });

  test('migrações concorrentes não colidem (advisory lock)', async () => {
    await db.query('DROP SCHEMA public CASCADE');
    await db.query('CREATE SCHEMA public');
    const results = await Promise.all([migrate(db), migrate(db), migrate(db)]);
    // Só a primeira instância aplica; as outras encontram tudo aplicado.
    assert.equal(results.filter((r) => r.length > 0).length, 1);
    await runSeed(db);
  });
});
