import { createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { toIsoWithOffset } from '../../lib/dates.js';

// F05 — API de parceiros (contrato fixo do brief).
// Router em /api/partner com a chave conferida PRIMEIRO, em toda rota (inclusive as que
// não existem): sem chave ou com chave errada → 401, antes de olhar o corpo (regra 6).
// O JSON só é lido na rota de compra, depois da chave; erro de parse vira 422.

export const API_KEY_HEADER = 'X-Api-Key';

const ERROR_STATUS = Object.freeze({
  invalid_request: 422,
  event_not_available: 404,
  sold_out: 409,
});

const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest();

// Compara os SHA-256 (sempre 32 bytes) com timingSafeEqual: não vaza conteúdo nem tamanho.
export function isValidApiKey(given, expected) {
  if (typeof given !== 'string' || given === '' || typeof expected !== 'string' || expected === '') return false;
  return timingSafeEqual(sha256(given), sha256(expected));
}

const sendError = (res, status, error) => res.status(status).json({ error });

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export default {
  id: 'F05',
  name: 'partner-api',
  register({ app, ctx }) {
    if (!ctx.events || !ctx.tickets) throw new Error('F05 precisa de ctx.events (F02) e ctx.tickets (F04) registrados antes');

    const router = express.Router();

    // 1º: a chave. Lida de ctx.config na hora da requisição.
    router.use((req, res, next) => {
      if (!isValidApiKey(req.get(API_KEY_HEADER), ctx.config.partnerApiKey)) return sendError(res, 401, 'unauthorized');
      next();
    });

    // GET /api/partner/events — publicados e não cancelados (R02), com as vagas de R05.
    router.get('/events', async (_req, res) => {
      const events = await ctx.events.listOnSale();
      const body = await Promise.all(
        events.map(async (event) => {
          const availability = await ctx.tickets.availability(event.id);
          return {
            id: event.id,
            name: event.name,
            startsAt: toIsoWithOffset(event.startsAt),
            priceCents: event.priceCents,
            availableSeats: availability?.available ?? 0,
          };
        }),
      );
      res.status(200).json(body);
    });

    // Corpo JSON só aqui, depois da chave. Qualquer falha de leitura do corpo (JSON
    // malformado, grande demais, charset desconhecido) é corpo inválido → 422.
    const readJson = express.json({ limit: '10kb' });
    const jsonBody = (req, res, next) => {
      readJson(req, res, (err) => {
        if (err) return sendError(res, 422, 'invalid_request');
        next();
      });
    };

    // POST /api/partner/events/:eventId/purchases — 202 pendente (R06). A F04 verifica na
    // ordem corpo → evento → vaga, com o evento travado (R07): 422 → 404 → 409.
    router.post('/events/:eventId/purchases', jsonBody, async (req, res) => {
      if (!isPlainObject(req.body)) return sendError(res, 422, 'invalid_request');
      const { buyerEmail, cardNumber } = req.body;
      const result = await ctx.tickets.purchase({
        eventId: req.params.eventId,
        channel: 'partner',
        buyerEmail,
        cardNumber,
      });
      if (!result.ok) {
        const status = ERROR_STATUS[result.error];
        if (!status) throw new Error(`F05: erro de compra inesperado: ${result.error}`);
        return sendError(res, status, result.error);
      }
      const { ticket } = result;
      res.status(202).json({ ticketId: ticket.id, code: ticket.code, status: ticket.status });
    });

    // GET /api/partner/tickets/:ticketId — ingresso de qualquer canal (R09).
    router.get('/tickets/:ticketId', async (req, res) => {
      const ticket = await ctx.tickets.getById(req.params.ticketId);
      if (!ticket) return sendError(res, 404, 'ticket_not_found');
      res.status(200).json({
        ticketId: ticket.id,
        code: ticket.code,
        eventId: ticket.eventId,
        status: ticket.status,
        checkedIn: ticket.checkedIn,
      });
    });

    // Rota desconhecida com chave válida segue para o 404 JSON da F01 ({"error":"not_found"}).
    app.use('/api/partner', router);
  },
};
