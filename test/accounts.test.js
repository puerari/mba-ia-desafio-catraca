import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createBrowser, SEED, textOf } from './helpers/browser.js';
import { startTestApp } from './helpers/env.js';

describe('F01 contas, sessões e acesso', () => {
  let env;
  before(async () => {
    env = await startTestApp();
  });
  after(async () => {
    await env.close();
  });

  test('health responde 200', async () => {
    const res = await fetch(`${env.baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  test('cadastro cria participante logado (CA-F01-05)', async () => {
    const b = createBrowser(env.baseUrl);
    const res = await b.postForm('/cadastro', { name: 'Teste Silva', email: 'Teste@Ex.com', password: 'segredo1' });
    assert.equal(res.status, 303);
    assert.equal(res.location, '/');
    const home = await b.get('/');
    assert.match(textOf(home.text), /Olá, Teste Silva/);
    assert.match(home.text, /Meus ingressos/);
    const { rows } = await env.ctx.db.query("SELECT role FROM users WHERE email = 'teste@ex.com'");
    assert.equal(rows[0].role, 'participant');
  });

  test('cadastro recusa e-mail repetido, e-mail inválido e senha curta (CA-F01-05)', async () => {
    const b = createBrowser(env.baseUrl);
    const dup = await b.postForm('/cadastro', { name: 'Outra', email: SEED.participant, password: 'segredo1' });
    assert.equal(dup.status, 422);
    assert.match(textOf(dup.text), /E-mail já cadastrado/);
    const badEmail = await b.postForm('/cadastro', { name: 'X', email: 'invalido', password: 'segredo1' });
    assert.equal(badEmail.status, 422);
    assert.match(textOf(badEmail.text), /e-mail válido/);
    const shortPwd = await b.postForm('/cadastro', { name: 'X', email: 'curta@ex.com', password: '123' });
    assert.equal(shortPwd.status, 422);
    assert.match(textOf(shortPwd.text), /pelo menos 6 caracteres/);
    const noName = await b.postForm('/cadastro', { name: '  ', email: 'semnome@ex.com', password: 'segredo1' });
    assert.equal(noName.status, 422);
    assert.equal(b.jar.size, 0, 'cadastro recusado não abre sessão');
  });

  test('login errado é recusado e logout encerra a sessão (CA-F01-05)', async () => {
    const b = createBrowser(env.baseUrl);
    const wrong = await b.postForm('/entrar', { email: SEED.orgA, password: 'errada' });
    assert.equal(wrong.status, 401);
    assert.match(textOf(wrong.text), /E-mail ou senha inválidos/);

    const ok = await b.login(SEED.orgA);
    assert.equal(ok.location, '/organizador');
    assert.equal((await b.get('/organizador')).status, 200);

    const cookieBefore = b.jar.get('catraca_sid');
    await b.logout();
    assert.equal(b.jar.size, 0);
    // O token antigo não vale mais, mesmo que alguém o guarde.
    const replay = await fetch(`${env.baseUrl}/organizador`, { redirect: 'manual', headers: { cookie: `catraca_sid=${cookieBefore}` } });
    assert.equal(replay.status, 303);
  });

  test('login respeita next local e ignora next externo', async () => {
    const b = createBrowser(env.baseUrl);
    const local = await b.postForm('/entrar', { email: SEED.participant, password: SEED.password, next: '/meus-ingressos' });
    assert.equal(local.location, '/meus-ingressos');
    const b2 = createBrowser(env.baseUrl);
    const external = await b2.postForm('/entrar', { email: SEED.participant, password: SEED.password, next: '//evil.example' });
    assert.equal(external.location, '/');
  });

  test('área de organizador: visitante → login, participante → 403, organizador → 200 (CA-F01-06, R13)', async () => {
    const visitor = createBrowser(env.baseUrl);
    const v = await visitor.get('/organizador');
    assert.equal(v.status, 303);
    assert.equal(v.location, '/entrar?next=%2Forganizador');

    const participant = createBrowser(env.baseUrl);
    await participant.login(SEED.participant);
    const p = await participant.get('/organizador');
    assert.equal(p.status, 403);
    assert.match(textOf(p.text), /Acesso restrito a organizadores/);
    assert.doesNotMatch(p.text, /Área do organizador<\/h1>/);

    const organizer = createBrowser(env.baseUrl);
    await organizer.login(SEED.orgA);
    const o = await organizer.get('/organizador');
    assert.equal(o.status, 200);
    assert.match(textOf(o.text), /Área do organizador/);
    assert.match(textOf(o.text), /Ana Organizadora/);
  });

  test('cookie de sessão é HttpOnly e SameSite=Lax', async () => {
    const res = await fetch(`${env.baseUrl}/entrar`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: SEED.orgB, password: SEED.password }),
    });
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('catraca_sid='));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
  });

  test('vitrine vazia e 404 sem dados', async () => {
    const home = await fetch(`${env.baseUrl}/`);
    assert.equal(home.status, 200);
    const missing = await fetch(`${env.baseUrl}/nao-existe`);
    assert.equal(missing.status, 404);
    const apiMissing = await fetch(`${env.baseUrl}/api/nada`);
    assert.equal(apiMissing.status, 404);
    assert.deepEqual(await apiMissing.json(), { error: 'not_found' });
  });
});
