import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { toLocalInputValue } from '../src/app/lib/dates.js';
import { createBrowser, SEED, textOf } from './helpers/browser.js';
import { startTestApp } from './helpers/env.js';
import { sleep, withGateway } from './helpers/gateway.js';

// F07 — Cancelamento de evento (R11): transições, resposta tardia do gateway, recusas,
// isolamento e os cross-feature com F02 (CX-11), F03 (CX-12), F04 (CX-13), F05 (CX-14)
// e F06 (CX-15); cancelamento concorrente com compras pela API e com webhooks.
//
// Gateway de teste com escala 0,05: 0001 aprova em 100–225 ms e 0003 aprova em
// 1,55–1,95 s. O 0003 faz o papel do "cartão lento" do Fluxo do avaliador: o
// cancelamento acontece antes da resposta e a resposta chega DEPOIS, de verdade.

const DAY = 24 * 60 * 60 * 1000;
const FUTURE = toLocalInputValue(new Date(Date.now() + 30 * DAY));
const KEY = 'catraca-parceiro-2026';
const DELAY_SCALE = 0.05;

const CARD = {
  approve: '4000000000000001',
  slowApprove: '4000000000000003',
};

const MSG = {
  cancelledNotice: 'Evento cancelado. Não pode ser editado nem republicado.',
  warning: 'O cancelamento é irreversível: confirmados serão estornados e pendentes cancelados.',
  draftHint: 'Só eventos publicados podem ser cancelados.',
  notPublished: 'Só é possível cancelar um evento publicado.',
  alreadyCancelled: 'O evento já está cancelado.',
  editCancelled: 'Evento cancelado não pode ser editado.',
  publishCancelled: 'Evento cancelado não pode ser publicado.',
  checkinCancelled: 'Evento cancelado',
  checkinAllowed: 'Entrada liberada',
};

const success = (refunded, cancelled) => `Evento cancelado. ${refunded} ingresso(s) estornado(s) e ${cancelled} cancelado(s).`;

// { confirmed: '2', ..., revenue: 'R$ 250,00' } a partir das células data-metric (F06).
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

// Ações dos formulários da página (method="post").
const formActions = (htmlText) => [...htmlText.matchAll(/<form [^>]*action="([^"]+)"/g)].map((m) => m[1]);

const ZERO_DASHBOARD = (refunded) => ({
  confirmed: '0',
  pending: '0',
  checkins: '0',
  available: '0',
  revenue: 'R$ 0,00',
  refunded: String(refunded),
});

describe('F07 cancelamento de evento', () => {
  let env;
  let gateway;
  let orgA;
  let orgB;
  let participant;
  let visitor;
  let orgAId;
  let seq = 0;

  async function api(method, path, { json } = {}) {
    const headers = { 'X-Api-Key': KEY };
    let body;
    if (json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(json);
    }
    const res = await fetch(env.baseUrl + path, { method, headers, body });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
    return { status: res.status, text, data };
  }

  const buyApi = (eventId, cardNumber = CARD.approve, buyerEmail = 'parceiro@example.com') =>
    api('POST', `/api/partner/events/${eventId}/purchases`, { json: { buyerEmail, cardNumber } });
  const apiTicket = async (ticketId) => {
    const res = await api('GET', `/api/partner/tickets/${ticketId}`);
    assert.equal(res.status, 200, res.text);
    return res.data;
  };
  const apiListed = async (eventId) => {
    const res = await api('GET', '/api/partner/events');
    assert.equal(res.status, 200);
    return res.data.find((e) => e.id === eventId);
  };

  const statusOf = async (ticketId) => (await env.ctx.db.query('SELECT status FROM tickets WHERE id = $1', [ticketId])).rows[0]?.status;

  async function waitForStatus(ticketId, expected, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const status = await statusOf(ticketId);
      if (status === expected) return;
      if (Date.now() > deadline) throw new Error(`ingresso ${ticketId} esperava ${expected}, está ${status}`);
      await sleep(10);
    }
  }

  // Espera o gateway de teste ENTREGAR o webhook da cobrança (a app respondeu 2xx: o
  // handler da F04 já rodou). Devolve a cobrança ({ result, attempts, ... }).
  async function waitForWebhook(chargeId, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const charge = gateway.charges.get(chargeId);
      if (charge?.status === 'delivered') return charge;
      if (Date.now() > deadline) throw new Error(`webhook de ${chargeId} não chegou (${charge?.status ?? 'sem cobrança'})`);
      await sleep(20);
    }
  }

  async function createEvent({ name, capacity = 5, price = '50,00', publish = true, browser = orgA } = {}) {
    seq += 1;
    const res = await browser.postForm('/organizador/eventos', {
      name: name ?? `Show F07 ${seq}`,
      startsAt: FUTURE,
      venue: 'Bar do Zé',
      capacity: String(capacity),
      price,
    });
    assert.equal(res.status, 303, `criação deveria redirecionar: ${textOf(res.text)}`);
    const id = res.location.split('/').pop();
    if (publish) assert.equal((await browser.postForm(`/organizador/eventos/${id}/publicar`)).status, 303);
    return id;
  }

  // Compra pela vitrine (participante da seed); devolve a linha do ingresso criado.
  async function buyStorefront(eventId, cardNumber = CARD.approve) {
    const lastSeq = (await env.ctx.db.query('SELECT coalesce(max(created_seq), 0) AS s FROM tickets')).rows[0].s;
    const res = await participant.postForm(`/eventos/${eventId}/comprar`, { cardNumber });
    assert.equal(res.status, 303, `compra deveria redirecionar: ${textOf(res.text)}`);
    const { rows } = await env.ctx.db.query('SELECT * FROM tickets WHERE event_id = $1 AND created_seq > $2', [eventId, lastSeq]);
    assert.equal(rows.length, 1);
    return rows[0];
  }

  const cancelHttp = (eventId, browser = orgA) => browser.postForm(`/organizador/eventos/${eventId}/cancelar`);
  const eventStatus = async (eventId) => (await env.ctx.db.query('SELECT status FROM events WHERE id = $1', [eventId])).rows[0].status;

  before(async () => {
    const prepare = withGateway({ delayScale: DELAY_SCALE });
    env = await startTestApp({ prepare });
    gateway = prepare.gateway;
    orgA = createBrowser(env.baseUrl);
    await orgA.login(SEED.orgA);
    orgB = createBrowser(env.baseUrl);
    await orgB.login(SEED.orgB);
    participant = createBrowser(env.baseUrl);
    await participant.login(SEED.participant);
    visitor = createBrowser(env.baseUrl);
    orgAId = (await env.ctx.db.query('SELECT id FROM users WHERE email = $1', [SEED.orgA])).rows[0].id;
  });
  after(async () => {
    await env.close();
  });

  test('ctx.cancellation publica cancel(organizerId, eventId) e a F07 é a última feature registrada', async () => {
    assert.equal(typeof env.ctx.cancellation.cancel, 'function');
    const { default: features } = await import('../src/app/features/index.js');
    assert.equal(features.at(-1).id, 'F07');
  });

  test('gestão de evento publicado tem o formulário de cancelar com o aviso; rascunho mostra a explicação (C-F07-01)', async () => {
    const published = await createEvent({ name: 'Show Botão' });
    const page = await orgA.get(`/organizador/eventos/${published}`);
    assert.equal(page.status, 200);
    assert.match(page.text, new RegExp(`<form method="post" action="/organizador/eventos/${published}/cancelar"[^>]*onsubmit="return confirm\\(`));
    assert.match(page.text, /<button type="submit">Cancelar evento<\/button>/);
    assert.ok(textOf(page.text).includes(MSG.warning));
    // Seção de ordem 90: depois do painel (10) e do check-in (20).
    assert.ok(page.text.indexOf('id="checkin"') < page.text.indexOf('id="cancelar"'));

    const draft = await createEvent({ name: 'Show Rascunho Botão', publish: false });
    const draftPage = await orgA.get(`/organizador/eventos/${draft}`);
    assert.equal(draftPage.status, 200);
    assert.ok(!formActions(draftPage.text).some((a) => a.endsWith('/cancelar')));
    assert.ok(textOf(draftPage.text).includes(MSG.draftHint));
  });

  describe('cenário dos passos 12–14 do Fluxo do avaliador (C-F07-02 a C-F07-06)', () => {
    let e3;
    let t5; // 0003: aprovação lenta, chega depois do cancelamento
    let t6; // 0001: confirmado antes do cancelamento
    let t5PendingAtCancel = false;

    test('cancelar com T6 confirmado e T5 pendente: 200, T6 refunded e T5 cancelled na hora (R11, CX-13, CX-14)', async () => {
      e3 = await createEvent({ name: 'E3 Show', capacity: 5, price: '50,00' });
      const r5 = await buyApi(e3, CARD.slowApprove, 'p5@example.com');
      assert.equal(r5.status, 202, r5.text);
      const r6 = await buyApi(e3, CARD.approve, 'p6@example.com');
      assert.equal(r6.status, 202, r6.text);
      t5 = r5.data;
      t6 = r6.data;
      await waitForStatus(t6.ticketId, 'confirmed');
      assert.equal(await statusOf(t5.ticketId), 'pending');

      const before = await orgA.get(`/organizador/eventos/${e3}`);
      assert.deepEqual(dashboardOf(before.text), {
        confirmed: '1',
        pending: '1',
        checkins: '0',
        available: '3',
        revenue: 'R$ 50,00',
        refunded: '0',
      });

      const res = await cancelHttp(e3);
      assert.equal(res.status, 200);
      assert.ok(textOf(res.text).includes(success(1, 1)), textOf(res.text));
      assert.ok(textOf(res.text).includes(MSG.cancelledNotice));
      assert.equal(await eventStatus(e3), 'cancelled');

      // As transições já estão no COMMIT do cancelamento: sem espera nenhuma.
      assert.equal((await apiTicket(t6.ticketId)).status, 'refunded');
      assert.equal((await apiTicket(t5.ticketId)).status, 'cancelled');
      // E a resposta do gateway para T5 ainda não chegou: é mesmo "tardia". A ordem
      // é provada pelo estado da cobrança, não pelo relógio de parede (que pode recuar).
      assert.equal(gateway.charges.get(t5.ticketId).status, 'processing');
      t5PendingAtCancel = true;
    });

    test('a resposta tardia do gateway (aprovação de T5) chega e não muda nada (CA-F07-03, CX-12)', async () => {
      const charge = await waitForWebhook(t5.ticketId);
      assert.equal(charge.result, 'approved');
      assert.ok(t5PendingAtCancel, 'a cobrança de T5 ainda estava em processamento quando o evento foi cancelado');
      assert.equal((await apiTicket(t5.ticketId)).status, 'cancelled');
      assert.equal((await apiTicket(t6.ticketId)).status, 'refunded');
      // Reenviar o mesmo resultado pelo serviço (idempotência) também não muda nada.
      const again = await env.ctx.tickets.applyGatewayResult({ chargeId: t5.ticketId, result: 'approved' });
      assert.equal(again.changed, false);
      assert.equal(await statusOf(t5.ticketId), 'cancelled');
    });

    test('evento some da vitrine, da página pública e da API e não vende (C-F07-03, CX-11, CX-14)', async () => {
      const home = await visitor.get('/');
      assert.equal(home.status, 200);
      assert.ok(!home.text.includes(e3));
      assert.ok(!textOf(home.text).includes('E3 Show'));
      assert.equal((await visitor.get(`/eventos/${e3}`)).status, 404);
      assert.equal(await apiListed(e3), undefined);

      const buy = await buyApi(e3);
      assert.equal(buy.status, 404);
      assert.deepEqual(buy.data, { error: 'event_not_available' });
      const store = await participant.postForm(`/eventos/${e3}/comprar`, { cardNumber: CARD.approve });
      assert.equal(store.status, 404);
      const { rows } = await env.ctx.db.query('SELECT count(*) AS n FROM tickets WHERE event_id = $1', [e3]);
      assert.equal(rows[0].n, 2);
    });

    test('não edita, não republica, não cancela de novo; página sem formulários de editar/publicar/cancelar, com check-in (C-F07-04, CX-11)', async () => {
      const page = await orgA.get(`/organizador/eventos/${e3}`);
      assert.equal(page.status, 200);
      assert.ok(textOf(page.text).includes(MSG.cancelledNotice));
      const actions = formActions(page.text);
      assert.ok(!actions.some((a) => /\/(editar|publicar|cancelar)$/.test(a)), actions.join(', '));
      assert.ok(actions.includes(`/organizador/eventos/${e3}/checkin`), actions.join(', '));

      const edit = await orgA.postForm(`/organizador/eventos/${e3}/editar`, {
        name: 'E3 editado',
        startsAt: FUTURE,
        venue: 'Outro bar',
        capacity: '10',
        price: '60,00',
      });
      assert.equal(edit.status, 422);
      assert.ok(textOf(edit.text).includes(MSG.editCancelled));
      const publish = await orgA.postForm(`/organizador/eventos/${e3}/publicar`);
      assert.equal(publish.status, 422);
      assert.ok(textOf(publish.text).includes(MSG.publishCancelled));
      const again = await cancelHttp(e3);
      assert.equal(again.status, 422);
      assert.ok(textOf(again.text).includes(MSG.alreadyCancelled));
      for (const res of [edit, publish, again]) {
        const formsAfter = formActions(res.text);
        assert.ok(!formsAfter.some((a) => /\/(editar|publicar|cancelar)$/.test(a)), formsAfter.join(', '));
      }

      const { rows } = await env.ctx.db.query('SELECT name, status, capacity, price_cents FROM events WHERE id = $1', [e3]);
      assert.deepEqual(rows[0], { name: 'E3 Show', status: 'cancelled', capacity: 5, price_cents: 5000 });
      // O serviço também recusa.
      const viaService = await env.ctx.cancellation.cancel(orgAId, e3);
      assert.deepEqual(viaService, { ok: false, errors: [MSG.alreadyCancelled] });
    });

    test('check-in de C6 dá "Evento cancelado" e o painel fica 0/0/0/0/R$ 0,00/Estornados 1 (C-F07-05, C-F07-06, CX-15, CX-13)', async () => {
      const res = await orgA.postForm(`/organizador/eventos/${e3}/checkin`, { code: t6.code });
      assert.equal(res.status, 200);
      assert.equal(checkinResult(res.text), MSG.checkinCancelled);
      assert.deepEqual(dashboardOf(res.text), ZERO_DASHBOARD(1));
      const page = await orgA.get(`/organizador/eventos/${e3}`);
      assert.deepEqual(dashboardOf(page.text), ZERO_DASHBOARD(1));

      const { rows } = await env.ctx.db.query('SELECT status FROM tickets WHERE event_id = $1 ORDER BY status', [e3]);
      assert.deepEqual(rows.map((r) => r.status), ['cancelled', 'refunded']);
      assert.deepEqual(await env.ctx.tickets.availability(e3), { capacity: 5, occupied: 0, available: 0 });
      assert.equal((await apiTicket(t6.ticketId)).checkedIn, false);
    });
  });

  test('rascunho não é cancelável: 422 com a mensagem e continua rascunho (C-F07-07)', async () => {
    const draft = await createEvent({ name: 'Show Rascunho', publish: false });
    const res = await cancelHttp(draft);
    assert.equal(res.status, 422);
    assert.ok(textOf(res.text).includes(MSG.notPublished));
    assert.equal(await eventStatus(draft), 'draft');
    // A página do 422 continua sendo a de um rascunho (publicar e editar disponíveis).
    const actions = formActions(res.text);
    assert.ok(actions.includes(`/organizador/eventos/${draft}/publicar`));
    assert.deepEqual(await env.ctx.cancellation.cancel(orgAId, draft), { ok: false, errors: [MSG.notPublished] });
  });

  test('organizador B recebe 404 sem dados; participante 403; visitante vai para o login; o evento continua publicado (C-F07-08, R13)', async () => {
    const id = await createEvent({ name: 'Show Segredo de A' });
    const confirmed = await buyApi(id);
    await waitForStatus(confirmed.data.ticketId, 'confirmed');

    const asB = await cancelHttp(id, orgB);
    assert.equal(asB.status, 404);
    assert.ok(!asB.text.includes('Show Segredo de A'));
    assert.ok(!asB.text.includes(id));
    const missing = await cancelHttp('evt_naoexiste000');
    assert.equal(missing.status, 404);

    const asParticipant = await cancelHttp(id, participant);
    assert.equal(asParticipant.status, 403);
    const asVisitor = await cancelHttp(id, visitor);
    assert.equal(asVisitor.status, 303);
    assert.match(asVisitor.location, /^\/entrar/);

    assert.equal(await eventStatus(id), 'published');
    assert.equal(await statusOf(confirmed.data.ticketId), 'confirmed');
    const orgBId = (await env.ctx.db.query('SELECT id FROM users WHERE email = $1', [SEED.orgB])).rows[0].id;
    assert.deepEqual(await env.ctx.cancellation.cancel(orgBId, id), { ok: false, notFound: true });
    assert.equal(await eventStatus(id), 'published');
  });

  test('compras pela vitrine também mudam: "Meus ingressos" mostra estornado e cancelado', async () => {
    const id = await createEvent({ name: 'Show Vitrine Cancelado', capacity: 3 });
    const confirmed = await buyStorefront(id, CARD.approve);
    await waitForStatus(confirmed.id, 'confirmed');
    const pending = await buyStorefront(id, CARD.slowApprove);
    assert.equal(await statusOf(pending.id), 'pending');

    const res = await cancelHttp(id);
    assert.equal(res.status, 200);
    assert.ok(textOf(res.text).includes(success(1, 1)));

    const mine = await participant.get('/meus-ingressos');
    const row = (code) => new RegExp(`<td>Show Vitrine Cancelado</td>[\\s\\S]*?<td>([a-z]+)</td>\\s*<td><code>${code}</code>`).exec(mine.text)?.[1];
    assert.equal(row(confirmed.code), 'estornado');
    assert.equal(row(pending.code), 'cancelado');
    await waitForWebhook(pending.id);
    assert.equal(await statusOf(pending.id), 'cancelled');
  });

  test('evento publicado sem ingressos: cancela com 0 e 0', async () => {
    const id = await createEvent({ name: 'Show Vazio' });
    const res = await cancelHttp(id);
    assert.equal(res.status, 200);
    assert.ok(textOf(res.text).includes(success(0, 0)));
    assert.equal(await eventStatus(id), 'cancelled');
  });

  test('webhook confirmando um pendente no meio do cancelamento: o ingresso termina refunded, nunca confirmed', async () => {
    const id = await createEvent({ name: 'Show Corrida Webhook' });
    const bought = await buyApi(id, CARD.slowApprove);
    assert.equal(bought.status, 202);
    const ticketId = bought.data.ticketId;

    // Simula o handler do webhook da F04 com a transação aberta (linha do ingresso travada).
    const webhook = await env.ctx.db.pool.connect();
    try {
      await webhook.query('BEGIN');
      const upd = await webhook.query("UPDATE tickets SET status = 'confirmed', updated_at = now() WHERE id = $1 AND status = 'pending'", [ticketId]);
      assert.equal(upd.rowCount, 1);

      const cancelling = env.ctx.cancellation.cancel(orgAId, id);
      let settled = false;
      cancelling.then(() => {
        settled = true;
      }, () => {});
      await sleep(300);
      assert.equal(settled, false, 'o cancelamento precisa esperar o ingresso travado');
      await webhook.query('COMMIT');

      const result = await cancelling;
      assert.deepEqual(result, { ok: true, refunded: 1, cancelled: 0 });
    } finally {
      webhook.release();
    }
    assert.equal(await statusOf(ticketId), 'refunded');
    // A resposta real do gateway (0003) chega depois e também não muda nada.
    await waitForWebhook(ticketId);
    assert.equal(await statusOf(ticketId), 'refunded');
  });

  test('cancelamento concorrente com rajadas de compras pela API: nenhum pending/confirmed no fim e quem perdeu recebe 404 event_not_available', async () => {
    const ROUNDS = 5;
    const BURST = 20;
    for (let round = 1; round <= ROUNDS; round += 1) {
      const id = await createEvent({ name: `Show Rajada ${round}`, capacity: 100, price: '10,00' });
      const buy = (i) => buyApi(id, i % 3 === 0 ? CARD.slowApprove : CARD.approve, `rajada${round}-${i}@example.com`);

      // 1ª rajada; o cancelamento sai quando a primeira compra responder, junto com uma
      // 2ª rajada. Depois da resposta do cancelamento, mais uma compra (perde com certeza).
      const first = Array.from({ length: BURST }, (_, i) => buy(i));
      await Promise.race(first);
      const cancelling = cancelHttp(id);
      const second = Array.from({ length: BURST }, (_, i) => buy(BURST + i));
      const cancelRes = await cancelling;
      const late = await buy(2 * BURST);
      const purchases = [...(await Promise.all([...first, ...second])), late];

      assert.equal(cancelRes.status, 200, `rodada ${round}: ${textOf(cancelRes.text)}`);
      const m = /Evento cancelado\. (\d+) ingresso\(s\) estornado\(s\) e (\d+) cancelado\(s\)\./.exec(textOf(cancelRes.text));
      assert.ok(m, `rodada ${round}: mensagem de sucesso`);
      const [refunded, cancelled] = [Number(m[1]), Number(m[2])];

      const accepted = purchases.filter((r) => r.status === 202);
      const lost = purchases.filter((r) => r.status !== 202);
      for (const r of lost) {
        assert.equal(r.status, 404, `rodada ${round}: ${r.text}`);
        assert.deepEqual(r.data, { error: 'event_not_available' });
      }
      assert.equal(late.status, 404, `rodada ${round}: compra depois do cancelamento`);
      assert.ok(accepted.length >= 1, `rodada ${round}: ao menos a primeira compra entrou`);
      // Toda compra aceita entrou nas transições do cancelamento, nenhuma ficou de fora.
      assert.equal(refunded + cancelled, accepted.length, `rodada ${round}: ${refunded}+${cancelled} vs ${accepted.length}`);

      const ids = accepted.map((r) => r.data.ticketId);
      const statuses = async () =>
        (await env.ctx.db.query('SELECT id, status FROM tickets WHERE event_id = $1', [id])).rows;
      let rows = await statuses();
      assert.equal(rows.length, accepted.length, `rodada ${round}: ingressos no banco`);
      assert.deepEqual(rows.map((r) => r.id).sort(), [...ids].sort());
      assert.ok(rows.every((r) => r.status === 'refunded' || r.status === 'cancelled'), JSON.stringify(rows));
      assert.equal(rows.filter((r) => r.status === 'refunded').length, refunded);

      // Depois que TODOS os webhooks chegam (inclusive os aprovados que demoram), nada muda.
      for (const ticketId of ids) await waitForWebhook(ticketId);
      rows = await statuses();
      assert.ok(rows.every((r) => r.status === 'refunded' || r.status === 'cancelled'), JSON.stringify(rows));
      assert.equal(rows.filter((r) => r.status === 'refunded').length, refunded);
      assert.equal((await env.ctx.tickets.availability(id)).available, 0);
    }
  });
});
