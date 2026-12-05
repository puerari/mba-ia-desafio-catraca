import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { toLocalInputValue } from '../src/app/lib/dates.js';
import { createBrowser, SEED, textOf } from './helpers/browser.js';
import { startTestApp } from './helpers/env.js';
import { withGateway } from './helpers/gateway.js';

// R07 sob concorrência (CA-F04-05, C-F04-06): a lotação nunca estoura, nem com compras
// simultâneas. Cada rodada usa um evento novo de lotação 5 e dispara 30 compras ao mesmo
// tempo; exige exatamente 5 sucessos, 25 sold_out e 5 ingressos no banco.

const CAPACITY = 5;
const ATTEMPTS = 30;
const SERVICE_ROUNDS = 10;
const HTTP_ROUNDS = 3;
const FUTURE = toLocalInputValue(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
const APPROVE_CARD = '4000000000000001'; // aprova: a vaga continua ocupada depois do resultado

describe('F04 concorrência na compra (R07)', () => {
  let env;
  let orgAId;
  let seq = 0;

  async function newPublishedEvent(label) {
    seq += 1;
    const created = await env.ctx.events.create(orgAId, {
      name: `${label} ${seq}`,
      startsAt: FUTURE,
      venue: 'Bar do Zé',
      capacity: String(CAPACITY),
      price: '50,00',
    });
    assert.equal(created.ok, true);
    const published = await env.ctx.events.publish(orgAId, created.event.id);
    assert.equal(published.ok, true);
    return created.event.id;
  }

  async function dbCounts(eventId) {
    const { rows } = await env.ctx.db.query(
      `SELECT count(*) AS total,
              count(*) FILTER (WHERE status IN ('pending', 'confirmed')) AS occupied
         FROM tickets WHERE event_id = $1`,
      [eventId],
    );
    return rows[0];
  }

  const tally = (values) => values.reduce((acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }), {});

  before(async () => {
    env = await startTestApp({ prepare: withGateway() });
    const { rows } = await env.ctx.db.query('SELECT id FROM users WHERE email = $1', [SEED.orgA]);
    orgAId = rows[0].id;
  });
  after(async () => {
    await env.close();
  });

  test(`serviço: ${ATTEMPTS} purchase() simultâneos em lotação ${CAPACITY}, ${SERVICE_ROUNDS} rodadas com eventos novos`, async () => {
    for (let round = 1; round <= SERVICE_ROUNDS; round += 1) {
      const eventId = await newPublishedEvent('Rajada serviço');
      // Vitrine e API disputam as mesmas vagas: metade de cada canal.
      const results = await Promise.all(
        Array.from({ length: ATTEMPTS }, (_, i) =>
          env.ctx.tickets.purchase({
            eventId,
            channel: i % 2 === 0 ? 'storefront' : 'partner',
            buyerEmail: `comprador${i}@example.com`,
            cardNumber: APPROVE_CARD,
          }),
        ),
      );
      const outcome = tally(results.map((r) => (r.ok ? 'ok' : r.error)));
      assert.deepEqual(outcome, { ok: CAPACITY, sold_out: ATTEMPTS - CAPACITY }, `rodada ${round}: ${JSON.stringify(outcome)}`);
      assert.ok(results.filter((r) => r.ok).every((r) => r.ticket.status === 'pending' && r.ticket.eventId === eventId));
      const counts = await dbCounts(eventId);
      assert.equal(counts.total, CAPACITY, `rodada ${round}: ingressos no banco`);
      assert.equal(counts.occupied, CAPACITY);
      const availability = await env.ctx.tickets.availability(eventId);
      assert.deepEqual(availability, { capacity: CAPACITY, occupied: CAPACITY, available: 0 });
    }
  });

  test(`HTTP: ${ATTEMPTS} POSTs simultâneos pela vitrine em lotação ${CAPACITY}, ${HTTP_ROUNDS} rodadas com eventos novos`, async () => {
    const participant = createBrowser(env.baseUrl);
    await participant.login(SEED.participant);
    for (let round = 1; round <= HTTP_ROUNDS; round += 1) {
      const eventId = await newPublishedEvent('Rajada HTTP');
      const responses = await Promise.all(
        Array.from({ length: ATTEMPTS }, () => participant.postForm(`/eventos/${eventId}/comprar`, { cardNumber: APPROVE_CARD })),
      );
      const outcome = tally(responses.map((r) => r.status));
      assert.deepEqual(outcome, { 303: CAPACITY, 409: ATTEMPTS - CAPACITY }, `rodada ${round}: ${JSON.stringify(outcome)}`);
      for (const r of responses) {
        if (r.status === 303) assert.equal(r.location, '/meus-ingressos?msg=compra');
        else assert.ok(textOf(r.text).includes('Ingressos esgotados'));
      }
      const counts = await dbCounts(eventId);
      assert.equal(counts.total, CAPACITY, `rodada ${round}: ingressos no banco`);
      assert.equal(counts.occupied, CAPACITY);
    }
  });

  test('a edição de lotação disputa a mesma trava: nunca fica abaixo das ocupadas (R03)', async () => {
    const eventId = await newPublishedEvent('Rajada edição');
    const edit = env.ctx.events.update(orgAId, eventId, { name: 'Rajada edição', startsAt: FUTURE, venue: 'Bar do Zé', capacity: '2', price: '50,00' });
    const buys = Array.from({ length: 10 }, (_, i) =>
      env.ctx.tickets.purchase({ eventId, channel: 'partner', buyerEmail: `e${i}@example.com`, cardNumber: APPROVE_CARD }),
    );
    const [edited, ...results] = await Promise.all([edit, ...buys]);
    const { rows } = await env.ctx.db.query('SELECT capacity FROM events WHERE id = $1', [eventId]);
    const counts = await dbCounts(eventId);
    assert.ok(counts.occupied <= rows[0].capacity, `ocupadas ${counts.occupied} > lotação ${rows[0].capacity}`);
    assert.equal(results.filter((r) => r.ok).length, counts.occupied);
    // Se a edição passou, ela veio antes de passar de 2 ocupadas; se não, a lotação ficou 5.
    assert.equal(rows[0].capacity, edited.ok ? 2 : CAPACITY);
  });
});
