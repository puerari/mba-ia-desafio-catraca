import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { toLocalInputValue } from '../src/app/lib/dates.js';
import { createBrowser, SEED, textOf } from './helpers/browser.js';
import { startTestApp } from './helpers/env.js';
import { sleep, startTestGateway, withGateway } from './helpers/gateway.js';

// F05 — API de parceiros: contrato fixo do brief (CA-F05-01 a 06), cross-feature com a
// F02 (CX-07) e a F04 (CX-08), e a lotação sob 30 compras simultâneas pela API (R07).

const DAY = 24 * 60 * 60 * 1000;
const FUTURE = toLocalInputValue(new Date(Date.now() + 30 * DAY)); // "AAAA-MM-DDTHH:MM", fuso do produto
const KEY = 'catraca-parceiro-2026';
const CODE_RE = /^[A-Z0-9]{8}$/;

const CARD = {
  approve: '4000000000000001',
  decline: '4000000000000002',
};

const EVENT_KEYS = ['availableSeats', 'id', 'name', 'priceCents', 'startsAt'];
const PURCHASE_KEYS = ['code', 'status', 'ticketId'];
const TICKET_KEYS = ['checkedIn', 'code', 'eventId', 'status', 'ticketId'];

const CAPACITY = 5;
const ATTEMPTS = 30;
const ROUNDS = 5;

const sortedKeys = (obj) => Object.keys(obj).sort();
const tally = (values) => values.reduce((acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }), {});

describe('F05 API de parceiros', () => {
  let env;
  let orgA;
  let participant;
  let seq = 0;

  // Chamada à API. key: undefined → chave certa; null → sem cabeçalho; string → essa chave.
  async function api(method, path, { key, json, body, contentType } = {}) {
    const headers = {};
    if (key === undefined) headers['X-Api-Key'] = KEY;
    else if (key !== null) headers['X-Api-Key'] = key;
    let payload;
    if (json !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(json);
    } else if (body !== undefined) {
      payload = body;
      if (contentType !== null) headers['content-type'] = contentType ?? 'application/json';
    }
    const res = await fetch(env.baseUrl + path, { method, headers, body: payload });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
    return { status: res.status, contentType: res.headers.get('content-type'), text, data };
  }

  const listEvents = () => api('GET', '/api/partner/events');
  const buyApi = (eventId, { buyerEmail = 'parceiro@example.com', cardNumber = CARD.approve, ...opts } = {}) =>
    api('POST', `/api/partner/events/${eventId}/purchases`, { json: { buyerEmail, cardNumber }, ...opts });
  const getTicket = (ticketId, opts) => api('GET', `/api/partner/tickets/${ticketId}`, opts);

  async function listed(eventId) {
    const res = await listEvents();
    assert.equal(res.status, 200);
    return res.data.find((e) => e.id === eventId);
  }

  // Evento criado e publicado pela F02 (formulário do organizador A).
  async function createEvent({ name, capacity = 2, price = '100,00', publish = true } = {}) {
    seq += 1;
    const res = await orgA.postForm('/organizador/eventos', {
      name: name ?? `Show F05 ${seq}`,
      startsAt: FUTURE,
      venue: 'Bar do Zé',
      capacity: String(capacity),
      price,
    });
    assert.equal(res.status, 303, `criação deveria redirecionar: ${textOf(res.text)}`);
    const id = res.location.split('/').pop();
    if (publish) assert.equal((await orgA.postForm(`/organizador/eventos/${id}/publicar`)).status, 303);
    return id;
  }

  async function cancelInDb(eventId) {
    await env.ctx.db.query("UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [eventId]);
  }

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

  function assertError(res, status, error, label = '') {
    assert.equal(res.status, status, `${label} status (${res.text})`);
    assert.deepEqual(res.data, { error }, `${label} corpo`);
    assert.match(res.contentType ?? '', /application\/json/, `${label} content-type`);
  }

  before(async () => {
    env = await startTestApp({ prepare: withGateway() });
    orgA = createBrowser(env.baseUrl);
    await orgA.login(SEED.orgA);
    participant = createBrowser(env.baseUrl);
    await participant.login(SEED.participant);
  });
  after(async () => {
    await env.close();
  });

  test('a chave vem de PARTNER_API_KEY, com o padrão documentado', async () => {
    const { loadConfig } = await import('../src/config.js');
    assert.equal(loadConfig({}).partnerApiKey, KEY);
    assert.equal(loadConfig({ PARTNER_API_KEY: 'outra' }).partnerApiKey, 'outra');
    assert.equal(env.ctx.config.partnerApiKey, KEY);
  });

  test('401 unauthorized nas três rotas, sem chave e com chave errada, antes de qualquer outra verificação (CA-F05-05, C-F05-06)', async () => {
    const eventId = await createEvent({ capacity: 1 });
    const { data } = await buyApi(eventId);
    const ticketId = data.ticketId;
    const draftId = await createEvent({ publish: false });

    // (Espaço nas pontas não serve de caso: o HTTP apara o valor do cabeçalho.)
    for (const key of [null, 'errada', '', KEY.toUpperCase(), `${KEY}x`, KEY.slice(0, -1)]) {
      const label = `chave ${JSON.stringify(key)}`;
      assertError(await api('GET', '/api/partner/events', { key }), 401, 'unauthorized', `${label} listagem`);
      assertError(await getTicket(ticketId, { key }), 401, 'unauthorized', `${label} ingresso existente`);
      assertError(await getTicket('tkt_nao_existe', { key }), 401, 'unauthorized', `${label} ingresso inexistente`);
      // Compra: corpo válido, inválido e malformado; evento à venda, esgotado, rascunho e inexistente.
      assertError(await buyApi(eventId, { key }), 401, 'unauthorized', `${label} compra esgotada`);
      assertError(await buyApi(draftId, { key }), 401, 'unauthorized', `${label} compra rascunho`);
      assertError(await buyApi('evt_nao_existe', { key, cardNumber: '123' }), 401, 'unauthorized', `${label} corpo inválido`);
      assertError(await api('POST', `/api/partner/events/${eventId}/purchases`, { key, body: '{' }), 401, 'unauthorized', `${label} JSON malformado`);
      assertError(
        await api('POST', `/api/partner/events/${eventId}/purchases`, { key, body: `{"buyerEmail":"${'a'.repeat(20000)}"}` }),
        401,
        'unauthorized',
        `${label} corpo grande demais`,
      );
      assertError(
        await api('POST', `/api/partner/events/${eventId}/purchases`, {
          key,
          body: `cardNumber=${'1'.repeat(30000)}`,
          contentType: 'application/x-www-form-urlencoded',
        }),
        401,
        'unauthorized',
        `${label} formulário grande demais`,
      );
      assertError(
        await api('POST', `/api/partner/events/${eventId}/purchases`, { key, body: 'a=1', contentType: 'application/x-www-form-urlencoded; charset=nada' }),
        401,
        'unauthorized',
        `${label} charset inválido`,
      );
      assertError(await api('GET', '/api/partner/rota-que-nao-existe', { key }), 401, 'unauthorized', `${label} rota desconhecida`);
    }
    // Nada foi comprado pelas tentativas sem chave.
    const { rows } = await env.ctx.db.query('SELECT count(*) AS n FROM tickets WHERE event_id = $1', [eventId]);
    assert.equal(rows[0].n, 1);
    // Com a chave certa, rota desconhecida dentro da API → 404 JSON genérico.
    assertError(await api('GET', '/api/partner/rota-que-nao-existe'), 404, 'not_found');
  });

  test('listagem só com publicados, formato exato, priceCents da F02 e startsAt com fuso (CA-F05-01, CX-07, C-F05-01)', async () => {
    const id = await createEvent({ name: 'Show Listagem', capacity: 2, price: '100,00', publish: false });
    assert.equal(await listed(id), undefined, 'rascunho não aparece');

    assert.equal((await orgA.postForm(`/organizador/eventos/${id}/publicar`)).status, 303);
    const res = await listEvents();
    assert.equal(res.status, 200);
    assert.match(res.contentType, /application\/json/);
    assert.ok(Array.isArray(res.data));
    for (const item of res.data) assert.deepEqual(sortedKeys(item), EVENT_KEYS);
    const item = res.data.find((e) => e.id === id);
    assert.deepEqual(item, {
      id,
      name: 'Show Listagem',
      startsAt: `${FUTURE}:00-03:00`,
      priceCents: 10000,
      availableSeats: 2,
    });
    assert.match(item.startsAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00$/);
    assert.equal(new Date(item.startsAt).getTime(), new Date(`${FUTURE}:00-03:00`).getTime());

    // Preço em centavos com fração e lotação maior.
    const other = await createEvent({ name: 'Show Centavos', capacity: 7, price: '35,90' });
    assert.deepEqual(await listed(other), { id: other, name: 'Show Centavos', startsAt: `${FUTURE}:00-03:00`, priceCents: 3590, availableSeats: 7 });

    // Cancelado sai da listagem (R02). A listagem é exatamente o conjunto dos publicados
    // (seed incluída): nenhum rascunho nem cancelado.
    await cancelInDb(other);
    assert.equal(await listed(other), undefined, 'cancelado não aparece');
    const all = await listEvents();
    const { rows: published } = await env.ctx.db.query("SELECT id FROM events WHERE status = 'published'");
    assert.deepEqual(all.data.map((e) => e.id).sort(), published.map((r) => r.id).sort());
  });

  test('compra 202 pendente com formato exato e consulta do ingresso (CA-F05-02, CA-F05-04, C-F05-02, C-F05-03)', async () => {
    const eventId = await createEvent({ capacity: 3, price: '42,00' });
    const res = await buyApi(eventId, { buyerEmail: 't2@example.com', cardNumber: CARD.approve });
    assert.equal(res.status, 202, res.text);
    assert.match(res.contentType, /application\/json/);
    assert.deepEqual(sortedKeys(res.data), PURCHASE_KEYS);
    assert.equal(res.data.status, 'pending');
    assert.match(res.data.code, CODE_RE);
    assert.equal(typeof res.data.ticketId, 'string');

    const { rows } = await env.ctx.db.query('SELECT * FROM tickets WHERE id = $1', [res.data.ticketId]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].event_id, eventId);
    assert.equal(rows[0].code, res.data.code);
    assert.equal(rows[0].channel, 'partner');
    assert.equal(rows[0].user_id, null);
    assert.equal(rows[0].buyer_email, 't2@example.com');
    assert.equal(rows[0].price_cents, 4200);

    // Consulta logo depois: formato exato. O status é o do banco no momento da consulta.
    const t = await getTicket(res.data.ticketId);
    assert.equal(t.status, 200);
    assert.deepEqual(sortedKeys(t.data), TICKET_KEYS);
    assert.equal(t.data.ticketId, res.data.ticketId);
    assert.equal(t.data.code, res.data.code);
    assert.equal(t.data.eventId, eventId);
    assert.equal(t.data.checkedIn, false);
    assert.ok(['pending', 'confirmed'].includes(t.data.status));

    // O resultado do gateway (aprovado) aparece na consulta; check-in vira checkedIn: true.
    await waitForStatus(res.data.ticketId, 'confirmed');
    assert.deepEqual((await getTicket(res.data.ticketId)).data, {
      ticketId: res.data.ticketId,
      code: res.data.code,
      eventId,
      status: 'confirmed',
      checkedIn: false,
    });
    await env.ctx.db.query('UPDATE tickets SET checked_in_at = now() WHERE id = $1', [res.data.ticketId]);
    assert.equal((await getTicket(res.data.ticketId)).data.checkedIn, true);
  });

  test('compra recusada pelo gateway libera a vaga na listagem (R05, R08)', async () => {
    const eventId = await createEvent({ capacity: 1 });
    // Gateway com escala 0,05 (recusa em 110–220 ms): com o padrão de 0,001 (2,2–4,4 ms) o
    // webhook podia chegar antes da listagem e o teste via a vaga já liberada.
    const slower = await startTestGateway({ delayScale: 0.05 });
    const fastUrl = env.ctx.config.gatewayUrl;
    env.ctx.config.gatewayUrl = slower.url;
    try {
      const res = await buyApi(eventId, { cardNumber: CARD.decline });
      assert.equal(res.status, 202);
      assert.equal((await listed(eventId)).availableSeats, 0);
      await waitForStatus(res.data.ticketId, 'declined');
      assert.equal((await getTicket(res.data.ticketId)).data.status, 'declined');
      assert.equal((await listed(eventId)).availableSeats, 1);
    } finally {
      env.ctx.config.gatewayUrl = fastUrl;
      await slower.close();
    }
  });

  test('ordem dos erros da compra: 422 → 404 → 409 (CA-F05-03, C-F05-07)', async () => {
    const onSale = await createEvent({ capacity: 1 });
    const draft = await createEvent({ publish: false });
    const cancelled = await createEvent({ capacity: 5 });
    await cancelInDb(cancelled);
    const full = await createEvent({ capacity: 1 });
    assert.equal((await buyApi(full)).status, 202);
    const path = (id) => `/api/partner/events/${id}/purchases`;
    const invalid = 'invalid_request';

    // (a) corpo inválido em evento inexistente, rascunho, cancelado e esgotado → 422 (corpo vem antes).
    for (const id of ['evt_nao_existe', draft, cancelled, full]) {
      assertError(await api('POST', path(id), { json: { buyerEmail: 'x', cardNumber: '123' } }), 422, invalid, `(a) ${id}`);
      assertError(await api('POST', path(id), { body: '{' }), 422, invalid, `(a) malformado ${id}`);
    }

    // (b), (c) e os demais corpos inválidos em evento à venda → 422.
    const badBodies = [
      ['cardNumber curto', { json: { buyerEmail: 'ok@example.com', cardNumber: '123' } }],
      ['cardNumber com 17 dígitos', { json: { buyerEmail: 'ok@example.com', cardNumber: '40000000000000011' } }],
      ['cardNumber com letras', { json: { buyerEmail: 'ok@example.com', cardNumber: '400000000000000a' } }],
      ['cardNumber com espaços', { json: { buyerEmail: 'ok@example.com', cardNumber: '4000 0000 0000 0001' } }],
      ['cardNumber número', { json: { buyerEmail: 'ok@example.com', cardNumber: 4000000000000001 } }],
      ['sem cardNumber', { json: { buyerEmail: 'ok@example.com' } }],
      ['sem buyerEmail', { json: { cardNumber: CARD.approve } }],
      ['buyerEmail mal formado', { json: { buyerEmail: 'sem-arroba', cardNumber: CARD.approve } }],
      ['buyerEmail com espaço', { json: { buyerEmail: 'a b@example.com', cardNumber: CARD.approve } }],
      ['buyerEmail não string', { json: { buyerEmail: ['ok@example.com'], cardNumber: CARD.approve } }],
      ['buyerEmail null', { json: { buyerEmail: null, cardNumber: CARD.approve } }],
      ['objeto vazio', { json: {} }],
      ['array', { json: [{ buyerEmail: 'ok@example.com', cardNumber: CARD.approve }] }],
      ['string JSON', { body: '"texto"' }],
      ['número JSON', { body: '42' }],
      ['null JSON', { body: 'null' }],
      ['JSON malformado', { body: '{' }],
      ['JSON truncado', { body: '{"buyerEmail":"ok@example.com","cardNumber":"4000' }],
      ['corpo vazio', { body: '' }],
      ['corpo grande demais', { body: JSON.stringify({ buyerEmail: 'ok@example.com', cardNumber: CARD.approve, pad: 'x'.repeat(20000) }) }],
      ['sem content-type', { body: JSON.stringify({ buyerEmail: 'ok@example.com', cardNumber: CARD.approve }), contentType: null }],
      ['formulário', { body: `buyerEmail=ok%40example.com&cardNumber=${CARD.approve}`, contentType: 'application/x-www-form-urlencoded' }],
      ['charset inválido', { body: '{}', contentType: 'application/json; charset=nada' }],
    ];
    for (const [label, opts] of badBodies) {
      assertError(await api('POST', path(onSale), opts), 422, invalid, `(b/c) ${label}`);
    }

    // (d) corpo válido em rascunho, inexistente e cancelado → 404.
    for (const id of [draft, 'evt_nao_existe', cancelled]) {
      assertError(await buyApi(id), 404, 'event_not_available', `(d) ${id}`);
    }

    // (e) corpo válido em evento esgotado → 409.
    assertError(await buyApi(full), 409, 'sold_out', '(e)');

    // Nenhum erro criou ingresso; o evento à venda continua com a vaga livre.
    const { rows } = await env.ctx.db.query('SELECT event_id, count(*) AS n FROM tickets WHERE event_id = ANY($1) GROUP BY event_id', [
      [onSale, draft, cancelled, full],
    ]);
    assert.deepEqual(rows.map((r) => [r.event_id, r.n]), [[full, 1]]);
    assert.equal((await listed(onSale)).availableSeats, 1);
    // O corpo válido no evento à venda continua funcionando.
    assert.equal((await buyApi(onSale)).status, 202);
  });

  test('ingresso inexistente → 404 ticket_not_found (CA-F05-04, C-F05-08)', async () => {
    assertError(await getTicket('tkt_nao_existe'), 404, 'ticket_not_found');
    assertError(await getTicket('qualquer-coisa'), 404, 'ticket_not_found');
    assertError(await getTicket(encodeURIComponent("' OR 1=1 --")), 404, 'ticket_not_found');
  });

  test('compra pela API ocupa vaga como a da vitrine e esgota a página pública (CX-08, R05, R07, C-F05-04)', async () => {
    const eventId = await createEvent({ name: 'Show Esgota API', capacity: 2 });
    assert.equal((await listed(eventId)).availableSeats, 2);
    let page = await participant.get(`/eventos/${eventId}`);
    assert.match(page.text, /<form[^>]*action="[^"]*\/comprar"/);

    assert.equal((await buyApi(eventId, { cardNumber: CARD.approve })).status, 202);
    assert.equal((await listed(eventId)).availableSeats, 1);
    assert.ok(textOf((await participant.get(`/eventos/${eventId}`)).text).includes('Vagas disponíveis: 1'));

    assert.equal((await buyApi(eventId, { cardNumber: CARD.approve })).status, 202);
    assert.equal((await listed(eventId)).availableSeats, 0);

    page = await participant.get(`/eventos/${eventId}`);
    assert.equal(page.status, 200);
    assert.ok(textOf(page.text).includes('Ingressos esgotados'));
    assert.doesNotMatch(page.text, /<form[^>]*action="[^"]*\/comprar"/);

    // A vitrine também recusa (409) e a API responde sold_out.
    const storefront = await participant.postForm(`/eventos/${eventId}/comprar`, { cardNumber: CARD.approve });
    assert.equal(storefront.status, 409);
    assert.ok(textOf(storefront.text).includes('Ingressos esgotados'));
    assertError(await buyApi(eventId, { cardNumber: CARD.approve }), 409, 'sold_out');
    assert.equal((await listed(eventId)).availableSeats, 0);
  });

  test('compra pela vitrine também conta na API (CX-08, R05)', async () => {
    const eventId = await createEvent({ capacity: 1 });
    const res = await participant.postForm(`/eventos/${eventId}/comprar`, { cardNumber: CARD.approve });
    assert.equal(res.status, 303);
    assert.equal((await listed(eventId)).availableSeats, 0);
    assertError(await buyApi(eventId), 409, 'sold_out');
  });

  test('ingresso comprado na vitrine é consultável pela API (CX-08, R09, C-F05-05)', async () => {
    const eventId = await createEvent({ capacity: 2 });
    const res = await participant.postForm(`/eventos/${eventId}/comprar`, { cardNumber: CARD.approve });
    assert.equal(res.status, 303);
    const { rows } = await env.ctx.db.query("SELECT id, code FROM tickets WHERE event_id = $1 AND channel = 'storefront'", [eventId]);
    assert.equal(rows.length, 1);
    const [{ id, code }] = rows;

    await waitForStatus(id, 'confirmed');
    const t = await getTicket(id);
    assert.equal(t.status, 200);
    assert.deepEqual(t.data, { ticketId: id, code, eventId, status: 'confirmed', checkedIn: false });

    // O mesmo ingresso aparece em "Meus ingressos" com o mesmo código.
    assert.ok(textOf((await participant.get('/meus-ingressos')).text).includes(code));
  });

  test(`concorrência: ${ATTEMPTS} POSTs simultâneos pela API em lotação ${CAPACITY}, ${ROUNDS} rodadas com eventos novos (CA-F05-06, C-F05-09, C-F05-10)`, async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const eventId = await createEvent({ name: `Rajada API ${round}`, capacity: CAPACITY });
      const responses = await Promise.all(
        Array.from({ length: ATTEMPTS }, (_, i) => buyApi(eventId, { buyerEmail: `carga${round}-${i}@example.com`, cardNumber: CARD.approve })),
      );
      const outcome = tally(responses.map((r) => r.status));
      assert.deepEqual(outcome, { 202: CAPACITY, 409: ATTEMPTS - CAPACITY }, `rodada ${round}: ${JSON.stringify(outcome)}`);

      const accepted = responses.filter((r) => r.status === 202);
      for (const r of accepted) {
        assert.deepEqual(sortedKeys(r.data), PURCHASE_KEYS);
        assert.equal(r.data.status, 'pending');
        assert.match(r.data.code, CODE_RE);
      }
      assert.equal(new Set(accepted.map((r) => r.data.ticketId)).size, CAPACITY, 'ticketIds distintos');
      assert.equal(new Set(accepted.map((r) => r.data.code)).size, CAPACITY, 'códigos distintos');
      for (const r of responses.filter((x) => x.status === 409)) assert.deepEqual(r.data, { error: 'sold_out' });

      const { rows } = await env.ctx.db.query(
        `SELECT count(*) AS total,
                count(*) FILTER (WHERE status IN ('pending', 'confirmed')) AS occupied,
                count(*) FILTER (WHERE channel = 'partner') AS partner
           FROM tickets WHERE event_id = $1`,
        [eventId],
      );
      assert.deepEqual(rows[0], { total: CAPACITY, occupied: CAPACITY, partner: CAPACITY }, `rodada ${round}: banco`);
      assert.equal((await listed(eventId)).availableSeats, 0, `rodada ${round}: listagem`);
    }
  });
});
