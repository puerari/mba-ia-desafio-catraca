import { newId, randomCode } from '../../lib/ids.js';
import { isValidEmail } from '../../lib/validation.js';
import { isValidCardNumber } from '../gateway/card.js';

// Serviço de ingressos (F04), publicado em ctx.tickets. Consumido por F05 (API de
// parceiros), F06 (check-in e painel) e F07 (cancelamento).

export const STATUS_LABELS = Object.freeze({
  pending: 'pendente',
  confirmed: 'confirmado',
  declined: 'recusado',
  cancelled: 'cancelado',
  refunded: 'estornado',
});

// Status que ocupam vaga (R05).
export const OCCUPYING_STATUSES = Object.freeze(['pending', 'confirmed']);

const CODE_ATTEMPTS = 10;

export function toTicket(row) {
  if (!row) return null;
  return {
    id: row.id,
    eventId: row.event_id,
    code: row.code,
    status: row.status,
    channel: row.channel,
    userId: row.user_id,
    buyerEmail: row.buyer_email,
    priceCents: row.price_cents,
    checkedIn: row.checked_in_at !== null && row.checked_in_at !== undefined,
    checkedInAt: row.checked_in_at ?? null,
    createdAt: row.created_at,
  };
}

// db: ctx.db; events: ctx.events (lockForUpdate, isOnSale); gateway: ctx.gateway (requestCharge).
export function createTicketsService({ db, events, gateway, log }) {
  // Vagas ocupadas = pendentes + confirmados (R05). Recebe o client da transação de quem
  // chama, que já travou a linha do evento (compra, edição de lotação, cancelamento).
  async function countOccupied(client, eventId) {
    const { rows } = await client.query(
      "SELECT count(*) AS n FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed')",
      [eventId],
    );
    return rows[0].n;
  }

  // Insere o ingresso com um código novo; colisão no UNIQUE(code) → tenta outro código.
  async function insertTicket(client, values) {
    for (let i = 0; i < CODE_ATTEMPTS; i += 1) {
      const { rows } = await client.query(
        `INSERT INTO tickets(id, event_id, code, status, channel, user_id, buyer_email, price_cents, card_last4)
         VALUES ($1, $2, $3, 'pending', $4, $5, $6, $7, $8)
         ON CONFLICT (code) DO NOTHING
         RETURNING *`,
        [newId('tkt'), values.eventId, randomCode(), values.channel, values.userId, values.buyerEmail, values.priceCents, values.cardLast4],
      );
      if (rows.length > 0) return toTicket(rows[0]);
    }
    throw new Error(`não foi possível gerar um código de ingresso único em ${CODE_ATTEMPTS} tentativas`);
  }

  // Compra de um ingresso (R06, R07). Ordem das verificações: invalid_request →
  // event_not_available → sold_out. A contagem e a inserção acontecem na mesma transação,
  // com a linha do evento travada: duas compras do mesmo evento nunca contam ao mesmo tempo.
  async function purchase({ eventId, channel, userId = null, buyerEmail, cardNumber } = {}) {
    if (!isValidEmail(buyerEmail) || !isValidCardNumber(cardNumber)) return { ok: false, error: 'invalid_request' };
    if (channel !== 'storefront' && channel !== 'partner') throw new TypeError(`canal inválido: ${channel}`);

    const outcome = await db.tx(async (client) => {
      const event = await events.lockForUpdate(client, String(eventId ?? ''));
      if (!events.isOnSale(event)) return { ok: false, error: 'event_not_available' }; // R02
      const occupied = await countOccupied(client, event.id);
      if (occupied >= event.capacity) return { ok: false, error: 'sold_out' }; // R07
      const ticket = await insertTicket(client, {
        eventId: event.id,
        channel,
        userId,
        buyerEmail,
        priceCents: event.priceCents, // preço vigente nesta compra (R03, R12)
        cardLast4: cardNumber.slice(-4),
      });
      return { ok: true, ticket };
    });

    if (outcome.ok) {
      // Só depois do COMMIT (o webhook pode chegar antes de quem pediu terminar) e sem
      // esperar: a compra é respondida pendente, o resultado vem pelo webhook (R06).
      const { ticket } = outcome;
      Promise.resolve()
        .then(() => gateway.requestCharge({ chargeId: ticket.id, cardNumber, amountCents: ticket.priceCents }))
        .then((accepted) => {
          if (accepted === false) log.error(`tickets: cobrança do ingresso ${ticket.id} não foi aceita pelo gateway`);
        })
        .catch((err) => log.error(`tickets: falha ao pedir a cobrança do ingresso ${ticket.id}`, err));
    }
    return outcome;
  }

  // Handler de ctx.gateway.onResult (R08). Só muda ingresso pendente: se ele já saiu de
  // pendente (ex.: cancelado pela F07), a resposta tardia não muda nada (R11). Idempotente.
  async function applyGatewayResult({ chargeId, result }) {
    const status = result === 'approved' ? 'confirmed' : 'declined';
    const { rows } = await db.query(
      `UPDATE tickets SET status = $2, updated_at = now()
        WHERE id = $1 AND status = 'pending'
      RETURNING *`,
      [chargeId, status],
    );
    return { changed: rows.length > 0, ticket: toTicket(rows[0]) };
  }

  // { capacity, occupied, available } (R05); null se o evento não existe.
  async function availability(eventId, client = db) {
    const { rows } = await client.query('SELECT capacity, status FROM events WHERE id = $1', [eventId]);
    if (rows.length === 0) return null;
    const { capacity, status } = rows[0];
    const occupied = await countOccupied(client, eventId);
    const available = status === 'cancelled' ? 0 : Math.max(0, capacity - occupied);
    return { capacity, occupied, available };
  }

  async function countsByStatus(eventId) {
    const { rows } = await db.query('SELECT status, count(*) AS n FROM tickets WHERE event_id = $1 GROUP BY status', [eventId]);
    const counts = { pending: 0, confirmed: 0, declined: 0, cancelled: 0, refunded: 0 };
    for (const row of rows) counts[row.status] = row.n;
    return counts;
  }

  async function getById(id) {
    const { rows } = await db.query('SELECT * FROM tickets WHERE id = $1', [String(id ?? '')]);
    return toTicket(rows[0]);
  }

  async function findByCodeForEvent(eventId, code) {
    const normalized = String(code ?? '').trim().toUpperCase();
    if (!normalized) return null;
    const { rows } = await db.query('SELECT * FROM tickets WHERE event_id = $1 AND code = $2', [String(eventId ?? ''), normalized]);
    return toTicket(rows[0]);
  }

  // Ingressos do participante, mais recentes primeiro (pela sequência de criação).
  async function listByUser(userId) {
    const { rows } = await db.query(
      `SELECT t.*, e.name AS event_name, e.starts_at AS event_starts_at
         FROM tickets t JOIN events e ON e.id = t.event_id
        WHERE t.user_id = $1
        ORDER BY t.created_seq DESC`,
      [userId],
    );
    return rows.map((row) => ({ ...toTicket(row), eventName: row.event_name, eventStartsAt: row.event_starts_at }));
  }

  return {
    STATUS_LABELS,
    purchase,
    applyGatewayResult,
    availability,
    countOccupied,
    countsByStatus,
    getById,
    findByCodeForEvent,
    listByUser,
  };
}
