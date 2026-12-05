// Ferramenta de verificação do gateway simulado (contrato F03, C-F03-03/04).
// Roda dentro do container `app`:
//   docker compose exec -T app node src/gateway/probe.js 4000000000000001 4000000000000002 …
// Abre um listener temporário numa porta efêmera, pede uma cobrança por cartão ao gateway
// com callback para http://<PROBE_CALLBACK_HOST>:<porta>/probe, mede o tempo até cada
// webhook, confere a assinatura e imprime uma linha JSON por cartão, na ordem pedida.
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { loadConfig } from '../config.js';
import { isValidSignature, SIGNATURE_HEADER } from './signature.js';

const cards = process.argv.slice(2);
if (cards.length === 0) {
  console.error('uso: node src/gateway/probe.js <cartão de 16 dígitos> [...]');
  process.exit(2);
}

const config = loadConfig();
const callbackHost = process.env.PROBE_CALLBACK_HOST || 'app';
const timeoutMs = Number(process.env.PROBE_TIMEOUT_MS) || 60000;

const pending = new Map(); // chargeId → { resolve }

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const at = performance.now();
    const raw = Buffer.concat(chunks);
    let body = null;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      // corpo inválido: responde 400 e ignora
    }
    const waiter = body && pending.get(body.chargeId);
    if (!waiter) {
      res.writeHead(400).end();
      return;
    }
    pending.delete(body.chargeId);
    waiter.resolve({ at, result: body.result, signatureValid: isValidSignature(raw, req.headers[SIGNATURE_HEADER], config.gatewayWebhookSecret) });
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
  });
});
await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
const callbackUrl = `http://${callbackHost}:${server.address().port}/probe`;

async function probe(card, index) {
  const chargeId = `probe_${randomUUID()}_${index}`;
  const delivered = new Promise((resolve) => {
    pending.set(chargeId, { resolve });
    setTimeout(() => resolve(null), timeoutMs).unref();
  });
  const started = performance.now();
  let status;
  try {
    const res = await fetch(`${config.gatewayUrl}/charges`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chargeId, cardNumber: card, amountCents: 100, callbackUrl }),
    });
    status = res.status;
    await res.arrayBuffer();
  } catch (err) {
    pending.delete(chargeId);
    return { card, error: `gateway inacessível: ${err?.cause?.code ?? err.message}` };
  }
  const accepted202Ms = Math.round(performance.now() - started);
  if (status !== 202) {
    pending.delete(chargeId);
    return { card, status, accepted202Ms, error: 'cobrança não aceita' };
  }
  const webhook = await delivered;
  if (!webhook) return { card, accepted202Ms, error: `webhook não chegou em ${timeoutMs / 1000} s` };
  return {
    card,
    accepted202Ms,
    result: webhook.result,
    seconds: Number(((webhook.at - started) / 1000).toFixed(2)),
    signatureValid: webhook.signatureValid,
  };
}

const lines = await Promise.all(cards.map((card, i) => probe(card, i)));
for (const line of lines) console.log(JSON.stringify(line));
server.close();
process.exit(lines.every((l) => !l.error) ? 0 : 1);
