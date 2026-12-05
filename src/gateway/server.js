import express from 'express';
import { decide, pickDelayMs } from './rules.js';
import { signBody } from './signature.js';

// Gateway de pagamento simulado: processo separado que só conversa por HTTP.
// POST /charges responde 202 na hora e agenda a decisão; o resultado vai depois,
// por webhook assinado, para o callbackUrl informado na cobrança.

// Espera entre tentativas de entrega do webhook (multiplicada por min(delayScale, 1)).
export const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 16000];
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
const DELIVERY_TIMEOUT_MS = 10000;

const silentLog = { info() {}, error() {} };

function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function validCharge(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const { chargeId, cardNumber, amountCents, callbackUrl } = body;
  return (
    typeof chargeId === 'string' &&
    chargeId.trim() !== '' &&
    chargeId.length <= 200 &&
    typeof cardNumber === 'string' &&
    /^\d{16}$/.test(cardNumber) &&
    Number.isInteger(amountCents) &&
    amountCents > 0 &&
    isHttpUrl(callbackUrl)
  );
}

export function createGatewayServer({ delayScale = 1, webhookSecret, log = silentLog, fetchImpl = fetch, random = Math.random } = {}) {
  if (!webhookSecret) throw new Error('webhookSecret é obrigatório');
  if (!(delayScale > 0)) throw new Error(`delayScale precisa ser > 0, recebeu ${delayScale}`);

  const charges = new Map();
  const timers = new Set();
  const retryScale = Math.min(delayScale, 1);
  let closed = false;
  let server = null;

  function later(ms, fn) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!closed) fn();
    }, ms);
    timers.add(timer);
  }

  async function postWebhook(charge, rawBody) {
    try {
      const res = await fetchImpl(charge.callbackUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-gateway-signature': signBody(rawBody, webhookSecret) },
        body: rawBody,
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });
      await res.arrayBuffer().catch(() => {});
      return res.ok ? null : `HTTP ${res.status}`;
    } catch (err) {
      return err?.cause?.code ?? err?.name ?? 'erro de rede';
    }
  }

  async function deliver(charge, rawBody) {
    if (closed) return;
    charge.attempts += 1;
    const failure = await postWebhook(charge, rawBody);
    if (closed) return;
    if (failure === null) {
      charge.status = 'delivered';
      log.info(`gateway: webhook ${charge.chargeId} entregue (${charge.result}, tentativa ${charge.attempts})`);
      return;
    }
    if (charge.attempts >= MAX_ATTEMPTS) {
      charge.status = 'failed';
      log.error(`gateway: webhook ${charge.chargeId} failed após ${charge.attempts} tentativas (${failure})`);
      return;
    }
    const waitMs = RETRY_DELAYS_MS[charge.attempts - 1] * retryScale;
    log.info(`gateway: webhook ${charge.chargeId} falhou (${failure}), tentativa ${charge.attempts + 1} em ${waitMs} ms`);
    later(waitMs, () => deliver(charge, rawBody));
  }

  function decideAndDeliver(charge) {
    charge.decidedAt = new Date().toISOString();
    const rawBody = JSON.stringify({ chargeId: charge.chargeId, result: charge.result, decidedAt: charge.decidedAt });
    deliver(charge, rawBody);
  }

  const app = express();
  app.disable('x-powered-by');

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.post('/charges', express.json({ limit: '10kb' }), (req, res) => {
    if (!validCharge(req.body)) {
      res.status(422).json({ error: 'invalid_request' });
      return;
    }
    const { chargeId, cardNumber, amountCents, callbackUrl } = req.body;
    const existing = charges.get(chargeId);
    if (existing) {
      // Idempotente: a mesma cobrança não agenda de novo nem gera segundo resultado.
      res.status(202).json({ chargeId, status: existing.status });
      return;
    }
    const rule = decide(cardNumber);
    const delayMs = pickDelayMs(rule, delayScale, random);
    const charge = {
      chargeId,
      cardLast4: cardNumber.slice(-4),
      amountCents,
      callbackUrl,
      result: rule.result,
      status: 'processing',
      attempts: 0,
      decidedAt: null,
    };
    charges.set(chargeId, charge);
    later(delayMs, () => decideAndDeliver(charge));
    log.info(`gateway: cobrança ${chargeId} (final ${charge.cardLast4}) → ${rule.result} em ${(delayMs / 1000).toFixed(2)} s`);
    res.status(202).json({ chargeId, status: 'processing' });
  });

  app.get('/charges/:chargeId', (req, res) => {
    const charge = charges.get(req.params.chargeId);
    if (!charge) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const { chargeId, status, result, attempts, decidedAt } = charge;
    res.json({ chargeId, status, result: status === 'processing' ? null : result, attempts, decidedAt });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  // JSON malformado (ou grande demais) também é cobrança inválida.
  // Express reconhece o handler de erro pela aridade 4.
  app.use((err, _req, res, _next) => {
    const status = err.status && err.status < 500 ? 422 : 500;
    if (status === 500) log.error('gateway: erro não tratado', err);
    res.status(status).json({ error: status === 422 ? 'invalid_request' : 'internal_error' });
  });

  return {
    app,
    charges,
    listen(port = 0, host = '0.0.0.0') {
      return new Promise((resolve, reject) => {
        server = app.listen(port, host, (err) => (err ? reject(err) : resolve(server)));
      });
    },
    async close() {
      closed = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      if (server) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(() => resolve()));
        server = null;
      }
    },
  };
}
