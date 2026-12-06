#!/usr/bin/env node
// Fluxo do avaliador automatizado (passos 2 a 16 do enunciado), contra o produto no ar.
// Uso: ./scripts/up.sh && node scripts/evaluator-flow.mjs
// Variáveis: WEB e API (padrão http://localhost:3000), KEY (padrão catraca-parceiro-2026).
// Usa os prazos reais do gateway (modo padrão): leva cerca de 2 a 3 minutos.
// Só usa Node (fetch); não precisa de npm install.

const WEB = (process.env.WEB ?? 'http://localhost:3000').replace(/\/$/, '');
const API = (process.env.API ?? WEB).replace(/\/$/, '');
const KEY = process.env.KEY ?? 'catraca-parceiro-2026';
const PASSWORD = 'catraca123';
const ORG_A = 'organizador.a@catraca.dev';
const ORG_B = 'organizador.b@catraca.dev';
const PARTICIPANT = 'participante@catraca.dev';
const RUN = Date.now().toString(36).toUpperCase();

const results = [];
let failures = 0;

function check(step, description, ok, detail = '') {
  results.push({ step, description, ok });
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  [passo ${step}] ${description}${detail ? `  (${detail})` : ''}`);
  return ok;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const elapsed = (t0) => (Date.now() - t0) / 1000;

function textOf(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function localDate(daysFromNow) {
  const d = new Date(Date.now() + daysFromNow * 86400000 - 3 * 3600000);
  return `${d.toISOString().slice(0, 10)}T21:00`;
}

function browser() {
  const jar = new Map();
  async function req(method, path, form) {
    const headers = {};
    if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    const res = await fetch(WEB + path, { method, headers, body, redirect: 'manual' });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i);
      const value = pair.slice(i + 1);
      if (!value || /expires=Thu, 01 Jan 1970/i.test(line) || /max-age=0/i.test(line)) jar.delete(name);
      else jar.set(name, value);
    }
    return { status: res.status, location: res.headers.get('location'), html: await res.text() };
  }
  return {
    get: (p) => req('GET', p),
    post: (p, f = {}) => req('POST', p, f),
    async login(email) {
      const r = await req('POST', '/entrar', { email, password: PASSWORD });
      if (r.status !== 303) throw new Error(`login de ${email} falhou (${r.status})`);
    },
  };
}

async function api(method, path, { key = KEY, body, rawBody } = {}) {
  const headers = {};
  if (key !== null) headers['X-Api-Key'] = key;
  if (body !== undefined || rawBody !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, { method, headers, body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* corpo não JSON */ }
  return { status: res.status, json, text };
}

const listEvents = async () => (await api('GET', '/api/partner/events')).json ?? [];
const findListed = async (id) => (await listEvents()).find((e) => e.id === id);
const buyApi = (eventId, cardNumber, email = `fluxo-${RUN}@example.com`) =>
  api('POST', `/api/partner/events/${eventId}/purchases`, { body: { buyerEmail: email, cardNumber } });
const ticket = async (id) => (await api('GET', `/api/partner/tickets/${id}`)).json;

async function waitFor(fn, timeoutMs, intervalMs = 500) {
  const t0 = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - t0 > timeoutMs) return null;
    await sleep(intervalMs);
  }
}

async function createEvent(b, { name, capacity, price, startsAt = localDate(30) }) {
  const r = await b.post('/organizador/eventos', { name, startsAt, venue: 'Bar do Fluxo', capacity: String(capacity), price });
  const m = /\/organizador\/eventos\/([^/?#]+)$/.exec(r.location ?? '');
  return { res: r, id: m?.[1] ?? null };
}

async function dashboard(b, id) {
  const html = (await b.get(`/organizador/eventos/${id}`)).html;
  const metrics = {};
  for (const m of html.matchAll(/data-metric="([a-z]+)"[^>]*>([^<]*)</g)) metrics[m[1]] = m[2].trim();
  return metrics;
}

async function checkin(b, id, code) {
  const html = (await b.post(`/organizador/eventos/${id}/checkin`, { code })).html;
  const m = /id="checkin-result"[^>]*>([^<]*)</.exec(html);
  return m ? m[1].trim() : textOf(html);
}

function dashboardIs(d, expected) {
  return Object.entries(expected).every(([k, v]) => d[k] === String(v));
}

async function myTicket(b, eventName) {
  const html = (await b.get('/meus-ingressos')).html;
  for (const row of html.match(/<tr[\s\S]*?<\/tr>/g) ?? []) {
    const t = textOf(row);
    if (!t.includes(eventName)) continue;
    const code = /\b[A-Z0-9]{8}\b/.exec(t.replace(eventName, ''))?.[0];
    const status = /\b(pendente|confirmado|recusado|cancelado|estornado)\b/.exec(t)?.[1];
    return { code, status };
  }
  return null;
}

async function burst(eventId) {
  const codes = await Promise.all(
    Array.from({ length: 30 }, (_, i) => buyApi(eventId, '4000000000000001', `carga${i + 1}-${RUN}@example.com`).then((r) => r.status)),
  );
  return { c202: codes.filter((c) => c === 202).length, c409: codes.filter((c) => c === 409).length, other: codes.filter((c) => c !== 202 && c !== 409) };
}

async function main() {
  console.log(`Fluxo do avaliador contra WEB=${WEB} API=${API} (rodada ${RUN})\n`);
  const health = await fetch(`${WEB}/health`).then((r) => r.status).catch(() => 0);
  if (!check(1, 'produto acessível (/health 200)', health === 200)) return;

  const a = browser();
  await a.login(ORG_A);

  // Passo 2
  const e1Name = `E1 Jazz ${RUN}`;
  const e1 = await createEvent(a, { name: e1Name, capacity: 2, price: '100,00' });
  check(2, 'organizador A cria E1 em rascunho', e1.res.status === 303 && !!e1.id, `status ${e1.res.status}`);
  const vitrine2 = (await fetch(`${WEB}/`).then((r) => r.text()));
  check(2, 'rascunho fora da vitrine (deslogado)', !vitrine2.includes(e1Name));
  check(2, 'rascunho fora da listagem da API', !(await findListed(e1.id)));

  // Passo 3
  const past = await createEvent(a, { name: `Ontem ${RUN}`, capacity: 2, price: '100,00', startsAt: localDate(-1) });
  check(3, 'evento com data de ontem é rejeitado', past.res.status === 422 && !past.id, `status ${past.res.status}`);

  // Passo 4
  const pub = await a.post(`/organizador/eventos/${e1.id}/publicar`);
  const listed4 = await findListed(e1.id);
  check(4, 'E1 publicado aparece na vitrine', pub.status === 303 && (await fetch(`${WEB}/`).then((r) => r.text())).includes(e1Name));
  check(4, 'E1 na API com availableSeats 2 e priceCents 10000', listed4?.availableSeats === 2 && listed4?.priceCents === 10000, JSON.stringify(listed4));

  // Passo 5
  const p = browser();
  const email = `novo-${RUN.toLowerCase()}@example.com`;
  const signup = await p.post('/cadastro', { name: 'Participante Fluxo', email, password: 'segredo123' });
  check(5, 'cadastro de participante novo pela interface', signup.status === 303, `status ${signup.status}`);
  const buy5 = await p.post(`/eventos/${e1.id}/comprar`, { cardNumber: '4000000000000001' });
  const t5start = Date.now();
  const first = await myTicket(p, e1Name);
  check(5, 'compra na vitrine nasce pendente em "Meus ingressos"', buy5.status === 303 && first?.status === 'pendente', JSON.stringify(first));
  const confirmed5 = await waitFor(async () => ((await myTicket(p, e1Name))?.status === 'confirmado' ? true : null), 5000, 250);
  check(5, 'ingresso confirmado em até 5 s', !!confirmed5, `${elapsed(t5start).toFixed(1)} s`);
  const C1 = first?.code;
  check(5, '"Meus ingressos" mostra evento, status e código', /^[A-Z0-9]{8}$/.test(C1 ?? ''), C1);

  // Passo 6
  const r6 = await buyApi(e1.id, '4000000000000004', 't2@example.com');
  const t6 = Date.now();
  const T2 = r6.json?.ticketId;
  const C2 = r6.json?.code;
  check(6, 'compra API com 0004 → 202 pending', r6.status === 202 && r6.json?.status === 'pending' && !!T2 && !!C2, r6.text);
  check(6, 'listagem mostra E1 com availableSeats 0', (await findListed(e1.id))?.availableSeats === 0);

  // Passo 7
  const r7 = await buyApi(e1.id, '4000000000000001');
  check(7, 'antes de 30 s: compra API → 409 sold_out', r7.status === 409 && r7.json?.error === 'sold_out' && elapsed(t6) < 30, `${r7.status} ${r7.text}`);
  check(7, 'vitrine exibe "Ingressos esgotados" para o participante', (await p.get(`/eventos/${e1.id}`)).html.includes('Ingressos esgotados'));

  // Passo 8
  await sleep(Math.max(0, 45000 - (Date.now() - t6)));
  const t2 = await ticket(T2);
  check(8, 'após 45 s: T2 declined', t2?.status === 'declined', JSON.stringify(t2));
  check(8, 'E1 volta a ter availableSeats 1', (await findListed(e1.id))?.availableSeats === 1);
  const r8 = await buyApi(e1.id, '4000000000000001');
  const T3 = r8.json?.ticketId;
  const ok8 = await waitFor(async () => ((await ticket(T3))?.status === 'confirmed' ? true : null), 5000, 250);
  check(8, 'T3 confirmed em até 5 s', r8.status === 202 && !!ok8);

  // Passo 9
  const base9 = { name: e1Name, startsAt: localDate(30), venue: 'Bar do Fluxo' };
  const red = await a.post(`/organizador/eventos/${e1.id}/editar`, { ...base9, capacity: '1', price: '100,00' });
  check(9, 'reduzir lotação para 1 é rejeitado', red.status === 422, `status ${red.status}`);
  const inc = await a.post(`/organizador/eventos/${e1.id}/editar`, { ...base9, capacity: '3', price: '150,00' });
  check(9, 'preço R$ 150,00 e lotação 3 aceitos', inc.status === 303, `status ${inc.status}`);
  const r9 = await buyApi(e1.id, '4000000000000001');
  await waitFor(async () => ((await ticket(r9.json?.ticketId))?.status === 'confirmed' ? true : null), 6000, 250);
  const d9 = await dashboard(a, e1.id);
  check(9, 'painel E1: 3 / 0 / 0 / 0 / R$ 350,00 / 0', dashboardIs(d9, { confirmed: 3, pending: 0, checkins: 0, available: 0, revenue: 'R$ 350,00', refunded: 0 }), JSON.stringify(d9));

  // Passo 10
  check(10, 'C1 → Entrada liberada', (await checkin(a, e1.id, C1)) === 'Entrada liberada');
  check(10, 'C1 de novo → Ingresso já utilizado', (await checkin(a, e1.id, C1)) === 'Ingresso já utilizado');
  check(10, 'C2 → Ingresso não confirmado', (await checkin(a, e1.id, C2)) === 'Ingresso não confirmado');
  check(10, 'ZZZZZZZZ → Ingresso inválido para este evento', (await checkin(a, e1.id, 'ZZZZZZZZ')) === 'Ingresso inválido para este evento');
  check(10, 'painel passa a mostrar Check-ins 1', (await dashboard(a, e1.id)).checkins === '1');
  const mgmtUrl = `/organizador/eventos/${e1.id}`;

  // Passo 11
  const bOrg = browser();
  await bOrg.login(ORG_B);
  check(11, 'lista do organizador B não mostra E1', !(await bOrg.get('/organizador')).html.includes(e1Name));
  const bView = await bOrg.get(mgmtUrl);
  check(11, 'B no endereço de E1 não vê dados de E1', !bView.html.includes(e1Name) && !bView.html.includes('R$ 350,00') && !bView.html.includes(C1), `status ${bView.status}`);
  const e2Name = `E2 Workshop ${RUN}`;
  const e2 = await createEvent(bOrg, { name: e2Name, capacity: 1, price: '20,00' });
  await bOrg.post(`/organizador/eventos/${e2.id}/publicar`);
  const e2Listed = (await listEvents()).find((e) => e.name === e2Name);
  const r11 = await buyApi(e2Listed?.id, '4000000000000001');
  const C3 = r11.json?.code;
  check(11, 'B cria/publica E2 e compra pela API', r11.status === 202 && !!C3, r11.text);
  const seedP = browser();
  await seedP.login(PARTICIPANT);
  const pView = await seedP.get(mgmtUrl);
  check(11, 'participante da seed não vê dados de E1', !pView.html.includes(e1Name), `status ${pView.status}`);
  const anon = await fetch(WEB + mgmtUrl, { redirect: 'manual' });
  const anonHtml = await anon.text();
  check(11, 'deslogado não vê dados de E1', !anonHtml.includes(e1Name), `status ${anon.status}`);
  check(11, 'C3 no check-in de E1 → Ingresso inválido para este evento', (await checkin(a, e1.id, C3)) === 'Ingresso inválido para este evento');

  // Passo 12
  const e3Name = `E3 Meetup ${RUN}`;
  const e3 = await createEvent(a, { name: e3Name, capacity: 5, price: '50,00' });
  await a.post(`/organizador/eventos/${e3.id}/publicar`);
  const r5 = await buyApi(e3.id, '4000000000000003');
  const tT5 = Date.now();
  const T5 = r5.json?.ticketId;
  const r6b = await buyApi(e3.id, '4000000000000001');
  const T6 = r6b.json?.ticketId;
  const C6 = r6b.json?.code;
  const t6ok = await waitFor(async () => ((await ticket(T6))?.status === 'confirmed' ? true : null), 6000, 250);
  check(12, 'T6 confirmed antes do cancelamento', !!t6ok);
  const cancel = await a.post(`/organizador/eventos/${e3.id}/cancelar`);
  const tCancel = Date.now();
  check(12, 'E3 cancelado antes de 30 s da compra de T5', cancel.status === 200 && elapsed(tT5) < 30, `${cancel.status}, ${elapsed(tT5).toFixed(1)} s`);

  // Passo 13
  check(13, 'E3 sai da vitrine', !(await fetch(`${WEB}/`).then((r) => r.text())).includes(e3Name));
  check(13, 'E3 sai da listagem da API', !(await findListed(e3.id)));
  const r13 = await buyApi(e3.id, '4000000000000001');
  check(13, 'compra de E3 pela API → 404 event_not_available', r13.status === 404 && r13.json?.error === 'event_not_available', r13.text);
  const transitioned = await waitFor(async () => {
    const [a5, a6] = [await ticket(T5), await ticket(T6)];
    return a5?.status === 'cancelled' && a6?.status === 'refunded' ? true : null;
  }, 10000, 250);
  check(13, 'em até 10 s: T6 refunded e T5 cancelled', !!transitioned, `${elapsed(tCancel).toFixed(1)} s`);
  const e3Page = (await a.get(`/organizador/eventos/${e3.id}`)).html;
  check(13, 'gestão de E3 não permite editar', !/action="[^"]*\/editar"/.test(e3Page));

  // Passo 14
  await sleep(Math.max(0, 45000 - (Date.now() - tT5)));
  check(14, 'após 45 s: T5 continua cancelled', (await ticket(T5))?.status === 'cancelled');
  check(14, 'C6 no check-in de E3 → Evento cancelado', (await checkin(a, e3.id, C6)) === 'Evento cancelado');
  const d14 = await dashboard(a, e3.id);
  check(14, 'painel E3: 0 / 0 / 0 / 0 / R$ 0,00 / 1', dashboardIs(d14, { confirmed: 0, pending: 0, checkins: 0, available: 0, revenue: 'R$ 0,00', refunded: 1 }), JSON.stringify(d14));

  // Passo 15
  for (const label of ['E4', 'E5']) {
    const ev = await createEvent(a, { name: `${label} Carga ${RUN}`, capacity: 5, price: '10,00' });
    await a.post(`/organizador/eventos/${ev.id}/publicar`);
    const r = await burst(ev.id);
    check(15, `${label}: 30 compras simultâneas → 5×202 e 25×409`, r.c202 === 5 && r.c409 === 25 && r.other.length === 0, JSON.stringify(r));
    const d = await waitFor(async () => {
      const m = await dashboard(a, ev.id);
      return m.confirmed === '5' && m.available === '0' ? m : null;
    }, 10000, 500);
    check(15, `${label}: em até 10 s painel com Confirmados 5 e Vagas 0`, !!d);
  }

  // Passo 16
  const routes = [
    ['GET', '/api/partner/events'],
    ['POST', `/api/partner/events/${e1.id}/purchases`],
    ['GET', `/api/partner/tickets/${T3}`],
  ];
  for (const [method, path] of routes) {
    for (const key of [null, 'chave-errada']) {
      const r = await api(method, path, { key, body: method === 'POST' ? { buyerEmail: 'x@example.com', cardNumber: '4000000000000001' } : undefined });
      check(16, `${method} ${path.replace(/\/(evt|tkt)_\w+/, '/$1_…')} ${key ? 'chave errada' : 'sem chave'} → 401 unauthorized`, r.status === 401 && r.json?.error === 'unauthorized', `${r.status} ${r.text}`);
    }
  }
  const r16 = await api('POST', `/api/partner/events/${e1.id}/purchases`, { body: { buyerEmail: 'x@example.com', cardNumber: '123' } });
  check(16, 'cardNumber "123" → 422 invalid_request', r16.status === 422 && r16.json?.error === 'invalid_request', r16.text);
  const r16b = await api('GET', '/api/partner/tickets/tkt_inexistente');
  check(16, 'ticketId inexistente → 404 ticket_not_found', r16b.status === 404 && r16b.json?.error === 'ticket_not_found', r16b.text);
}

main()
  .catch((error) => {
    failures += 1;
    console.error('\nERRO no fluxo:', error);
  })
  .finally(() => {
    const passed = results.filter((r) => r.ok).length;
    console.log(`\nResultado: ${passed}/${results.length} verificações passaram${failures ? `, ${failures} falha(s)` : ''}.`);
    process.exit(failures ? 1 : 0);
  });
