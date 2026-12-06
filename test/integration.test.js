import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { toLocalInputValue } from '../src/app/lib/dates.js';
import { createBrowser, SEED, textOf } from './helpers/browser.js';
import { startTestApp } from './helpers/env.js';
import { sleep, withGateway } from './helpers/gateway.js';

// CI-01 — Compras pela API contam na lotação, no painel, no check-in e no cancelamento
// como as da vitrine (R05, R10, R11, R12). Tudo pelo HTTP de verdade, no mesmo evento,
// com todas as features registradas (F01 a F07) e o gateway simulado em processo.

const DAY = 24 * 60 * 60 * 1000;
const FUTURE = toLocalInputValue(new Date(Date.now() + 30 * DAY));
const KEY = 'catraca-parceiro-2026';

const CARD = {
  approve: '4000000000000001', // 100–225 ms com escala 0,05
  decline: '4000000000000002',
  slowApprove: '4000000000000003', // 1,55–1,95 s com escala 0,05
};

function dashboardOf(htmlText) {
  const out = {};
  for (const m of htmlText.matchAll(/data-metric="([a-z]+)">([^<]*)</g)) out[m[1]] = m[2];
  return out;
}

function checkinResult(htmlText) {
  const found = [...htmlText.matchAll(/<p [^>]*id="checkin-result"[^>]*>([^<]*)<\/p>/g)].map((m) => m[1]);
  assert.equal(found.length, 1, `esperava um #checkin-result, achei ${found.length}`);
  return found[0];
}

describe('CI-01 integração: vitrine e API no mesmo evento, da compra ao cancelamento', () => {
  let env;
  let gateway;
  let orgA;
  let participant;
  let visitor;

  async function api(method, path, json) {
    const headers = { 'X-Api-Key': KEY };
    let body;
    if (json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(json);
    }
    const res = await fetch(env.baseUrl + path, { method, headers, body });
    const text = await res.text();
    return { status: res.status, text, data: text ? JSON.parse(text) : undefined };
  }

  const buyApi = (eventId, cardNumber) =>
    api('POST', `/api/partner/events/${eventId}/purchases`, { buyerEmail: 'parceiro@example.com', cardNumber });
  const apiStatus = async (ticketId) => (await api('GET', `/api/partner/tickets/${ticketId}`)).data;
  const apiListed = async (eventId) => (await api('GET', '/api/partner/events')).data.find((e) => e.id === eventId);

  async function waitForApiStatus(ticketId, expected, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const t = await apiStatus(ticketId);
      if (t.status === expected) return t;
      if (Date.now() > deadline) throw new Error(`ingresso ${ticketId} esperava ${expected}, está ${t.status}`);
      await sleep(10);
    }
  }

  async function waitForWebhook(chargeId, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const charge = gateway.charges.get(chargeId);
      if (charge?.status === 'delivered') return charge;
      if (Date.now() > deadline) throw new Error(`webhook de ${chargeId} não chegou`);
      await sleep(20);
    }
  }

  async function createPublished(name, capacity, price) {
    const res = await orgA.postForm('/organizador/eventos', { name, startsAt: FUTURE, venue: 'Bar do Zé', capacity: String(capacity), price });
    assert.equal(res.status, 303, textOf(res.text));
    const id = res.location.split('/').pop();
    assert.equal((await orgA.postForm(`/organizador/eventos/${id}/publicar`)).status, 303);
    return id;
  }

  // Compra pela vitrine; devolve { id, code } do ingresso criado.
  async function buyStorefront(eventId, cardNumber) {
    const lastSeq = (await env.ctx.db.query('SELECT coalesce(max(created_seq), 0) AS s FROM tickets')).rows[0].s;
    const res = await participant.postForm(`/eventos/${eventId}/comprar`, { cardNumber });
    assert.equal(res.status, 303, textOf(res.text));
    assert.equal(res.location, '/meus-ingressos?msg=compra');
    const { rows } = await env.ctx.db.query('SELECT id, code FROM tickets WHERE event_id = $1 AND created_seq > $2', [eventId, lastSeq]);
    assert.equal(rows.length, 1);
    return rows[0];
  }

  const dashboard = async (eventId) => dashboardOf((await orgA.get(`/organizador/eventos/${eventId}`)).text);
  async function checkin(eventId, code) {
    const res = await orgA.postForm(`/organizador/eventos/${eventId}/checkin`, { code });
    assert.equal(res.status, 200);
    return checkinResult(res.text);
  }

  before(async () => {
    const prepare = withGateway({ delayScale: 0.05 });
    env = await startTestApp({ prepare });
    gateway = prepare.gateway;
    orgA = createBrowser(env.baseUrl);
    await orgA.login(SEED.orgA);
    participant = createBrowser(env.baseUrl);
    await participant.login(SEED.participant);
    visitor = createBrowser(env.baseUrl);
  });
  after(async () => {
    await env.close();
  });

  test('C-F07-09: 1 compra pela vitrine e 1 pela API (0001) → check-in do ingresso da API, painel, cancelamento', async () => {
    const id = await createPublished('Show CI-01 Básico', 3, '10,00');
    const store = await buyStorefront(id, CARD.approve);
    const viaApi = await buyApi(id, CARD.approve);
    assert.equal(viaApi.status, 202, viaApi.text);
    await waitForApiStatus(store.id, 'confirmed'); // a consulta da API enxerga o ingresso da vitrine
    await waitForApiStatus(viaApi.data.ticketId, 'confirmed');

    assert.equal(await checkin(id, viaApi.data.code), 'Entrada liberada');
    assert.deepEqual(await dashboard(id), {
      confirmed: '2',
      pending: '0',
      checkins: '1',
      available: '1',
      revenue: 'R$ 20,00',
      refunded: '0',
    });
    assert.equal((await apiStatus(viaApi.data.ticketId)).checkedIn, true);

    const res = await orgA.postForm(`/organizador/eventos/${id}/cancelar`);
    assert.equal(res.status, 200);
    assert.ok(textOf(res.text).includes('Evento cancelado. 2 ingresso(s) estornado(s) e 0 cancelado(s).'));
    assert.deepEqual(dashboardOf(res.text), {
      confirmed: '0',
      pending: '0',
      checkins: '0',
      available: '0',
      revenue: 'R$ 0,00',
      refunded: '2',
    });
    assert.equal((await apiStatus(store.id)).status, 'refunded');
    assert.equal((await apiStatus(viaApi.data.ticketId)).status, 'refunded');
  });

  test('lotação, preço vigente, recusa, check-in, painel e cancelamento com vitrine e API disputando as mesmas vagas', async () => {
    const id = await createPublished('Show CI-01 Completo', 4, '100,00');
    assert.equal((await apiListed(id)).availableSeats, 4);

    // 1) Vitrine e API confirmadas a R$ 100,00.
    const s1 = await buyStorefront(id, CARD.approve);
    const a1 = (await buyApi(id, CARD.approve)).data;
    await waitForApiStatus(s1.id, 'confirmed');
    await waitForApiStatus(a1.ticketId, 'confirmed');

    // 2) Recusado pela API: libera a vaga (R08) e não conta em nada.
    const declined = (await buyApi(id, CARD.decline)).data;
    await waitForApiStatus(declined.ticketId, 'declined');
    assert.equal((await apiListed(id)).availableSeats, 2);

    // 3) Preço muda para R$ 150,00 (R03): vale só para as compras seguintes.
    const edit = await orgA.postForm(`/organizador/eventos/${id}/editar`, {
      name: 'Show CI-01 Completo',
      startsAt: FUTURE,
      venue: 'Bar do Zé',
      capacity: '4',
      price: '150,00',
    });
    assert.equal(edit.status, 303);

    // 4) Uma confirmada pela vitrine e uma pendente (lenta) pela API ocupam as 2 vagas restantes.
    const s2 = await buyStorefront(id, CARD.approve);
    await waitForApiStatus(s2.id, 'confirmed');
    const a2 = (await buyApi(id, CARD.slowApprove)).data;
    assert.equal(a2.status, 'pending');

    // 5) Lotada para os dois canais (R07), contando a pendente da API.
    assert.equal((await apiListed(id)).availableSeats, 0);
    const soldOutApi = await buyApi(id, CARD.approve);
    assert.equal(soldOutApi.status, 409);
    assert.deepEqual(soldOutApi.data, { error: 'sold_out' });
    const soldOutStore = await participant.postForm(`/eventos/${id}/comprar`, { cardNumber: CARD.approve });
    assert.equal(soldOutStore.status, 409);
    assert.ok(textOf(soldOutStore.text).includes('Ingressos esgotados'));
    // A lotação não pode baixar para menos que as ocupadas (4: 3 confirmadas + 1 pendente da API).
    const shrink = await orgA.postForm(`/organizador/eventos/${id}/editar`, {
      name: 'Show CI-01 Completo',
      startsAt: FUTURE,
      venue: 'Bar do Zé',
      capacity: '3',
      price: '150,00',
    });
    assert.equal(shrink.status, 422);
    assert.ok(textOf(shrink.text).includes('A lotação não pode ficar menor que as vagas ocupadas (4).'));

    // 6) Check-in: ingresso da API e da vitrine liberam; pendente da API não; recusado não.
    assert.equal(await checkin(id, a1.code), 'Entrada liberada');
    assert.equal(await checkin(id, s1.code), 'Entrada liberada');
    assert.equal(await checkin(id, a1.code), 'Ingresso já utilizado');
    assert.equal(await checkin(id, a2.code), 'Ingresso não confirmado');
    assert.equal(await checkin(id, declined.code), 'Ingresso não confirmado');

    // 7) Painel: receita pelo preço pago em cada compra (100 + 100 + 150), dos dois canais.
    assert.deepEqual(await dashboard(id), {
      confirmed: '3',
      pending: '1',
      checkins: '2',
      available: '0',
      revenue: 'R$ 350,00',
      refunded: '0',
    });

    // 8) Cancelamento: 3 confirmadas → estornadas, 1 pendente → cancelada, recusada intacta.
    const res = await orgA.postForm(`/organizador/eventos/${id}/cancelar`);
    assert.equal(res.status, 200);
    assert.ok(textOf(res.text).includes('Evento cancelado. 3 ingresso(s) estornado(s) e 1 cancelado(s).'));
    const zero = { confirmed: '0', pending: '0', checkins: '0', available: '0', revenue: 'R$ 0,00', refunded: '3' };
    assert.deepEqual(dashboardOf(res.text), zero);
    for (const t of [s1, s2]) assert.equal((await apiStatus(t.id)).status, 'refunded');
    assert.equal((await apiStatus(a1.ticketId)).status, 'refunded');
    assert.equal((await apiStatus(a2.ticketId)).status, 'cancelled');
    assert.equal((await apiStatus(declined.ticketId)).status, 'declined');

    // 9) Depois: some da vitrine e da API, ninguém compra, check-in diz "Evento cancelado".
    assert.equal(await apiListed(id), undefined);
    assert.ok(!(await visitor.get('/')).text.includes(id));
    assert.equal((await visitor.get(`/eventos/${id}`)).status, 404);
    const after1 = await buyApi(id, CARD.approve);
    assert.equal(after1.status, 404);
    assert.deepEqual(after1.data, { error: 'event_not_available' });
    assert.equal((await participant.postForm(`/eventos/${id}/comprar`, { cardNumber: CARD.approve })).status, 404);
    for (const code of [a1.code, s2.code, a2.code]) assert.equal(await checkin(id, code), 'Evento cancelado');
    assert.equal(await checkin(id, 'ZZZZZZZZ'), 'Ingresso inválido para este evento');

    // 10) A aprovação tardia da pendente da API chega e não muda nada; o painel fica igual.
    const charge = await waitForWebhook(a2.ticketId);
    assert.equal(charge.result, 'approved');
    assert.equal((await apiStatus(a2.ticketId)).status, 'cancelled');
    assert.deepEqual(await dashboard(id), zero);

    // "Meus ingressos" do participante mostra os estornos da vitrine.
    const mine = await participant.get('/meus-ingressos');
    for (const t of [s1, s2]) {
      assert.match(mine.text, new RegExp(`<td>estornado</td>\\s*<td><code>${t.code}</code>`));
    }
  });
});
