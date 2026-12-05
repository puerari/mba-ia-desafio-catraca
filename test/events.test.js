import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import defaultFeatures from '../src/app/features/index.js';
import { html } from '../src/app/http/html.js';
import { formatDateTimeBR, parseLocalDateTime, toLocalInputValue } from '../src/app/lib/dates.js';
import { createBrowser, SEED, textOf } from './helpers/browser.js';
import { startTestApp } from './helpers/env.js';

const DAY = 24 * 60 * 60 * 1000;
const FUTURE = toLocalInputValue(new Date(Date.now() + 30 * DAY));
const FUTURE_2 = toLocalInputValue(new Date(Date.now() + 45 * DAY));
const PAST = toLocalInputValue(new Date(Date.now() - DAY));

const MSG = {
  name: 'Informe o nome do evento.',
  venue: 'Informe o local.',
  startsAt: 'Informe a data e hora de início.',
  past: 'A data de início precisa estar no futuro.',
  capacity: 'A lotação precisa ser um número inteiro maior ou igual a 1.',
  price: 'O preço precisa ser maior que zero.',
  cancelledEdit: 'Evento cancelado não pode ser editado.',
  cancelledPublish: 'Evento cancelado não pode ser publicado.',
  cancelledNotice: 'Evento cancelado. Não pode ser editado nem republicado.',
  alreadyPublished: 'O evento já está publicado.',
  empty: 'Nenhum evento à venda no momento.',
};

function eventFields(overrides = {}) {
  return { name: 'E1 Teste', startsAt: FUTURE, venue: 'Bar do Zé', capacity: '2', price: '100,00', ...overrides };
}

async function createEvent(browser, overrides = {}) {
  const res = await browser.postForm('/organizador/eventos', eventFields(overrides));
  assert.equal(res.status, 303, `criação deveria redirecionar: ${textOf(res.text)}`);
  assert.match(res.location, /^\/organizador\/eventos\/evt_[a-z0-9]{12}$/);
  return res.location.split('/').pop();
}

const EDIT_FORM_RE = /<form[^>]*action="[^"]*\/editar"/;
const PUBLISH_FORM_RE = /<form[^>]*action="[^"]*\/publicar"/;

describe('F02 eventos do organizador e vitrine', () => {
  let env;
  let orgA;
  let orgB;
  let participant;

  const countEvents = async () => (await env.ctx.db.query('SELECT count(*) AS n FROM events')).rows[0].n;
  const row = async (id) => (await env.ctx.db.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
  const setStatus = (id, status) =>
    env.ctx.db.query(
      `UPDATE events SET status = $2, cancelled_at = CASE WHEN $2 = 'cancelled' THEN now() END WHERE id = $1`,
      [id, status],
    );

  before(async () => {
    env = await startTestApp();
    orgA = createBrowser(env.baseUrl);
    await orgA.login(SEED.orgA);
    orgB = createBrowser(env.baseUrl);
    await orgB.login(SEED.orgB);
    participant = createBrowser(env.baseUrl);
    await participant.login(SEED.participant);
  });
  after(async () => {
    await env.close();
  });

  test('ctx.events publica a interface da spec', () => {
    for (const fn of [
      'validate', 'create', 'update', 'publish', 'getById', 'getOwned', 'listByOrganizer', 'listOnSale',
      'isOnSale', 'lockForUpdate', 'setOccupancyCounter', 'requireOwnedEvent', 'renderManagementPage', 'renderPublicEventPage',
    ]) {
      assert.equal(typeof env.ctx.events[fn], 'function', `ctx.events.${fn}`);
    }
    assert.deepEqual({ ...env.ctx.events.STATUS_LABELS }, { draft: 'Rascunho', published: 'Publicado', cancelled: 'Cancelado' });
    assert.equal(env.ctx.events.isOnSale({ status: 'published' }), true);
    assert.equal(env.ctx.events.isOnSale({ status: 'draft' }), false);
    assert.equal(env.ctx.events.isOnSale({ status: 'cancelled' }), false);
    assert.throws(() => env.ctx.events.setOccupancyCounter(3), TypeError);
  });

  test('vitrine sem eventos mostra a mensagem de vazio', async () => {
    const home = await fetch(`${env.baseUrl}/`);
    assert.equal(home.status, 200);
    assert.match(textOf(await home.text()), new RegExp(MSG.empty));
  });

  test('criação válida vira rascunho (C-F02-01, CA-F02-01, CX-01)', async () => {
    const form = await orgA.get('/organizador/eventos/novo');
    assert.equal(form.status, 200);
    for (const name of ['name', 'startsAt', 'venue', 'capacity', 'price']) assert.match(form.text, new RegExp(`name="${name}"`));
    assert.match(form.text, /type="datetime-local"/);

    const id = await createEvent(orgA);
    const page = await orgA.get(`/organizador/eventos/${id}`);
    assert.equal(page.status, 200);
    const text = textOf(page.text);
    assert.match(page.text, /<h1>E1 Teste<\/h1>/);
    assert.match(text, /Status Rascunho/);
    assert.match(text, new RegExp(`Início ${formatDateTimeBR(parseLocalDateTime(FUTURE))}`));
    assert.match(text, /Local Bar do Zé/);
    assert.match(text, /Lotação 2/);
    assert.match(text, /Preço R\$ 100,00/);

    const saved = await row(id);
    assert.equal(saved.status, 'draft');
    assert.equal(saved.price_cents, 10000);
    assert.equal(saved.capacity, 2);
    assert.equal(saved.published_at, null);
    const { rows } = await env.ctx.db.query('SELECT id FROM users WHERE email = $1', [SEED.orgA]);
    assert.equal(saved.organizer_id, rows[0].id);
  });

  test('cada campo inválido gera a mensagem certa e não cria evento (C-F02-02, R01)', async () => {
    const before = await countEvents();
    const cases = [
      [{ name: '' }, MSG.name],
      [{ name: '   ' }, MSG.name],
      [{ venue: '' }, MSG.venue],
      [{ startsAt: '' }, MSG.startsAt],
      [{ startsAt: '2027-02-30T21:00' }, MSG.startsAt],
      [{ startsAt: 'amanhã' }, MSG.startsAt],
      [{ capacity: '0' }, MSG.capacity],
      [{ capacity: '2.5' }, MSG.capacity],
      [{ capacity: '-1' }, MSG.capacity],
      [{ capacity: 'abc' }, MSG.capacity],
      [{ capacity: '' }, MSG.capacity],
      [{ capacity: '99999999999' }, MSG.capacity],
      [{ price: '0' }, MSG.price],
      [{ price: '0,00' }, MSG.price],
      [{ price: '-5' }, MSG.price],
      [{ price: 'abc' }, MSG.price],
      [{ price: '' }, MSG.price],
    ];
    for (const [overrides, expected] of cases) {
      const res = await orgA.postForm('/organizador/eventos', eventFields({ name: 'Inválido X', ...overrides }));
      assert.equal(res.status, 422, JSON.stringify(overrides));
      const text = textOf(res.text);
      assert.ok(text.includes(expected), `${JSON.stringify(overrides)} → ${expected}`);
      // Só a mensagem do campo errado.
      assert.equal(text.match(/Informe|precisa/g).length, 1, `${JSON.stringify(overrides)}: ${text}`);
    }
    // Vários erros ao mesmo tempo, com o formulário preenchido de volta.
    const all = await orgA.postForm('/organizador/eventos', { name: '', venue: '', startsAt: '', capacity: '0', price: '0' });
    assert.equal(all.status, 422);
    for (const m of [MSG.name, MSG.venue, MSG.startsAt, MSG.capacity, MSG.price]) assert.ok(textOf(all.text).includes(m), m);
    const refill = await orgA.postForm('/organizador/eventos', eventFields({ name: 'Nome <mantido>', price: '0' }));
    assert.match(refill.text, /value="Nome &lt;mantido&gt;"/);
    assert.match(refill.text, /value="Bar do Zé"/);
    assert.equal(await countEvents(), before);
  });

  test('data no passado é recusada ao criar e ao editar (C-F02-03, CA-F02-02, R01)', async () => {
    const before = await countEvents();
    const create = await orgA.postForm('/organizador/eventos', eventFields({ startsAt: PAST }));
    assert.equal(create.status, 422);
    assert.ok(textOf(create.text).includes(MSG.past));
    assert.equal(await countEvents(), before);

    const id = await createEvent(orgA, { name: 'Evento Data' });
    const original = await row(id);
    const edit = await orgA.postForm(`/organizador/eventos/${id}/editar`, eventFields({ name: 'Evento Data Mudou', startsAt: PAST }));
    assert.equal(edit.status, 422);
    assert.ok(textOf(edit.text).includes(MSG.past));
    assert.deepEqual(await row(id), original, 'o evento não muda');
  });

  test('rascunho fora da vitrine; publicado aparece (C-F02-04, CA-F02-03, R02)', async () => {
    const id = await createEvent(orgA, { name: 'Show Vitrine', price: '35' });
    let home = await (await fetch(`${env.baseUrl}/`)).text();
    assert.doesNotMatch(home, /Show Vitrine/);
    assert.equal((await fetch(`${env.baseUrl}/eventos/${id}`)).status, 404);

    const pub = await orgA.postForm(`/organizador/eventos/${id}/publicar`);
    assert.equal(pub.status, 303);
    assert.equal(pub.location, `/organizador/eventos/${id}?msg=publicado`);
    const after = await orgA.get(pub.location);
    assert.match(textOf(after.text), /Evento publicado\./);
    assert.match(textOf(after.text), /Status Publicado/);
    assert.doesNotMatch(after.text, PUBLISH_FORM_RE, 'publicado não mostra o botão Publicar');
    assert.ok((await row(id)).published_at);

    home = await (await fetch(`${env.baseUrl}/`)).text();
    assert.match(home, new RegExp(`<a href="/eventos/${id}">Show Vitrine</a>`));
    assert.match(textOf(home), /R\$ 35,00/);
    assert.doesNotMatch(textOf(home), new RegExp(MSG.empty));
    const publicPage = await fetch(`${env.baseUrl}/eventos/${id}`);
    assert.equal(publicPage.status, 200);
    const publicText = textOf(await publicPage.text());
    assert.match(publicText, /Show Vitrine/);
    assert.match(publicText, /Bar do Zé/);
    assert.match(publicText, /R\$ 35,00/);

    const again = await orgA.postForm(`/organizador/eventos/${id}/publicar`);
    assert.equal(again.status, 422);
    assert.ok(textOf(again.text).includes(MSG.alreadyPublished));
  });

  test('vitrine lista publicados por data de início; página pública inexistente → 404', async () => {
    const later = await createEvent(orgA, { name: 'Ordem Depois', startsAt: FUTURE_2 });
    const sooner = await createEvent(orgB, { name: 'Ordem Antes', startsAt: FUTURE });
    await orgA.postForm(`/organizador/eventos/${later}/publicar`);
    await orgB.postForm(`/organizador/eventos/${sooner}/publicar`);
    const home = await (await fetch(`${env.baseUrl}/`)).text();
    assert.ok(home.indexOf('Ordem Antes') < home.indexOf('Ordem Depois'));
    const list = await env.ctx.events.listOnSale();
    assert.ok(list.every((e) => e.status === 'published'));
    assert.ok(list.findIndex((e) => e.id === sooner) < list.findIndex((e) => e.id === later));
    assert.equal((await fetch(`${env.baseUrl}/eventos/evt_naoexiste000`)).status, 404);
  });

  test('página de gestão com URL própria e lista do organizador (C-F02-05, CA-F02-04, R04)', async () => {
    const id = await createEvent(orgA, { name: 'Evento Lista A' });
    const home = await orgA.get('/organizador');
    assert.equal(home.status, 200);
    assert.match(home.text, new RegExp(`<a href="/organizador/eventos/${id}">Gerenciar</a>`));
    assert.match(home.text, /<a href="\/organizador\/eventos\/novo">Criar evento<\/a>/);
    assert.match(textOf(home.text), /Evento Lista A .* Rascunho Gerenciar/);

    const page = await orgA.get(`/organizador/eventos/${id}`);
    assert.equal(page.status, 200);
    assert.match(page.text, EDIT_FORM_RE);
    assert.match(page.text, PUBLISH_FORM_RE);
    assert.match(page.text, /value="Evento Lista A"/);
    assert.match(page.text, new RegExp(`value="${FUTURE}"`));
    assert.match(page.text, /value="100,00"/);

    // Evento inexistente para o próprio dono também é 404.
    assert.equal((await orgA.get('/organizador/eventos/evt_naoexiste000')).status, 404);
  });

  test('organizador B não vê nem opera evento de A (C-F02-06, CA-F02-05, R13)', async () => {
    const id = await createEvent(orgA, { name: 'Segredo Do A', capacity: '77', price: '987,65' });
    const original = await row(id);

    const list = await orgB.get('/organizador');
    assert.equal(list.status, 200);
    assert.doesNotMatch(list.text, /Segredo Do A/);
    assert.doesNotMatch(list.text, new RegExp(id));

    const responses = [
      await orgB.get(`/organizador/eventos/${id}`),
      await orgB.postForm(`/organizador/eventos/${id}/editar`, eventFields({ name: 'Invadido', capacity: '1' })),
      await orgB.postForm(`/organizador/eventos/${id}/publicar`),
    ];
    for (const res of responses) {
      assert.equal(res.status, 404);
      assert.doesNotMatch(res.text, /Segredo Do A/);
      assert.doesNotMatch(res.text, /987,65/);
      assert.doesNotMatch(res.text, /77/);
      assert.doesNotMatch(res.text, /Lotação|Preço|Bar do Zé/);
    }
    assert.deepEqual(await row(id), original, 'nada mudou');
    // O 404 de um evento alheio é igual ao de um inexistente.
    const missing = await orgB.get('/organizador/eventos/evt_naoexiste000');
    assert.equal(missing.text, responses[0].text);
  });

  test('participante → 403 e visitante → login na área de eventos (C-F02-07, CX-01, R13)', async () => {
    const id = await createEvent(orgA, { name: 'Evento Restrito' });
    const before = await countEvents();

    const pNew = await participant.get('/organizador/eventos/novo');
    assert.equal(pNew.status, 403);
    assert.match(textOf(pNew.text), /Acesso restrito a organizadores/);
    const pCreate = await participant.postForm('/organizador/eventos', eventFields({ name: 'Do Participante' }));
    assert.equal(pCreate.status, 403);
    assert.match(textOf(pCreate.text), /Acesso restrito a organizadores/);
    for (const res of [
      await participant.get(`/organizador/eventos/${id}`),
      await participant.postForm(`/organizador/eventos/${id}/editar`, eventFields()),
      await participant.postForm(`/organizador/eventos/${id}/publicar`),
    ]) {
      assert.equal(res.status, 403);
      assert.doesNotMatch(res.text, /Evento Restrito/);
    }

    const visitor = createBrowser(env.baseUrl);
    const vNew = await visitor.get('/organizador/eventos/novo');
    assert.equal(vNew.status, 303);
    assert.equal(vNew.location, '/entrar?next=%2Forganizador%2Feventos%2Fnovo');
    const vCreate = await visitor.postForm('/organizador/eventos', eventFields({ name: 'Do Visitante' }));
    assert.equal(vCreate.status, 303);
    assert.match(vCreate.location, /^\/entrar\?next=/);
    const vPage = await visitor.get(`/organizador/eventos/${id}`);
    assert.equal(vPage.status, 303);
    assert.match(vPage.location, /^\/entrar\?next=/);

    assert.equal(await countEvents(), before);
    assert.equal((await row(id)).status, 'draft');
  });

  test('edição de preço e lotação de evento publicado (C-F02-08, R03)', async () => {
    const id = await createEvent(orgA, { name: 'Evento Edita' });
    await orgA.postForm(`/organizador/eventos/${id}/publicar`);
    const res = await orgA.postForm(
      `/organizador/eventos/${id}/editar`,
      eventFields({ name: 'Evento Editado', venue: 'Teatro Novo', startsAt: FUTURE_2, capacity: '5', price: '150,00' }),
    );
    assert.equal(res.status, 303);
    assert.equal(res.location, `/organizador/eventos/${id}?msg=salvo`);
    const page = await orgA.get(res.location);
    const text = textOf(page.text);
    assert.match(text, /Alterações salvas\./);
    assert.match(page.text, /<h1>Evento Editado<\/h1>/);
    assert.match(text, /Lotação 5/);
    assert.match(text, /Preço R\$ 150,00/);
    assert.match(text, /Local Teatro Novo/);
    assert.match(text, new RegExp(`Início ${formatDateTimeBR(parseLocalDateTime(FUTURE_2))}`));
    assert.match(text, /Status Publicado/);
    const saved = await row(id);
    assert.equal(saved.capacity, 5);
    assert.equal(saved.price_cents, 15000);
    assert.equal(saved.status, 'published');

    // Edição com erro reapresenta o que foi digitado.
    const bad = await orgA.postForm(`/organizador/eventos/${id}/editar`, eventFields({ name: 'Nome Digitado', price: '0' }));
    assert.equal(bad.status, 422);
    assert.match(bad.text, /value="Nome Digitado"/);
    assert.equal((await row(id)).name, 'Evento Editado');
  });

  test('?msg só aceita códigos conhecidos e nada da URL é refletido', async () => {
    const id = await createEvent(orgA, { name: 'Evento Msg' });
    const page = await orgA.get(`/organizador/eventos/${id}?msg=%3Cscript%3Ealert(1)%3C%2Fscript%3E`);
    assert.equal(page.status, 200);
    assert.doesNotMatch(page.text, /script|alert/);
    assert.doesNotMatch(textOf(page.text), /Alterações salvas|Evento publicado/);
    const proto = await orgA.get(`/organizador/eventos/${id}?msg=toString`);
    assert.equal(proto.status, 200);
  });

  test('lotação abaixo das vagas ocupadas é recusada; aumento aceito; preço gravado (C-F02-09, CA-F02-06, R03)', async () => {
    const id = await createEvent(orgA, { name: 'Evento Ocupado', capacity: '4' });
    await orgA.postForm(`/organizador/eventos/${id}/publicar`);
    const seen = [];
    env.ctx.events.setOccupancyCounter(async (client, eventId) => {
      // Chamado dentro da transação, com a linha do evento já travada.
      const { rows } = await client.query('SELECT 1 FROM events WHERE id = $1', [eventId]);
      seen.push({ eventId, found: rows.length });
      return 3;
    });
    try {
      const below = await orgA.postForm(`/organizador/eventos/${id}/editar`, eventFields({ name: 'Evento Ocupado', capacity: '2', price: '120,00' }));
      assert.equal(below.status, 422);
      assert.ok(textOf(below.text).includes('A lotação não pode ficar menor que as vagas ocupadas (3).'));
      assert.equal((await row(id)).capacity, 4);
      assert.equal((await row(id)).price_cents, 10000);

      const equal = await orgA.postForm(`/organizador/eventos/${id}/editar`, eventFields({ name: 'Evento Ocupado', capacity: '3' }));
      assert.equal(equal.status, 303, 'lotação igual às ocupadas é aceita');

      const up = await orgA.postForm(`/organizador/eventos/${id}/editar`, eventFields({ name: 'Evento Ocupado', capacity: '5', price: '120,00' }));
      assert.equal(up.status, 303);
      const saved = await row(id);
      assert.equal(saved.capacity, 5);
      assert.equal(saved.price_cents, 12000);
      assert.deepEqual(seen[0], { eventId: id, found: 1 });

      // O serviço devolve o mesmo resultado a quem o chama direto (F04, F07).
      const organizerId = saved.organizer_id;
      const direct = await env.ctx.events.update(organizerId, id, eventFields({ capacity: '1' }));
      assert.deepEqual(direct, { ok: false, errors: ['A lotação não pode ficar menor que as vagas ocupadas (3).'] });
      assert.deepEqual(await env.ctx.events.update('usr_outro', id, eventFields()), { ok: false, notFound: true });
    } finally {
      env.ctx.events.setOccupancyCounter(async () => 0);
    }
  });

  test('edições simultâneas são serializadas pela trava e não corrompem os dados', async () => {
    const id = await createEvent(orgA, { name: 'Evento Concorrente' });
    let active = 0;
    let maxActive = 0;
    let calls = 0;
    env.ctx.events.setOccupancyCounter(async () => {
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 150));
      active -= 1;
      return 0;
    });
    try {
      const a = eventFields({ name: 'Versão A', venue: 'Local A', capacity: '10', price: '10,00' });
      const b = eventFields({ name: 'Versão B', venue: 'Local B', capacity: '20', price: '20,00' });
      const [ra, rb] = await Promise.all([
        orgA.postForm(`/organizador/eventos/${id}/editar`, a),
        orgA.postForm(`/organizador/eventos/${id}/editar`, b),
      ]);
      assert.equal(ra.status, 303);
      assert.equal(rb.status, 303);
      assert.equal(calls, 2);
      assert.equal(maxActive, 1, 'a segunda edição esperou a trava da primeira');
      const saved = await row(id);
      const final = { name: saved.name, venue: saved.venue, capacity: saved.capacity, price_cents: saved.price_cents };
      const versions = [
        { name: 'Versão A', venue: 'Local A', capacity: 10, price_cents: 1000 },
        { name: 'Versão B', venue: 'Local B', capacity: 20, price_cents: 2000 },
      ];
      assert.ok(versions.some((v) => JSON.stringify(v) === JSON.stringify(final)), `dados misturados: ${JSON.stringify(final)}`);
    } finally {
      env.ctx.events.setOccupancyCounter(async () => 0);
    }
  });

  test('evento cancelado: fora da vitrine, sem edição nem publicação (C-F02-10, CA-F02-07, R02, R11)', async () => {
    const pub = await createEvent(orgA, { name: 'Show Cancelado' });
    await orgA.postForm(`/organizador/eventos/${pub}/publicar`);
    assert.match(await (await fetch(`${env.baseUrl}/`)).text(), /Show Cancelado/);
    await setStatus(pub, 'cancelled');
    const draft = await createEvent(orgA, { name: 'Rascunho Cancelado' });
    await setStatus(draft, 'cancelled');

    for (const id of [pub, draft]) {
      const original = await row(id);
      const home = await (await fetch(`${env.baseUrl}/`)).text();
      assert.doesNotMatch(home, new RegExp(original.name));
      assert.equal((await fetch(`${env.baseUrl}/eventos/${id}`)).status, 404);

      const page = await orgA.get(`/organizador/eventos/${id}`);
      assert.equal(page.status, 200);
      assert.ok(textOf(page.text).includes(MSG.cancelledNotice));
      assert.match(textOf(page.text), /Status Cancelado/);
      assert.doesNotMatch(page.text, EDIT_FORM_RE, 'sem formulário de edição');
      assert.doesNotMatch(page.text, PUBLISH_FORM_RE, 'sem botão Publicar');
      assert.doesNotMatch(page.text, /name="capacity"/);

      const edit = await orgA.postForm(`/organizador/eventos/${id}/editar`, eventFields({ name: 'Ressuscitado', capacity: '9' }));
      assert.equal(edit.status, 422);
      assert.ok(textOf(edit.text).includes(MSG.cancelledEdit));
      assert.doesNotMatch(edit.text, EDIT_FORM_RE);
      const publish = await orgA.postForm(`/organizador/eventos/${id}/publicar`);
      assert.equal(publish.status, 422);
      assert.ok(textOf(publish.text).includes(MSG.cancelledPublish));
      assert.deepEqual(await row(id), original, 'nada mudou');
    }
    assert.ok(!(await env.ctx.events.listOnSale()).some((e) => e.id === pub));
  });

  test('HTML escapa os dados do evento', async () => {
    const id = await createEvent(orgA, { name: '<script>x()</script>', venue: '"aspas" & <b>' });
    await orgA.postForm(`/organizador/eventos/${id}/publicar`);
    for (const text of [(await orgA.get(`/organizador/eventos/${id}`)).text, await (await fetch(`${env.baseUrl}/eventos/${id}`)).text()]) {
      assert.doesNotMatch(text, /<script>x\(\)<\/script>/);
      assert.match(text, /&lt;script&gt;x\(\)&lt;\/script&gt;/);
      assert.match(text, /&quot;aspas&quot; &amp; &lt;b&gt;/);
    }
  });

  test('serviço: consultas e trava', async () => {
    const { rows } = await env.ctx.db.query('SELECT id FROM users WHERE email = $1', [SEED.orgB]);
    const orgBId = rows[0].id;
    const created = await env.ctx.events.create(orgBId, eventFields({ name: 'Do Serviço' }));
    assert.equal(created.ok, true);
    const ev = created.event;
    assert.equal(ev.status, 'draft');
    assert.ok(ev.startsAt instanceof Date);
    assert.deepEqual(Object.keys(ev).sort(), [
      'cancelledAt', 'capacity', 'createdAt', 'id', 'name', 'organizerId', 'priceCents', 'publishedAt', 'startsAt', 'status', 'updatedAt', 'venue',
    ]);
    assert.equal((await env.ctx.events.getById(ev.id)).name, 'Do Serviço');
    assert.equal(await env.ctx.events.getById('evt_naoexiste000'), null);
    assert.equal((await env.ctx.events.getOwned(orgBId, ev.id)).id, ev.id);
    assert.equal(await env.ctx.events.getOwned('usr_outro', ev.id), null);
    const mine = await env.ctx.events.listByOrganizer(orgBId);
    assert.equal(mine[0].id, ev.id, 'mais recente primeiro');
    assert.ok(mine.every((e) => e.organizerId === orgBId));
    assert.deepEqual(await env.ctx.events.publish('usr_outro', ev.id), { ok: false, notFound: true });

    const invalid = await env.ctx.events.create(orgBId, { name: '', venue: '', startsAt: PAST, capacity: '0', price: '0' });
    assert.deepEqual(invalid, { ok: false, errors: [MSG.name, MSG.venue, MSG.past, MSG.capacity, MSG.price] });
    const { values, errors } = env.ctx.events.validate(eventFields({ price: '1.500,50' }));
    assert.deepEqual(errors, []);
    assert.equal(values.priceCents, 150050);
    assert.equal(values.capacity, 2);

    const locked = await env.ctx.db.tx(async (client) => ({
      found: await env.ctx.events.lockForUpdate(client, ev.id),
      missing: await env.ctx.events.lockForUpdate(client, 'evt_naoexiste000'),
    }));
    assert.equal(locked.found.id, ev.id);
    assert.equal(locked.missing, null);
  });

  test('"mais recentes primeiro" não depende do relógio (created_at empatado ou recuado)', async () => {
    const { rows } = await env.ctx.db.query('SELECT id FROM users WHERE email = $1', [SEED.orgA]);
    const orgAId = rows[0].id;
    const ids = [];
    for (const name of ['Relógio 1', 'Relógio 2', 'Relógio 3']) {
      ids.push((await env.ctx.events.create(orgAId, eventFields({ name }))).event.id);
    }
    const order = async () => (await env.ctx.events.listByOrganizer(orgAId)).map((e) => e.id).slice(0, 3);
    const expected = [...ids].reverse();

    // Empate: os três no mesmo instante (o desempate por id aleatório decidiria ao acaso).
    await env.ctx.db.query("UPDATE events SET created_at = '2026-01-01T12:00:00Z' WHERE id = ANY($1)", [ids]);
    assert.deepEqual(await order(), expected);

    // Recuo do relógio: o mais novo ficou com o created_at mais antigo.
    await env.ctx.db.query(
      "UPDATE events SET created_at = '2026-01-01T12:00:00Z'::timestamptz - make_interval(secs => array_position($1::text[], id)) WHERE id = ANY($1)",
      [ids],
    );
    assert.deepEqual(await order(), expected);
    assert.deepEqual((await orgA.get('/organizador')).text.match(/Relógio \d/g).slice(0, 3), ['Relógio 3', 'Relógio 2', 'Relógio 1']);
  });
});

// Como as features seguintes (F04, F06, F07) usam a F02: seções nos slots
// 'management' e 'publicEvent', requireOwnedEvent e os renderizadores de página.
describe('F02 pontos de extensão para outras features', () => {
  let env;
  const probe = {
    id: 'TEST',
    name: 'probe',
    register({ app, ctx }) {
      ctx.ui.add('management', {
        id: 'probe',
        order: 50,
        render: ({ event, req, notices }) =>
          html`<section id="probe">gestão:${event.id}:${req.user.email}:${notices.probe ?? 'sem-aviso'}</section>`,
      });
      ctx.ui.add('publicEvent', {
        id: 'probe',
        order: 50,
        render: ({ event, req, notices }) =>
          html`<section id="probe-public">pública:${event.name}:${req.method}:${notices.probe ?? 'sem-aviso'}</section>`,
      });
      app.post('/organizador/eventos/:id/sonda', ctx.events.requireOwnedEvent, async (req, res) => {
        await ctx.events.renderManagementPage(req, res, { status: 422, notices: { probe: 'aviso-da-sonda', errors: ['Erro da sonda'] } });
      });
      app.post('/eventos/:id/sonda', async (req, res) => {
        const event = await ctx.events.getById(req.params.id);
        await ctx.events.renderPublicEventPage(req, res, { event, status: 409, notices: { probe: 'Ingressos esgotados' } });
      });
    },
  };

  before(async () => {
    env = await startTestApp({ features: [...defaultFeatures, probe] });
  });
  after(async () => {
    await env.close();
  });

  test('slots recebem { event, req, notices } e os renderizadores respeitam status e avisos', async () => {
    const orgA = createBrowser(env.baseUrl);
    await orgA.login(SEED.orgA);
    const id = await createEvent(orgA, { name: 'Evento Sonda' });

    const page = await orgA.get(`/organizador/eventos/${id}`);
    assert.match(page.text, new RegExp(`gestão:${id}:${SEED.orgA}:sem-aviso`));
    const posted = await orgA.postForm(`/organizador/eventos/${id}/sonda`);
    assert.equal(posted.status, 422);
    assert.match(posted.text, new RegExp(`gestão:${id}:${SEED.orgA}:aviso-da-sonda`));
    assert.match(textOf(posted.text), /Erro da sonda/);
    assert.match(posted.text, /<h1>Evento Sonda<\/h1>/);

    const orgB = createBrowser(env.baseUrl);
    await orgB.login(SEED.orgB);
    const denied = await orgB.postForm(`/organizador/eventos/${id}/sonda`);
    assert.equal(denied.status, 404);
    assert.doesNotMatch(denied.text, /Evento Sonda|gestão:/);

    await orgA.postForm(`/organizador/eventos/${id}/publicar`);
    const pub = await fetch(`${env.baseUrl}/eventos/${id}`);
    assert.match(await pub.text(), /pública:Evento Sonda:GET:sem-aviso/);
    const sold = await fetch(`${env.baseUrl}/eventos/${id}/sonda`, { method: 'POST' });
    assert.equal(sold.status, 409);
    assert.match(await sold.text(), /pública:Evento Sonda:POST:Ingressos esgotados/);
  });
});
