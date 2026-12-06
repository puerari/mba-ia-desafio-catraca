import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { toLocalInputValue } from '../src/app/lib/dates.js';
import { signBody } from '../src/gateway/signature.js';
import { createBrowser, SEED, textOf } from './helpers/browser.js';
import { startTestApp } from './helpers/env.js';
import { sleep, startTestGateway, TEST_WEBHOOK_SECRET, withGateway } from './helpers/gateway.js';

const DAY = 24 * 60 * 60 * 1000;
const FUTURE = toLocalInputValue(new Date(Date.now() + 30 * DAY));

const CARD = {
  approve: '4000000000000001', // aprova em 2,2–4,4 s × escala
  decline: '4000000000000002', // recusa em 2,2–4,4 s × escala
  slowApprove: '4000000000000003', // aprova em 33–37 s × escala
};

const MSG = {
  soldOut: 'Ingressos esgotados',
  invalidCard: 'Número de cartão inválido: informe os 16 dígitos.',
  received: 'Compra recebida. O status muda quando o pagamento for processado; recarregue a página.',
  empty: 'Você ainda não comprou ingressos.',
  organizer: 'Compras são feitas por contas de participante.',
  loginToBuy: 'Entre como participante para comprar',
};

const BUY_FORM_RE = /<form[^>]*action="[^"]*\/comprar"/;
const CODE_RE = /^[A-Z0-9]{8}$/;

describe('F04 compra e ingressos', () => {
  let env;
  let fast; // gateway de teste da F03 com escala pequena (2–5 s viram 2–5 ms)
  let slow; // gateway de teste com a escala do avaliador: atraso real e controlado
  let orgA;
  let participant;
  let orgAId;
  let participantId;

  const useGateway = (gateway) => {
    env.ctx.config.gatewayUrl = gateway.url;
  };
  const ticketRows = async (eventId) =>
    (await env.ctx.db.query('SELECT * FROM tickets WHERE event_id = $1 ORDER BY created_seq', [eventId])).rows;
  const ticketCount = async () => (await env.ctx.db.query('SELECT count(*) AS n FROM tickets')).rows[0].n;
  const statusOf = async (ticketId) => (await env.ctx.db.query('SELECT status FROM tickets WHERE id = $1', [ticketId])).rows[0]?.status;

  async function waitForStatus(ticketId, expected, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const status = await statusOf(ticketId);
      if (status === expected) return;
      if (Date.now() > deadline) throw new Error(`ingresso ${ticketId} esperava ${expected}, está ${status}`);
      await sleep(20);
    }
  }

  async function createEvent({ name = 'Show F04', capacity = 2, price = '100,00', publish = true } = {}) {
    const res = await orgA.postForm('/organizador/eventos', { name, startsAt: FUTURE, venue: 'Bar do Zé', capacity: String(capacity), price });
    assert.equal(res.status, 303, `criação deveria redirecionar: ${textOf(res.text)}`);
    const id = res.location.split('/').pop();
    if (publish) assert.equal((await orgA.postForm(`/organizador/eventos/${id}/publicar`)).status, 303);
    return id;
  }

  const buy = (browser, eventId, cardNumber) => browser.postForm(`/eventos/${eventId}/comprar`, { cardNumber });

  before(async () => {
    const prepare = withGateway();
    env = await startTestApp({ prepare });
    fast = prepare.gateway;
    slow = await startTestGateway({ delayScale: 1 });
    orgA = createBrowser(env.baseUrl);
    await orgA.login(SEED.orgA);
    participant = createBrowser(env.baseUrl);
    await participant.login(SEED.participant);
    const { rows } = await env.ctx.db.query('SELECT id, email FROM users');
    orgAId = rows.find((r) => r.email === SEED.orgA).id;
    participantId = rows.find((r) => r.email === SEED.participant).id;
  });
  after(async () => {
    await env.close();
    await slow.close();
  });

  test('ctx.tickets publica a interface da spec e está ligado à F02 e à F03', async () => {
    for (const fn of ['purchase', 'applyGatewayResult', 'availability', 'countOccupied', 'countsByStatus', 'getById', 'findByCodeForEvent', 'listByUser']) {
      assert.equal(typeof env.ctx.tickets[fn], 'function', `ctx.tickets.${fn}`);
    }
    assert.deepEqual({ ...env.ctx.tickets.STATUS_LABELS }, {
      pending: 'pendente',
      confirmed: 'confirmado',
      declined: 'recusado',
      cancelled: 'cancelado',
      refunded: 'estornado',
    });
    // Código único no banco (R09, C-F04-12).
    const { rows } = await env.ctx.db.query("SELECT indexdef FROM pg_indexes WHERE tablename = 'tickets' AND indexdef ILIKE '%UNIQUE%(code)%'");
    assert.equal(rows.length, 1);
  });

  test('conta nova compra pela vitrine: pendente sem esperar o gateway e listada em Meus ingressos (CX-03, R06, R09, C-F04-01)', async () => {
    useGateway(slow); // final 0003 com escala 1: o resultado só viria depois de 33 s
    const id = await createEvent({ name: 'Show Pendente', capacity: 2 });

    const newcomer = createBrowser(env.baseUrl);
    const signup = await newcomer.postForm('/cadastro', { name: 'Nova Pessoa', email: 'nova.f04@example.com', password: 'segredo123' });
    assert.equal(signup.status, 303);

    const started = performance.now();
    const res = await buy(newcomer, id, CARD.slowApprove);
    const elapsed = performance.now() - started;
    assert.equal(res.status, 303);
    assert.equal(res.location, '/meus-ingressos?msg=compra');
    assert.ok(elapsed < 1000, `a compra não espera o gateway (levou ${elapsed.toFixed(0)} ms)`);

    const [row] = await ticketRows(id);
    assert.equal(row.status, 'pending');
    assert.equal(row.channel, 'storefront');
    assert.equal(row.buyer_email, 'nova.f04@example.com');
    assert.equal(row.price_cents, 10000);
    assert.equal(row.card_last4, '0003');
    assert.match(row.code, CODE_RE);
    assert.match(row.id, /^tkt_[a-z0-9]{12}$/);

    const page = await newcomer.get('/meus-ingressos?msg=compra');
    assert.equal(page.status, 200);
    const text = textOf(page.text);
    assert.ok(text.includes(MSG.received));
    assert.ok(text.includes('Show Pendente'));
    assert.ok(text.includes('pendente'));
    assert.ok(text.includes(row.code));
    assert.match(page.text, /<th>Evento<\/th><th>Início<\/th><th>Status<\/th><th>Código<\/th>/);

    // A cobrança foi pedida depois do commit, com o id do ingresso e o preço pago.
    const deadline = Date.now() + 2000;
    while (!slow.charges.has(row.id) && Date.now() < deadline) await sleep(10);
    const charge = slow.charges.get(row.id);
    assert.ok(charge, 'cobrança pedida ao gateway');
    assert.equal(charge.amountCents, 10000);
    assert.equal(charge.cardLast4, '0003');
    assert.equal(charge.status, 'processing');
    assert.equal(await statusOf(row.id), 'pending');
  });

  test('gateway de teste em processo: final 0001 confirma; 0002 recusa e a vaga volta (CX-06, R08, C-F04-02)', async () => {
    useGateway(fast);
    const id = await createEvent({ name: 'Show Gateway', capacity: 1 });

    assert.equal((await buy(participant, id, CARD.decline)).status, 303);
    const [declined] = await ticketRows(id);
    await waitForStatus(declined.id, 'declined');
    assert.deepEqual(await env.ctx.tickets.availability(id), { capacity: 1, occupied: 0, available: 1 });

    assert.equal((await buy(participant, id, CARD.approve)).status, 303, 'a vaga liberada pela recusa pode ser comprada');
    const confirmed = (await ticketRows(id))[1];
    await waitForStatus(confirmed.id, 'confirmed');
    assert.deepEqual(await env.ctx.tickets.availability(id), { capacity: 1, occupied: 1, available: 0 });

    const page = textOf((await participant.get('/meus-ingressos')).text);
    assert.ok(page.includes('confirmado'));
    assert.ok(page.includes('recusado'));
    assert.ok(page.includes(confirmed.code) && page.includes(declined.code));
  });

  test('pendente ocupa vaga: esgotado na página e compra 409 até a recusa liberar (R05, R06, R07, C-F04-03)', async () => {
    useGateway(slow); // final 0002 com escala 1: recusa em 2,2–4,4 s, tempo de sobra para conferir
    const id = await createEvent({ name: 'Show Lotação Um', capacity: 1 });

    const before = await participant.get(`/eventos/${id}`);
    assert.match(before.text, BUY_FORM_RE);
    assert.ok(textOf(before.text).includes('Vagas disponíveis: 1'));

    assert.equal((await buy(participant, id, CARD.decline)).status, 303);
    const [pending] = await ticketRows(id);
    assert.equal(pending.status, 'pending');

    const page = await participant.get(`/eventos/${id}`);
    assert.equal(page.status, 200);
    assert.ok(textOf(page.text).includes(MSG.soldOut));
    assert.match(page.text, /<p class="sold-out">Ingressos esgotados<\/p>/);
    assert.doesNotMatch(page.text, BUY_FORM_RE);
    // Visitante também vê esgotado (não o convite para entrar).
    const anon = await fetch(`${env.baseUrl}/eventos/${id}`).then((r) => r.text());
    assert.ok(textOf(anon).includes(MSG.soldOut));
    assert.ok(!textOf(anon).includes(MSG.loginToBuy));

    const again = await buy(participant, id, CARD.approve);
    assert.equal(again.status, 409);
    assert.ok(textOf(again.text).includes(MSG.soldOut));
    assert.doesNotMatch(again.text, BUY_FORM_RE);
    assert.equal((await ticketRows(id)).length, 1);
    assert.equal(await statusOf(pending.id), 'pending', 'continua pendente: a resposta ainda não chegou');

    await waitForStatus(pending.id, 'declined', 6000);
    const freed = await participant.get(`/eventos/${id}`);
    assert.match(freed.text, BUY_FORM_RE);
    assert.ok(!textOf(freed.text).includes(MSG.soldOut));
  });

  test('esgotado com confirmado: página sem formulário e compra 409 (R07, C-F04-04)', async () => {
    useGateway(fast);
    const id = await createEvent({ name: 'Show Confirmado', capacity: 1 });
    assert.equal((await buy(participant, id, CARD.approve)).status, 303);
    await waitForStatus((await ticketRows(id))[0].id, 'confirmed');

    const page = await participant.get(`/eventos/${id}`);
    assert.ok(textOf(page.text).includes(MSG.soldOut));
    assert.doesNotMatch(page.text, BUY_FORM_RE);
    const res = await buy(participant, id, CARD.approve);
    assert.equal(res.status, 409);
    assert.ok(textOf(res.text).includes(MSG.soldOut));
    assert.equal((await ticketRows(id)).length, 1);
  });

  test('cartão inválido → 422 sem criar ingresso (CA-F04-07, C-F04-09)', async () => {
    useGateway(fast);
    const id = await createEvent({ name: 'Show Cartão', capacity: 1 });
    const before = await ticketCount();
    for (const cardNumber of ['123', '40000000000000011', '', '400000000000000a', '4000 0000 0000 0001']) {
      const res = await buy(participant, id, cardNumber);
      assert.equal(res.status, 422, `cartão ${JSON.stringify(cardNumber)}`);
      assert.ok(textOf(res.text).includes(MSG.invalidCard));
      assert.match(res.text, BUY_FORM_RE, 'o formulário continua na página');
    }
    const noField = await participant.postForm(`/eventos/${id}/comprar`, {});
    assert.equal(noField.status, 422);
    assert.equal(await ticketCount(), before);
    assert.equal((await env.ctx.tickets.availability(id)).available, 1);

    // Serviço: invalid_request vem antes de tudo e não toca no banco (nem no evento).
    const svc = env.ctx.tickets;
    const base = { eventId: id, channel: 'partner', buyerEmail: 'parceiro@example.com', cardNumber: CARD.approve };
    assert.deepEqual(await svc.purchase({ ...base, cardNumber: '123' }), { ok: false, error: 'invalid_request' });
    assert.deepEqual(await svc.purchase({ ...base, buyerEmail: 'sem-arroba' }), { ok: false, error: 'invalid_request' });
    assert.deepEqual(await svc.purchase({ ...base, cardNumber: 4000000000000001 }), { ok: false, error: 'invalid_request' });
    assert.deepEqual(await svc.purchase({ ...base, eventId: 'evt_inexistente', cardNumber: '1' }), { ok: false, error: 'invalid_request' });
    assert.equal(await ticketCount(), before);
  });

  test('só evento publicado vende: rascunho, cancelado e inexistente (CX-04, R02, CA-F04-08, C-F04-10)', async () => {
    useGateway(fast);
    const draft = await createEvent({ name: 'Show Rascunho', publish: false });
    const cancelled = await createEvent({ name: 'Show Cancelado' });
    await env.ctx.db.query("UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [cancelled]);
    const before = await ticketCount();

    const draftPage = await participant.get(`/eventos/${draft}`);
    assert.equal(draftPage.status, 404);
    assert.doesNotMatch(draftPage.text, BUY_FORM_RE);
    assert.doesNotMatch(draftPage.text, /Show Rascunho/);

    for (const id of [draft, cancelled, 'evt_inexistente']) {
      const res = await buy(participant, id, CARD.approve);
      assert.equal(res.status, 404, `compra em ${id}`);
      assert.doesNotMatch(res.text, /Show Rascunho|Show Cancelado/);
      // Cartão inválido em evento fora de venda também não mostra a página do evento.
      assert.equal((await buy(participant, id, '123')).status, 404);
      const result = await env.ctx.tickets.purchase({ eventId: id, channel: 'partner', buyerEmail: 'p@example.com', cardNumber: CARD.approve });
      assert.deepEqual(result, { ok: false, error: 'event_not_available' });
    }
    assert.equal(await ticketCount(), before);
    assert.equal((await env.ctx.tickets.availability(cancelled)).available, 0, 'cancelado tem zero vagas (R05)');
    assert.equal(await env.ctx.tickets.availability('evt_inexistente'), null);
  });

  test('preço vigente na compra e lotação contra ocupadas reais (CX-05, R03, R12, C-F04-07, C-F04-08)', async () => {
    const id = await createEvent({ name: 'Show Preço', capacity: 3, price: '100,00' });
    useGateway(fast);
    assert.equal((await buy(participant, id, CARD.approve)).status, 303);
    await waitForStatus((await ticketRows(id))[0].id, 'confirmed');

    const edit = (fields) =>
      orgA.postForm(`/organizador/eventos/${id}/editar`, { name: 'Show Preço', startsAt: FUTURE, venue: 'Bar do Zé', capacity: '3', price: '100,00', ...fields });
    assert.equal((await edit({ price: '150,00' })).status, 303);

    useGateway(slow); // segunda compra fica pendente: uma confirmada + uma pendente
    assert.equal((await buy(participant, id, CARD.slowApprove)).status, 303);
    const rows = await ticketRows(id);
    assert.deepEqual(rows.map((r) => r.price_cents), [10000, 15000]);
    assert.deepEqual(rows.map((r) => r.status), ['confirmed', 'pending']);

    const below = await edit({ capacity: '1', price: '150,00' });
    assert.equal(below.status, 422);
    assert.ok(textOf(below.text).includes('A lotação não pode ficar menor que as vagas ocupadas (2).'));
    assert.equal((await edit({ capacity: '2', price: '150,00' })).status, 303, 'igual às ocupadas é aceito');
    assert.equal((await edit({ capacity: '3', price: '150,00' })).status, 303);
    assert.equal((await edit({ capacity: '4', price: '150,00' })).status, 303);
    assert.deepEqual(await env.ctx.tickets.availability(id), { capacity: 4, occupied: 2, available: 2 });
    // O preço dos ingressos anteriores não muda.
    assert.deepEqual((await ticketRows(id)).map((r) => r.price_cents), [10000, 15000]);
  });

  test('resultado do gateway só muda ingresso pendente; idempotente (R08, R11)', async () => {
    useGateway(slow);
    const id = await createEvent({ name: 'Show Idempotente', capacity: 3 });
    for (let i = 0; i < 3; i += 1) assert.equal((await buy(participant, id, CARD.slowApprove)).status, 303);
    const [a, b, c] = await ticketRows(id);
    const svc = env.ctx.tickets;

    // Pendente → confirmado; repetir não muda nada.
    assert.equal((await svc.applyGatewayResult({ chargeId: a.id, result: 'approved' })).changed, true);
    assert.equal(await statusOf(a.id), 'confirmed');
    assert.equal((await svc.applyGatewayResult({ chargeId: a.id, result: 'approved' })).changed, false);
    assert.equal((await svc.applyGatewayResult({ chargeId: a.id, result: 'declined' })).changed, false);
    assert.equal(await statusOf(a.id), 'confirmed');

    // Já recusado não vira confirmado.
    await svc.applyGatewayResult({ chargeId: b.id, result: 'declined' });
    await svc.applyGatewayResult({ chargeId: b.id, result: 'approved' });
    assert.equal(await statusOf(b.id), 'declined');

    // Saiu de pendente por outro caminho (como o cancelamento da F07): webhook tardio não muda.
    await env.ctx.db.query("UPDATE tickets SET status = 'cancelled' WHERE id = $1 AND status = 'pending'", [c.id]);
    const body = JSON.stringify({ chargeId: c.id, result: 'approved', decidedAt: new Date().toISOString() });
    const res = await fetch(`${env.baseUrl}/internal/gateway/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gateway-signature': signBody(body, TEST_WEBHOOK_SECRET) },
      body,
    });
    assert.equal(res.status, 200);
    assert.equal(await statusOf(c.id), 'cancelled');

    // chargeId desconhecido: nada a fazer, sem erro.
    assert.equal((await svc.applyGatewayResult({ chargeId: 'tkt_desconhecido', result: 'approved' })).changed, false);
    assert.deepEqual(await svc.countsByStatus(id), { pending: 0, confirmed: 1, declined: 1, cancelled: 1, refunded: 0 });
  });

  test('visitante vai ao login e organizador recebe 403; a seção muda por perfil (CX-03, C-F04-11)', async () => {
    const id = await createEvent({ name: 'Show Perfis', capacity: 2 });
    const before = await ticketCount();

    const visitor = createBrowser(env.baseUrl);
    const anon = await visitor.postForm(`/eventos/${id}/comprar`, { cardNumber: CARD.approve });
    assert.equal(anon.status, 303);
    assert.equal(anon.location, `/entrar?next=${encodeURIComponent(`/eventos/${id}/comprar`)}`);
    const anonPage = await visitor.get(`/eventos/${id}`);
    assert.ok(textOf(anonPage.text).includes(MSG.loginToBuy));
    assert.ok(anonPage.text.includes(`href="/entrar?next=${encodeURIComponent(`/eventos/${id}`)}"`));
    assert.doesNotMatch(anonPage.text, BUY_FORM_RE);

    const org = await buy(orgA, id, CARD.approve);
    assert.equal(org.status, 403);
    const orgPage = await orgA.get(`/eventos/${id}`);
    assert.ok(textOf(orgPage.text).includes(MSG.organizer));
    assert.doesNotMatch(orgPage.text, BUY_FORM_RE);
    assert.equal((await orgA.get('/meus-ingressos')).status, 403);
    assert.equal((await visitor.get('/meus-ingressos')).status, 303);

    const partPage = await participant.get(`/eventos/${id}`);
    const text = textOf(partPage.text);
    assert.ok(text.includes('Vagas disponíveis: 2'));
    assert.ok(text.includes('R$ 100,00'));
    assert.ok(text.includes('Número do cartão (16 dígitos)'));
    assert.match(partPage.text, /name="cardNumber"/);

    // GET em …/comprar (ex.: volta do login) leva à página do evento.
    const back = await participant.get(`/eventos/${id}/comprar`);
    assert.equal(back.status, 303);
    assert.equal(back.location, `/eventos/${id}`);
    assert.equal(await ticketCount(), before);
  });

  test('consultas: getById, findByCodeForEvent, listByUser, countsByStatus e Meus ingressos vazio (R09)', async () => {
    useGateway(slow);
    const fresh = createBrowser(env.baseUrl);
    await fresh.postForm('/cadastro', { name: 'Sem Ingressos', email: 'vazio.f04@example.com', password: 'segredo123' });
    const empty = await fresh.get('/meus-ingressos');
    assert.equal(empty.status, 200);
    assert.ok(textOf(empty.text).includes(MSG.empty));
    assert.ok(!textOf(empty.text).includes(MSG.received), 'sem ?msg=compra não há aviso');

    const first = await createEvent({ name: 'Show Consulta 1' });
    const second = await createEvent({ name: 'Show Consulta 2' });
    assert.equal((await buy(fresh, first, CARD.slowApprove)).status, 303);
    assert.equal((await buy(fresh, second, CARD.slowApprove)).status, 303);
    const [t1] = await ticketRows(first);
    const [t2] = await ticketRows(second);

    const ticket = await env.ctx.tickets.getById(t1.id);
    assert.deepEqual(Object.keys(ticket).sort(), ['buyerEmail', 'channel', 'checkedIn', 'checkedInAt', 'code', 'createdAt', 'eventId', 'id', 'priceCents', 'status', 'userId'].sort());
    assert.equal(ticket.eventId, first);
    assert.equal(ticket.code, t1.code);
    assert.equal(ticket.status, 'pending');
    assert.equal(ticket.channel, 'storefront');
    assert.equal(ticket.buyerEmail, 'vazio.f04@example.com');
    assert.equal(ticket.priceCents, 10000);
    assert.equal(ticket.checkedIn, false);
    assert.equal(ticket.checkedInAt, null);
    assert.ok(ticket.createdAt instanceof Date);
    assert.equal(await env.ctx.tickets.getById('tkt_naoexiste'), null);

    assert.equal((await env.ctx.tickets.findByCodeForEvent(first, `  ${t1.code.toLowerCase()} `)).id, t1.id);
    assert.equal(await env.ctx.tickets.findByCodeForEvent(second, t1.code), null, 'código de outro evento');
    assert.equal(await env.ctx.tickets.findByCodeForEvent(first, ''), null);

    const list = await env.ctx.tickets.listByUser(ticket.userId);
    assert.deepEqual(list.map((t) => t.id), [t2.id, t1.id], 'mais recentes primeiro');
    assert.equal(list[0].eventName, 'Show Consulta 2');
    assert.ok(list[0].eventStartsAt instanceof Date);

    // Cada participante só vê os próprios ingressos.
    const others = await env.ctx.tickets.listByUser(participantId);
    assert.ok(others.every((t) => t.userId === participantId));
    const page = textOf((await participant.get('/meus-ingressos')).text);
    assert.ok(!page.includes(t1.code) && !page.includes(t2.code));

    assert.deepEqual(await env.ctx.tickets.countsByStatus(first), { pending: 1, confirmed: 0, declined: 0, cancelled: 0, refunded: 0 });
    const client = await env.ctx.db.pool.connect();
    try {
      assert.equal(await env.ctx.tickets.countOccupied(client, first), 1);
      assert.deepEqual(await env.ctx.tickets.availability(first, client), { capacity: 2, occupied: 1, available: 1 });
    } finally {
      client.release();
    }

    // Códigos: formato e unicidade (C-F04-12).
    const { rows } = await env.ctx.db.query('SELECT count(*) AS n, count(DISTINCT code) AS d, bool_and(code ~ \'^[A-Z0-9]{8}$\') AS ok FROM tickets');
    assert.equal(rows[0].n, rows[0].d);
    assert.equal(rows[0].ok, true);
    // O número inteiro do cartão nunca é gravado.
    const cards = await env.ctx.db.query('SELECT DISTINCT length(card_last4) AS l FROM tickets');
    assert.deepEqual(cards.rows, [{ l: 4 }]);
    assert.ok(orgAId);
  });
});
