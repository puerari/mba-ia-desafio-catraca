import express from 'express';
import { isValidSignature, SIGNATURE_HEADER } from '../../../gateway/signature.js';
import { createGatewayClient } from './client.js';

export { isValidCardNumber } from './card.js';

const RESULTS = new Set(['approved', 'declined']);

function parseResult(raw) {
  try {
    const body = JSON.parse(raw.toString('utf8'));
    if (!body || typeof body !== 'object') return null;
    const { chargeId, result } = body;
    if (typeof chargeId !== 'string' || chargeId.trim() === '' || !RESULTS.has(result)) return null;
    return { chargeId, result };
  } catch {
    return null;
  }
}

// F03: cliente do gateway simulado em ctx.gateway e a rota que recebe o resultado.
export default {
  id: 'F03',
  name: 'gateway',
  register({ app, ctx }) {
    ctx.gateway = createGatewayClient({ config: ctx.config, log: ctx.log });

    // Corpo cru: a assinatura é calculada sobre os bytes exatos que o gateway enviou.
    app.post('/internal/gateway/webhook', express.raw({ type: 'application/json', limit: '10kb' }), async (req, res) => {
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!isValidSignature(raw, req.get(SIGNATURE_HEADER), ctx.config.gatewayWebhookSecret)) {
        res.status(401).json({ error: 'invalid_signature' });
        return;
      }
      const payload = parseResult(raw);
      if (!payload) {
        res.status(422).json({ error: 'invalid_request' });
        return;
      }
      try {
        await ctx.gateway.dispatchResult(payload);
      } catch (err) {
        // 500 faz o gateway tentar de novo; por isso os handlers são idempotentes.
        ctx.log.error(`gateway: handler falhou para ${payload.chargeId}`, err);
        res.status(500).json({ error: 'internal_error' });
        return;
      }
      res.json({ ok: true });
    });
  },
};
