import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { isValidCardNumber } from '../src/app/features/gateway/card.js';
import { signBody } from '../src/gateway/signature.js';
import { startTestApp } from './helpers/env.js';
import { sleep, TEST_WEBHOOK_SECRET, withGateway } from './helpers/gateway.js';

describe('F03 isValidCardNumber (CA-F03-04)', () => {
  test('aceita só string com exatamente 16 dígitos', () => {
    assert.equal(isValidCardNumber('4000000000000001'), true);
    assert.equal(isValidCardNumber('4000000000009999'), true);
    for (const value of ['123', '40000000000000011', '400000000000000a', '4000 0000 0000 0001', ' 4000000000000001', '', 4000000000000001, null, undefined, ['4000000000000001']]) {
      assert.equal(isValidCardNumber(value), false, `deveria recusar ${JSON.stringify(value)}`);
    }
  });
});

describe('F03 gateway na aplicação (CA-F03-02, CA-F03-03, CX-02)', () => {
  let env;
  let prepare;
  let seq = 0;
  const newChargeId = () => `chg_app_${process.pid}_${(seq += 1)}`;

  before(async () => {
    prepare = withGateway();
    env = await startTestApp({ prepare });
  });
  after(async () => {
    await env.close();
  });

  function postWebhook(body, headers = {}) {
    return fetch(`${env.baseUrl}/internal/gateway/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });
  }

  // Coleta os resultados entregues aos handlers até ter os chargeIds esperados.
  function collectResults() {
    const results = new Map();
    const unsubscribe = env.ctx.gateway.onResult(async ({ chargeId, result }) => {
      results.set(chargeId, result);
    });
    async function waitFor(ids, timeoutMs = 3000) {
      const deadline = Date.now() + timeoutMs;
      while (!ids.every((id) => results.has(id))) {
        if (Date.now() > deadline) throw new Error(`resultados não chegaram: ${ids.filter((id) => !results.has(id)).join(', ')}`);
        await sleep(10);
      }
      return results;
    }
    return { results, waitFor, unsubscribe };
  }

  test('webhook sem assinatura ou com assinatura errada → 401', async () => {
    const body = JSON.stringify({ chargeId: 'x', result: 'approved' });
    for (const headers of [{}, { 'x-gateway-signature': 'sha256=00' }, { 'x-gateway-signature': signBody(body, 'outro-segredo') }, { 'x-gateway-signature': signBody(body, TEST_WEBHOOK_SECRET).replace('sha256=', '') }]) {
      const res = await postWebhook(body, headers);
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { error: 'invalid_signature' });
    }
    // Assinatura válida para outro corpo também não vale.
    const res = await postWebhook(body.replace('approved', 'declined'), { 'x-gateway-signature': signBody(body, TEST_WEBHOOK_SECRET) });
    assert.equal(res.status, 401);
    // Sem content-type JSON o corpo cru não é lido: assinatura não confere.
    const form = await fetch(`${env.baseUrl}/internal/gateway/webhook`, { method: 'POST', body: 'chargeId=x', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-gateway-signature': signBody('chargeId=x', TEST_WEBHOOK_SECRET) } });
    assert.equal(form.status, 401);
  });

  test('webhook assinado com corpo inválido → 422', async () => {
    for (const body of ['{"chargeId":"x","result":"talvez"}', '{"chargeId":"","result":"approved"}', '{"result":"approved"}', 'null', '{"chargeId":']) {
      const res = await postWebhook(body, { 'x-gateway-signature': signBody(body, TEST_WEBHOOK_SECRET) });
      assert.equal(res.status, 422, `esperava 422 para ${body}`);
      assert.deepEqual(await res.json(), { error: 'invalid_request' });
    }
  });

  test('webhook assinado e válido chama os handlers e responde 200', async () => {
    const { results, unsubscribe } = collectResults();
    try {
      const body = JSON.stringify({ chargeId: 'chg_manual', result: 'approved', decidedAt: new Date().toISOString() });
      const res = await postWebhook(body, { 'x-gateway-signature': signBody(body, TEST_WEBHOOK_SECRET) });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true });
      assert.equal(results.get('chg_manual'), 'approved');
    } finally {
      unsubscribe();
    }
  });

  test('requestCharge de ponta a ponta entrega approved (0001) e declined (0002, outro final) a onResult', async () => {
    const { waitFor, unsubscribe } = collectResults();
    try {
      const cards = { approved: '4000000000000001', declined: '4000000000000002', other: '4000000000009999' };
      const ids = { approved: newChargeId(), declined: newChargeId(), other: newChargeId() };
      const accepted = await Promise.all(
        Object.keys(cards).map((k) => env.ctx.gateway.requestCharge({ chargeId: ids[k], cardNumber: cards[k], amountCents: 35000 })),
      );
      assert.deepEqual(accepted, [true, true, true]);
      const results = await waitFor(Object.values(ids));
      assert.equal(results.get(ids.approved), 'approved');
      assert.equal(results.get(ids.declined), 'declined');
      assert.equal(results.get(ids.other), 'declined');
    } finally {
      unsubscribe();
    }
  });

  test('requestCharge não espera o resultado (R06)', async () => {
    const chargeId = newChargeId();
    const started = performance.now();
    assert.equal(await env.ctx.gateway.requestCharge({ chargeId, cardNumber: '4000000000000003', amountCents: 100 }), true);
    assert.ok(performance.now() - started < 500);
    assert.equal(prepare.gateway.charges.get(chargeId).cardLast4, '0003');
  });

  test('handler que lança → 500, e o gateway tenta de novo até o handler aceitar', async () => {
    const failing = env.ctx.gateway.onResult(async () => {
      throw new Error('falha simulada');
    });
    const body = JSON.stringify({ chargeId: 'chg_falha', result: 'declined' });
    const res = await postWebhook(body, { 'x-gateway-signature': signBody(body, TEST_WEBHOOK_SECRET) });
    assert.equal(res.status, 500);
    failing();

    // De ponta a ponta: o primeiro webhook falha no handler, a nova tentativa entrega.
    let calls = 0;
    const flaky = env.ctx.gateway.onResult(async () => {
      calls += 1;
      if (calls === 1) throw new Error('falha só na primeira vez');
    });
    try {
      const chargeId = newChargeId();
      assert.equal(await env.ctx.gateway.requestCharge({ chargeId, cardNumber: '4000000000000001', amountCents: 100 }), true);
      const charge = prepare.gateway.charges.get(chargeId);
      const deadline = Date.now() + 3000;
      while (charge.status === 'processing' && Date.now() < deadline) await sleep(10);
      assert.equal(charge.status, 'delivered');
      assert.equal(charge.attempts, 2);
      assert.equal(calls, 2);
    } finally {
      flaky();
    }
  });

  test('requestCharge devolve false sem lançar: cobrança inválida e gateway fora do ar', async () => {
    assert.equal(await env.ctx.gateway.requestCharge({ chargeId: newChargeId(), cardNumber: '123', amountCents: 100 }), false);

    const server = http.createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const deadUrl = `http://127.0.0.1:${server.address().port}`;
    await new Promise((resolve) => server.close(resolve));
    const original = env.ctx.config.gatewayUrl;
    env.ctx.config.gatewayUrl = deadUrl;
    try {
      assert.equal(await env.ctx.gateway.requestCharge({ chargeId: newChargeId(), cardNumber: '4000000000000001', amountCents: 100 }), false);
    } finally {
      env.ctx.config.gatewayUrl = original;
    }
  });
});
