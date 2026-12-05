import { parseLocalDateTime } from '../../lib/dates.js';
import { newId } from '../../lib/ids.js';
import { parsePriceToCents } from '../../lib/money.js';
import { field } from '../../lib/validation.js';

// Serviço de eventos (F02), publicado em ctx.events. Consumido por F04 (compra),
// F05 (API de parceiros), F06 (check-in e painel) e F07 (cancelamento).

export const STATUS_LABELS = Object.freeze({ draft: 'Rascunho', published: 'Publicado', cancelled: 'Cancelado' });

export const MESSAGES = Object.freeze({
  nameRequired: 'Informe o nome do evento.',
  venueRequired: 'Informe o local.',
  startsAtRequired: 'Informe a data e hora de início.',
  startsAtPast: 'A data de início precisa estar no futuro.',
  capacityInvalid: 'A lotação precisa ser um número inteiro maior ou igual a 1.',
  priceInvalid: 'O preço precisa ser maior que zero.',
  cancelledEdit: 'Evento cancelado não pode ser editado.',
  cancelledPublish: 'Evento cancelado não pode ser publicado.',
  alreadyPublished: 'O evento já está publicado.',
  capacityBelowOccupied: (occupied) => `A lotação não pode ficar menor que as vagas ocupadas (${occupied}).`,
});

// Limite das colunas integer do Postgres: acima disso o INSERT falharia com erro 500.
const PG_INT_MAX = 2_147_483_647;

export function toEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    organizerId: row.organizer_id,
    name: row.name,
    venue: row.venue,
    startsAt: row.starts_at,
    capacity: row.capacity,
    priceCents: row.price_cents,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
    cancelledAt: row.cancelled_at,
  };
}

// R01: nome, local, início no futuro, lotação inteira >= 1, preço > 0.
// input traz as strings do formulário { name, venue, startsAt, capacity, price }.
export function validate(input, { now = new Date() } = {}) {
  const errors = [];
  const name = field(input, 'name');
  const venue = field(input, 'venue');
  const startsAtRaw = field(input, 'startsAt');
  const capacityRaw = field(input, 'capacity');
  const priceRaw = field(input, 'price');

  if (!name) errors.push(MESSAGES.nameRequired);
  if (!venue) errors.push(MESSAGES.venueRequired);

  const startsAt = startsAtRaw ? parseLocalDateTime(startsAtRaw) : null;
  if (!startsAt) errors.push(MESSAGES.startsAtRequired);
  else if (startsAt.getTime() <= now.getTime()) errors.push(MESSAGES.startsAtPast);

  let capacity = null;
  if (/^\d+$/.test(capacityRaw)) capacity = Number.parseInt(capacityRaw, 10);
  if (capacity === null || capacity < 1 || capacity > PG_INT_MAX) {
    capacity = null;
    errors.push(MESSAGES.capacityInvalid);
  }

  let priceCents = parsePriceToCents(priceRaw);
  if (priceCents === null || priceCents <= 0 || priceCents > PG_INT_MAX) {
    priceCents = null;
    errors.push(MESSAGES.priceInvalid);
  }

  return { values: { name, venue, startsAt, capacity, priceCents }, errors };
}

export function createEventsService(db) {
  // Vagas ocupadas (R05). A F04 registra a implementação real; até lá, nenhuma.
  let occupancyCounter = async () => 0;

  function setOccupancyCounter(fn) {
    if (typeof fn !== 'function') throw new TypeError('setOccupancyCounter espera uma função (client, eventId) => Promise<int>');
    occupancyCounter = fn;
  }

  // Trava a linha do evento dentro da transação do chamador. Toda operação que depende
  // da lotação (compra, edição de lotação, cancelamento) passa por aqui antes de contar.
  async function lockForUpdate(client, id) {
    const { rows } = await client.query('SELECT * FROM events WHERE id = $1 FOR UPDATE', [id]);
    return toEvent(rows[0]);
  }

  async function create(organizerId, input) {
    const { values, errors } = validate(input);
    if (errors.length > 0) return { ok: false, errors };
    const { rows } = await db.query(
      `INSERT INTO events(id, organizer_id, name, venue, starts_at, capacity, price_cents, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft')
       RETURNING *`,
      [newId('evt'), organizerId, values.name, values.venue, values.startsAt, values.capacity, values.priceCents],
    );
    return { ok: true, event: toEvent(rows[0]) };
  }

  async function update(organizerId, eventId, input) {
    return db.tx(async (client) => {
      const current = await lockForUpdate(client, eventId);
      if (!current || current.organizerId !== organizerId) return { ok: false, notFound: true };
      if (current.status === 'cancelled') return { ok: false, errors: [MESSAGES.cancelledEdit] };

      const { values, errors } = validate(input);
      if (values.capacity !== null) {
        // R03: comparado com a contagem feita com o evento travado, na mesma transação.
        const occupied = Number(await occupancyCounter(client, eventId)) || 0;
        if (values.capacity < occupied) errors.push(MESSAGES.capacityBelowOccupied(occupied));
      }
      if (errors.length > 0) return { ok: false, errors };

      // O preço novo vale só para compras futuras: cada ingresso guarda o preço pago (F04).
      const { rows } = await client.query(
        `UPDATE events
            SET name = $2, venue = $3, starts_at = $4, capacity = $5, price_cents = $6, updated_at = now()
          WHERE id = $1
        RETURNING *`,
        [eventId, values.name, values.venue, values.startsAt, values.capacity, values.priceCents],
      );
      return { ok: true, event: toEvent(rows[0]) };
    });
  }

  async function publish(organizerId, eventId) {
    return db.tx(async (client) => {
      const current = await lockForUpdate(client, eventId);
      if (!current || current.organizerId !== organizerId) return { ok: false, notFound: true };
      if (current.status === 'cancelled') return { ok: false, errors: [MESSAGES.cancelledPublish] };
      if (current.status === 'published') return { ok: false, errors: [MESSAGES.alreadyPublished] };
      const { rows } = await client.query(
        `UPDATE events
            SET status = 'published', published_at = now(), updated_at = now()
          WHERE id = $1 AND status = 'draft'
        RETURNING *`,
        [eventId],
      );
      return { ok: true, event: toEvent(rows[0]) };
    });
  }

  async function getById(id) {
    const { rows } = await db.query('SELECT * FROM events WHERE id = $1', [id]);
    return toEvent(rows[0]);
  }

  async function getOwned(organizerId, id) {
    const { rows } = await db.query('SELECT * FROM events WHERE id = $1 AND organizer_id = $2', [id, organizerId]);
    return toEvent(rows[0]);
  }

  // Mais recentes primeiro pela sequência de criação (migração F02-002), não pelo relógio:
  // created_at pode empatar ou recuar entre dois INSERTs.
  async function listByOrganizer(organizerId) {
    const { rows } = await db.query(
      'SELECT * FROM events WHERE organizer_id = $1 ORDER BY created_seq DESC',
      [organizerId],
    );
    return rows.map(toEvent);
  }

  // R02: só publicado (e, portanto, não cancelado). Fonte da vitrine e da API de parceiros.
  async function listOnSale() {
    const { rows } = await db.query("SELECT * FROM events WHERE status = 'published' ORDER BY starts_at, id");
    return rows.map(toEvent);
  }

  function isOnSale(event) {
    return Boolean(event) && event.status === 'published';
  }

  return {
    STATUS_LABELS,
    validate,
    create,
    update,
    publish,
    getById,
    getOwned,
    listByOrganizer,
    listOnSale,
    isOnSale,
    lockForUpdate,
    setOccupancyCounter,
  };
}
