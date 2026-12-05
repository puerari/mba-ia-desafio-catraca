import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { signBody } from '../src/gateway/signature.js';
import { sleep, startTestGateway, startWebhookReceiver, TEST_WEBHOOK_SECRET } from './helpers/gateway.js';

let seq = 0;
const newChargeId = () => `chg_teste_${process.pid}_${(seq += 1)}`;

async function postCharge(gatewayUrl, body) {
  const res = await fetch(`${gatewayUrl}/charges`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

const charge = (overrides = {}) => ({ chargeId: newChargeId(), cardNumber: '4000000000000001', amountCents: 35000, ...overrides });

async function getCharge(gatewayUrl, chargeId) {
  const res = await fetch(`${gatewayUrl}/charges/${encodeURIComponent(chargeId)}`);
  return { status: res.status, json: await res.json() };
}

// Porta livre sem ninguém ouvindo (erro de rede na entrega).
async function closedPortUrl() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}/webhook`;
}

describe('F03 serviço do gateway (CA-F03-01, CA-F03-02, CA-F03-03)', () => {
  test('health responde 200', async () => {
    const gw = await startTestGateway();
    try {
      const res = await fetch(`${gw.url}/health`);
      assert.equal(res.status, 200);
    } finally {
      await gw.close();
    }
  });

  test('POST /charges responde 202 em menos de 200 ms mesmo com escala 1 (R06)', async () => {
    const gw = await startTestGateway({ delayScale: 1 });
    const receiver = await startWebhookReceiver();
    try {
      const body = charge({ cardNumber: '4000000000000003', callbackUrl: receiver.url });
      const started = performance.now();
      const res = await postCharge(gw.url, body);
      const elapsed = performance.now() - started;
      assert.equal(res.status, 202);
      assert.deepEqual(res.json, { chargeId: body.chargeId, status: 'processing' });
      assert.ok(elapsed < 200, `202 levou ${elapsed.toFixed(1)} ms`);
      const state = await getCharge(gw.url, body.chargeId);
      assert.equal(state.json.status, 'processing');
      assert.equal(state.json.result, null);
      assert.equal(receiver.deliveries.length, 0);
    } finally {
      await gw.close();
      await receiver.close();
    }
  });

  describe('com escala pequena', () => {
    let gw;
    before(async () => {
      gw = await startTestGateway();
    });
    after(async () => {
      await gw.close();
    });

    for (const [card, result] of [
      ['4000000000000001', 'approved'],
      ['4000000000000002', 'declined'],
      ['4000000000000003', 'approved'],
      ['4000000000000004', 'declined'],
      ['4000000000009999', 'declined'],
    ]) {
      test(`webhook assinado chega com ${result} para o final ${card.slice(-4)}`, async () => {
        const receiver = await startWebhookReceiver();
        try {
          const body = charge({ cardNumber: card, callbackUrl: receiver.url });
          assert.equal((await postCharge(gw.url, body)).status, 202);
          const [delivery] = await receiver.waitFor(1);
          assert.equal(delivery.body.chargeId, body.chargeId);
          assert.equal(delivery.body.result, result);
          assert.ok(!Number.isNaN(Date.parse(delivery.body.decidedAt)), 'decidedAt é data ISO');
          assert.deepEqual(Object.keys(delivery.body).sort(), ['chargeId', 'decidedAt', 'result']);
          assert.match(delivery.signature, /^sha256=[0-9a-f]{64}$/);
          assert.equal(delivery.signatureValid, true);
          assert.equal(delivery.signature, signBody(JSON.stringify(delivery.body), TEST_WEBHOOK_SECRET));
          await sleep(20);
          const state = await getCharge(gw.url, body.chargeId);
          assert.equal(state.json.status, 'delivered');
          assert.equal(state.json.result, result);
          assert.equal(state.json.attempts, 1);
        } finally {
          await receiver.close();
        }
      });
    }

    test('mesmo chargeId duas vezes gera um único webhook', async () => {
      const receiver = await startWebhookReceiver();
      try {
        const body = charge({ callbackUrl: receiver.url });
        const [first, second] = await Promise.all([postCharge(gw.url, body), postCharge(gw.url, body)]);
        assert.equal(first.status, 202);
        assert.equal(second.status, 202);
        await receiver.waitFor(1);
        await sleep(30);
        // Repetir depois da entrega também não gera outro resultado.
        const third = await postCharge(gw.url, { ...body, cardNumber: '4000000000000002' });
        assert.equal(third.status, 202);
        assert.deepEqual(third.json, { chargeId: body.chargeId, status: 'delivered' });
        await sleep(150);
        assert.equal(receiver.deliveries.length, 1);
        assert.equal(receiver.deliveries[0].body.result, 'approved');
      } finally {
        await receiver.close();
      }
    });

    test('callback que falha recebe nova tentativa', async () => {
      const receiver = await startWebhookReceiver({ respond: (n) => (n === 1 ? 500 : 200) });
      try {
        const body = charge({ callbackUrl: receiver.url });
        assert.equal((await postCharge(gw.url, body)).status, 202);
        const [firstTry, secondTry] = await receiver.waitFor(2);
        assert.deepEqual(secondTry.body, firstTry.body, 'a nova tentativa reenvia o mesmo resultado');
        assert.equal(secondTry.signatureValid, true);
        await sleep(100);
        assert.equal(receiver.deliveries.length, 2, 'depois do 200 não há mais tentativas');
        const state = await getCharge(gw.url, body.chargeId);
        assert.equal(state.json.status, 'delivered');
        assert.equal(state.json.attempts, 2);
      } finally {
        await receiver.close();
      }
    });

    test('callback que sempre falha é tentado 6 vezes e a cobrança fica failed', async () => {
      const receiver = await startWebhookReceiver({ respond: () => 503 });
      try {
        const body = charge({ callbackUrl: receiver.url });
        assert.equal((await postCharge(gw.url, body)).status, 202);
        await receiver.waitFor(6);
        await sleep(150);
        assert.equal(receiver.deliveries.length, 6);
        const state = await getCharge(gw.url, body.chargeId);
        assert.equal(state.json.status, 'failed');
        assert.equal(state.json.attempts, 6);
      } finally {
        await receiver.close();
      }
    });

    test('erro de rede na entrega também é tentado de novo até failed', async () => {
      const body = charge({ callbackUrl: await closedPortUrl() });
      assert.equal((await postCharge(gw.url, body)).status, 202);
      const deadline = Date.now() + 3000;
      let state;
      do {
        await sleep(20);
        state = await getCharge(gw.url, body.chargeId);
      } while (state.json.status === 'processing' && Date.now() < deadline);
      assert.equal(state.json.status, 'failed');
      assert.equal(state.json.attempts, 6);
    });

    test('corpo inválido → 422 invalid_request', async () => {
      const valid = charge({ callbackUrl: 'http://127.0.0.1:9/webhook' });
      const invalids = [
        { ...valid, chargeId: '' },
        { ...valid, chargeId: '   ' },
        { ...valid, chargeId: 42 },
        { ...valid, cardNumber: '123' },
        { ...valid, cardNumber: '40000000000000011' },
        { ...valid, cardNumber: '400000000000000a' },
        { ...valid, cardNumber: 4000000000000001 },
        { ...valid, amountCents: 0 },
        { ...valid, amountCents: -100 },
        { ...valid, amountCents: 10.5 },
        { ...valid, amountCents: '100' },
        { ...valid, callbackUrl: 'ftp://127.0.0.1/x' },
        { ...valid, callbackUrl: 'não é url' },
        { chargeId: valid.chargeId },
        [],
        '{"chargeId":',
      ];
      for (const body of invalids) {
        const res = await postCharge(gw.url, body);
        assert.equal(res.status, 422, `esperava 422 para ${JSON.stringify(body)}`);
        assert.deepEqual(res.json, { error: 'invalid_request' });
      }
      assert.equal((await getCharge(gw.url, valid.chargeId)).status, 404, 'cobrança inválida não é registrada');
    });
  });

  test('escala 1 de verdade: final 0001 chega entre 2 e 5 s (CA-F03-01)', { timeout: 15000 }, async () => {
    const gw = await startTestGateway({ delayScale: 1 });
    const receiver = await startWebhookReceiver();
    try {
      const body = charge({ cardNumber: '4000000000000001', callbackUrl: receiver.url });
      const started = performance.now();
      assert.equal((await postCharge(gw.url, body)).status, 202);
      const [delivery] = await receiver.waitFor(1, 8000);
      const seconds = (delivery.at - started) / 1000;
      assert.equal(delivery.body.result, 'approved');
      assert.ok(seconds >= 2 && seconds <= 5, `chegou em ${seconds.toFixed(2)} s`);
    } finally {
      await gw.close();
      await receiver.close();
    }
  });
});
