import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { toLocalInputValue } from '../src/app/lib/dates.js';
import { createBrowser, SEED, textOf } from './helpers/browser.js';
import { startTestApp } from './helpers/env.js';
import { sleep, startTestGateway, withGateway } from './helpers/gateway.js';

const DAY = 24 * 60 * 60 * 1000;
const FUTURE = toLocalInputValue(new Date(Date.now() + 30 * DAY));

const CARD = {
  approve: '4000000000000001', // aprova em 2,2–4,4 s × escala
  decline: '4000000000000002', // recusa em 2,2–4,4 s × escala
  slowDecline: '4000000000000004', // recusa em 33–37 s × escala: fica pendente durante o teste
};

// Textos exatos de R10, na ordem da spec.
const MSG = {
  invalid: 'Ingresso inválido para este evento',
  cancelled: 'Evento cancelado',
  notConfirmed: 'Ingresso não confirmado',
  used: 'Ingresso já utilizado',
  allowed: 'Entrada liberada',
};

const DASHBOARD_LABELS = ['Confirmados', 'Pendentes', 'Check-ins', 'Vagas disponíveis', 'Receita', 'Estornados'];
const DASHBOARD_METRICS = ['confirmed', 'pending', 'checkins', 'available', 'revenue', 'refunded'];

const RESULT_RE = /<p [^>]*id="checkin-result"[^>]*>([^<]*)<\/p>/g;

// Mensagem de check-in da página (exatamente uma por resposta).
function checkinResult(htmlText) {
  const found = [...htmlText.matchAll(RESULT_RE)].map((m) => m[1]);
  assert.equal(found.length, 1, `esperava um #checkin-result, achei ${found.length}`);
  return found[0];
}

// { confirmed: '2', ..., revenue: 'R$ 250,00' } a partir das células data-metric.
function dashboardOf(htmlText) {
  const out = {};
  for (const m of htmlText.matchAll(/data-metric="([a-z]+)">([^<]*)</g)) out[m[1]] = m[2];
  return out;
}

describe('F06 check-in e painel', () => {
  let env;
  let slow; // gateway com a escala do avaliador: 0004 fica pendente por mais de 30 s
  let orgA;
  let orgB;
  let participant;

  const useFast = () => {
    env.ctx.config.gatewayUrl = env.fastGatewayUrl;
  };
  const useSlow = () => {
    env.ctx.config.gatewayUrl = slow.url;
  };

  const ticketById = async (id) => (await env.ctx.db.query('SELECT * FROM tickets WHERE id = $1', [id])).rows[0];

  async function waitForStatus(ticketId, expected, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const row = await ticketById(ticketId);
      if (row?.status === expected) return row;
      if (Date.now() > deadline) throw new Error(`ingresso ${ticketId} esperava ${expected}, está ${row?.status}`);
      await sleep(20);
    }
  }

  async function createEvent({ name = 'Show F06', capacity = 3, price = '100,00', publish = true, browser = orgA } = {}) {
    const res = await browser.postForm('/organizador/eventos', { name, startsAt: FUTURE, venue: 'Bar do Zé', capacity: String(capacity), price });
    assert.equal(res.status, 303, `criação deveria redirecionar: ${textOf(res.text)}`);
    const id = res.location.split('/').pop();
    if (publish) assert.equal((await browser.postForm(`/organizador/eventos/${id}/publicar`)).status, 303);
    return id;
  }

  // Compra pela vitrine (participante da seed) e devolve a linha do ingresso criado.
  async function buy(eventId, cardNumber, { waitFor } = {}) {
    if (cardNumber === CARD.slowDecline) useSlow();
    else useFast();
    const lastSeq = (await env.ctx.db.query('SELECT coalesce(max(created_seq), 0) AS s FROM tickets')).rows[0].s;
    const res = await participant.postForm(`/eventos/${eventId}/comprar`, { cardNumber });
    assert.equal(res.status, 303, `compra deveria redirecionar: ${textOf(res.text)}`);
    const { rows } = await env.ctx.db.query('SELECT * FROM tickets WHERE event_id = $1 AND created_seq > $2', [eventId, lastSeq]);
    assert.equal(rows.length, 1);
    return waitFor ? waitForStatus(rows[0].id, waitFor) : rows[0];
  }

  const checkin = (browser, eventId, code) => browser.postForm(`/organizador/eventos/${eventId}/checkin`, { code });

  async function checkinMessage(eventId, code) {
    const res = await checkin(orgA, eventId, code);
    assert.equal(res.status, 200);
    return checkinResult(res.text);
  }

  async function dashboardPage(eventId) {
    const res = await orgA.get(`/organizador/eventos/${eventId}`);
    assert.equal(res.status, 200);
    return dashboardOf(res.text);
  }

  before(async () => {
    const prepare = withGateway();
    env = await startTestApp({ prepare });
    env.fastGatewayUrl = prepare.gateway.url;
    slow = await startTestGateway({ delayScale: 1 });
    orgA = createBrowser(env.baseUrl);
    await orgA.login(SEED.orgA);
    orgB = createBrowser(env.baseUrl);
    await orgB.login(SEED.orgB);
    participant = createBrowser(env.baseUrl);
    await participant.login(SEED.participant);
  });
  after(async () => {
    await env.close();
    await slow.close();
  });

  test('ctx.checkin e ctx.dashboard publicam a interface da spec', () => {
    assert.equal(typeof env.ctx.checkin.check, 'function');
    assert.equal(typeof env.ctx.dashboard.forEvent, 'function');
  });

  test('página de gestão do dono tem o painel (seis linhas na ordem) e o formulário de check-in (C-F06-01, CX-09)', async () => {
    const id = await createEvent({ name: 'Show Seções' });
    const res = await orgA.get(`/organizador/eventos/${id}`);
    assert.equal(res.status, 200);

    const rows = [...res.text.matchAll(/<tr><th>([^<]+)<\/th><td data-metric="([a-z]+)">([^<]*)<\/td><\/tr>/g)];
    assert.deepEqual(rows.map((m) => m[1]), DASHBOARD_LABELS);
    assert.deepEqual(rows.map((m) => m[2]), DASHBOARD_METRICS);
    assert.deepEqual(dashboardOf(res.text), {
      confirmed: '0',
      pending: '0',
      checkins: '0',
      available: '3',
      revenue: 'R$ 0,00',
      refunded: '0',
    });

    assert.match(res.text, new RegExp(`<form method="post" action="/organizador/eventos/${id}/checkin"`));
    assert.match(res.text, /<label for="checkin-code">Código do ingresso<\/label>/);
    assert.match(res.text, /<input id="checkin-code" name="code"/);
    assert.match(res.text, /<button type="submit">Validar entrada<\/button>/);
    // Sem check-in enviado, nenhuma mensagem.
    assert.doesNotMatch(res.text, /id="checkin-result"/);
    // Painel (ordem 10) antes do check-in (ordem 20).
    assert.ok(res.text.indexOf('id="painel"') < res.text.indexOf('id="checkin"'));
  });

  test('mensagens de R10 na ordem: liberada, já utilizado, não confirmado, inválido (ZZZZZZZZ e outro evento) (C-F06-02, C-F06-04)', async () => {
    const e1 = await createEvent({ name: 'Show E1', capacity: 4 });
    const c1 = await buy(e1, CARD.approve, { waitFor: 'confirmed' });
    const c2 = await buy(e1, CARD.slowDecline); // pendente por mais de 30 s
    const declined = await buy(e1, CARD.decline, { waitFor: 'declined' });
    const e2 = await createEvent({ name: 'Show E2' });
    const c3 = await buy(e2, CARD.approve, { waitFor: 'confirmed' });
    assert.equal((await ticketById(c2.id)).status, 'pending');

    assert.equal(await checkinMessage(e1, c1.code), MSG.allowed);
    assert.equal(await checkinMessage(e1, c1.code), MSG.used);
    assert.equal(await checkinMessage(e1, c2.code), MSG.notConfirmed);
    assert.equal(await checkinMessage(e1, declined.code), MSG.notConfirmed);
    assert.equal(await checkinMessage(e1, 'ZZZZZZZZ'), MSG.invalid);
    assert.equal(await checkinMessage(e1, c3.code), MSG.invalid); // código de outro evento
    assert.equal(await checkinMessage(e1, ''), MSG.invalid);

    // Só C1 foi marcado; C3 (de E2) continua liberável no próprio evento.
    assert.notEqual((await ticketById(c1.id)).checked_in_at, null);
    for (const t of [c2, declined, c3]) assert.equal((await ticketById(t.id)).checked_in_at, null, t.code);
    assert.equal(await checkinMessage(e2, c3.code), MSG.allowed);

    // O serviço devolve { message, kind, allowed }.
    const result = await env.ctx.checkin.check(e1, c1.code);
    assert.deepEqual(result, { kind: 'used', message: MSG.used, allowed: false });
  });

  test('evento cancelado: código do evento dá "Evento cancelado"; ZZZZZZZZ e outro evento seguem inválidos; o formulário continua (C-F06-03)', async () => {
    const e1 = await createEvent({ name: 'Show Cancelado', capacity: 4 });
    const confirmed = await buy(e1, CARD.approve, { waitFor: 'confirmed' });
    const used = await buy(e1, CARD.approve, { waitFor: 'confirmed' });
    const pending = await buy(e1, CARD.slowDecline);
    assert.equal(await checkinMessage(e1, used.code), MSG.allowed);
    const other = await createEvent({ name: 'Show Outro' });
    const otherTicket = await buy(other, CARD.approve, { waitFor: 'confirmed' });

    // O cancelamento é da F07: aqui ele é simulado direto no banco.
    await env.ctx.db.query("UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [e1]);

    assert.equal(await checkinMessage(e1, confirmed.code), MSG.cancelled);
    assert.equal(await checkinMessage(e1, used.code), MSG.cancelled);
    assert.equal(await checkinMessage(e1, pending.code), MSG.cancelled);
    assert.equal(await checkinMessage(e1, 'ZZZZZZZZ'), MSG.invalid);
    assert.equal(await checkinMessage(e1, otherTicket.code), MSG.invalid);
    assert.equal((await ticketById(confirmed.id)).checked_in_at, null);

    const page = await orgA.get(`/organizador/eventos/${e1}`);
    assert.equal(page.status, 200);
    assert.match(page.text, new RegExp(`action="/organizador/eventos/${e1}/checkin"`));
    assert.equal(dashboardOf(page.text).available, '0'); // R05: zero se cancelado
  });

  test('código em minúsculas e com espaços é aceito', async () => {
    const id = await createEvent({ name: 'Show Minúsculas' });
    const t = await buy(id, CARD.approve, { waitFor: 'confirmed' });
    assert.equal(await checkinMessage(id, `  ${t.code.toLowerCase()}  `), MSG.allowed);
    assert.equal(await checkinMessage(id, t.code.toLowerCase()), MSG.used);
    assert.notEqual((await ticketById(t.id)).checked_in_at, null);
  });

  test('check-in simultâneo do mesmo código libera uma vez só, pela rota e pelo serviço (C-F06-05, CA-F06-02)', async () => {
    const id = await createEvent({ name: 'Show Simultâneo' });
    const [a, b] = [await buy(id, CARD.approve, { waitFor: 'confirmed' }), await buy(id, CARD.approve, { waitFor: 'confirmed' })];

    const viaHttp = await Promise.all(Array.from({ length: 10 }, () => checkin(orgA, id, a.code)));
    const httpMessages = viaHttp.map((res) => {
      assert.equal(res.status, 200);
      return checkinResult(res.text);
    });
    assert.equal(httpMessages.filter((m) => m === MSG.allowed).length, 1, httpMessages.join(' | '));
    assert.equal(httpMessages.filter((m) => m === MSG.used).length, 9, httpMessages.join(' | '));

    const viaService = await Promise.all(Array.from({ length: 10 }, () => env.ctx.checkin.check(id, b.code)));
    assert.equal(viaService.filter((r) => r.allowed).length, 1);
    assert.ok(viaService.filter((r) => !r.allowed).every((r) => r.message === MSG.used));

    const { rows } = await env.ctx.db.query('SELECT count(*) AS n FROM tickets WHERE event_id = $1 AND checked_in_at IS NOT NULL', [id]);
    assert.equal(rows[0].n, 2);
  });

  test('painel com mistura de status e receita pelo preço pago, depois de mudança de preço (C-F06-06, C-F06-07, CX-10)', async () => {
    const id = await createEvent({ name: 'Show Painel', capacity: 3, price: '100,00' });
    const c1 = await buy(id, CARD.approve, { waitFor: 'confirmed' });
    assert.equal(c1.price_cents, 10000);

    const edit = await orgA.postForm(`/organizador/eventos/${id}/editar`, {
      name: 'Show Painel',
      startsAt: FUTURE,
      venue: 'Bar do Zé',
      capacity: '4',
      price: '150,00',
    });
    assert.equal(edit.status, 303);

    const c2 = await buy(id, CARD.approve, { waitFor: 'confirmed' });
    assert.equal(c2.price_cents, 15000);
    const pending = await buy(id, CARD.slowDecline);
    assert.equal(await checkinMessage(id, c1.code), MSG.allowed);

    assert.deepEqual(await dashboardPage(id), {
      confirmed: '2',
      pending: '1',
      checkins: '1',
      available: '1',
      revenue: 'R$ 250,00',
      refunded: '0',
    });
    assert.deepEqual(await env.ctx.dashboard.forEvent(id), {
      confirmed: 2,
      pending: 1,
      checkins: 1,
      available: 1,
      revenueCents: 25000,
      refunded: 0,
    });

    // Estorno gravado no banco (como fará a F07): sai de Confirmados e da Receita.
    await env.ctx.db.query("UPDATE tickets SET status = 'refunded' WHERE id = $1 AND status = 'confirmed'", [c2.id]);
    assert.deepEqual(await dashboardPage(id), {
      confirmed: '1',
      pending: '1',
      checkins: '1',
      available: '2',
      revenue: 'R$ 100,00',
      refunded: '1',
    });

    // Recusado e cancelado não contam em nada (nem ocupam vaga).
    await buy(id, CARD.decline, { waitFor: 'declined' });
    await env.ctx.db.query("UPDATE tickets SET status = 'cancelled' WHERE id = $1 AND status = 'pending'", [pending.id]);
    assert.deepEqual(await dashboardPage(id), {
      confirmed: '1',
      pending: '0',
      checkins: '1',
      available: '3',
      revenue: 'R$ 100,00',
      refunded: '1',
    });

    // Ingresso estornado com check-in não conta como check-in (só confirmados).
    await env.ctx.db.query("UPDATE tickets SET status = 'refunded' WHERE id = $1", [c1.id]);
    const afterRefund = await env.ctx.dashboard.forEvent(id);
    assert.equal(afterRefund.checkins, 0);
    assert.equal(afterRefund.refunded, 2);
    assert.equal(afterRefund.revenueCents, 0);
    assert.equal((await dashboardPage(id)).revenue, 'R$ 0,00');
  });

  test('ingressos de canal partner (ctx.tickets.purchase) entram no painel e no check-in (C-F06-08, CX-10)', async () => {
    const id = await createEvent({ name: 'Show Parceiro', capacity: 5, price: '80,00' });
    useFast();
    const partner = await env.ctx.tickets.purchase({ eventId: id, channel: 'partner', buyerEmail: 'parceiro@example.com', cardNumber: CARD.approve });
    assert.equal(partner.ok, true);
    assert.equal(partner.ticket.channel, 'partner');
    await waitForStatus(partner.ticket.id, 'confirmed');
    useSlow();
    const partnerPending = await env.ctx.tickets.purchase({ eventId: id, channel: 'partner', buyerEmail: 'parceiro@example.com', cardNumber: CARD.slowDecline });
    assert.equal(partnerPending.ok, true);
    const storefront = await buy(id, CARD.approve, { waitFor: 'confirmed' });

    assert.deepEqual(await dashboardPage(id), {
      confirmed: '2',
      pending: '1',
      checkins: '0',
      available: '2',
      revenue: 'R$ 160,00',
      refunded: '0',
    });

    assert.equal(await checkinMessage(id, partner.ticket.code.toLowerCase()), MSG.allowed);
    assert.equal(await checkinMessage(id, partner.ticket.code), MSG.used);
    assert.equal(await checkinMessage(id, partnerPending.ticket.code), MSG.notConfirmed);
    assert.equal(await checkinMessage(id, storefront.code), MSG.allowed);
    assert.equal((await dashboardPage(id)).checkins, '2');
  });

  test('organizador B recebe 404 sem dados no GET e no POST de check-in; o ingresso segue sem check-in (C-F06-09, CX-09, R13)', async () => {
    const id = await createEvent({ name: 'Show Secreto do A' });
    const t = await buy(id, CARD.approve, { waitFor: 'confirmed' });

    const page = await orgB.get(`/organizador/eventos/${id}`);
    const post = await checkin(orgB, id, t.code);
    for (const res of [page, post]) {
      assert.equal(res.status, 404);
      assert.ok(!res.text.includes('Show Secreto do A'));
      assert.ok(!res.text.includes('data-metric'));
      assert.ok(!res.text.includes('checkin-result'));
      assert.ok(!res.text.includes(t.code));
      for (const m of Object.values(MSG)) assert.ok(!res.text.includes(m), m);
    }
    assert.equal((await ticketById(t.id)).checked_in_at, null);

    // Evento inexistente também é 404; participante não entra na área do organizador.
    assert.equal((await checkin(orgA, 'evt_inexistente', t.code)).status, 404);
    assert.equal((await checkin(participant, id, t.code)).status, 403);
    assert.equal((await ticketById(t.id)).checked_in_at, null);

    // O dono continua liberando.
    assert.equal(await checkinMessage(id, t.code), MSG.allowed);
  });
});
