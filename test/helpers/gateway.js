import http from 'node:http';
import { createGatewayServer } from '../../src/gateway/server.js';
import { isValidSignature } from '../../src/gateway/signature.js';

export const TEST_WEBHOOK_SECRET = 'segredo-de-teste-do-webhook';

// Gateway simulado em processo, numa porta efêmera. delayScale pequeno por padrão:
// 2–5 s viram 2–5 ms (o modo do avaliador, escala 1, não muda).
export async function startTestGateway({ delayScale = 0.001, webhookSecret = TEST_WEBHOOK_SECRET, ...rest } = {}) {
  const gateway = createGatewayServer({ delayScale, webhookSecret, ...rest });
  const server = await gateway.listen(0, '127.0.0.1');
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    webhookSecret,
    charges: gateway.charges,
    close: () => gateway.close(),
  };
}

// prepare para startTestApp: sobe o gateway e aponta a config da app de teste para ele
// (o client lê ctx.config na hora da chamada). O gateway fica em prepare.gateway.
export function withGateway(options = {}) {
  const prepare = async ({ ctx, baseUrl }) => {
    const gateway = await startTestGateway(options);
    ctx.config.gatewayUrl = gateway.url;
    ctx.config.gatewayCallbackUrl = `${baseUrl}/internal/gateway/webhook`;
    ctx.config.gatewayWebhookSecret = gateway.webhookSecret;
    prepare.gateway = gateway;
    return gateway.close;
  };
  return prepare;
}

// Receptor de webhooks para testar o gateway sozinho. respond(n) decide o status da
// n-ésima entrega (1, 2, …); cada entrega fica em `deliveries` com o horário de chegada.
export async function startWebhookReceiver({ secret = TEST_WEBHOOK_SECRET, respond = () => 200 } = {}) {
  const deliveries = [];
  const waiters = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const delivery = {
        at: performance.now(),
        body: JSON.parse(raw.toString('utf8')),
        signature: req.headers['x-gateway-signature'],
        signatureValid: isValidSignature(raw, req.headers['x-gateway-signature'], secret),
      };
      deliveries.push(delivery);
      const status = respond(deliveries.length, delivery);
      res.writeHead(status, { 'content-type': 'application/json' }).end('{}');
      for (const w of waiters.splice(0)) w();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  async function waitFor(count, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (deliveries.length < count) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`esperava ${count} webhook(s), chegaram ${deliveries.length}`);
      await new Promise((resolve) => {
        const t = setTimeout(resolve, left);
        waiters.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    return deliveries;
  }

  return {
    url: `http://127.0.0.1:${server.address().port}/webhook`,
    deliveries,
    waitFor,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
