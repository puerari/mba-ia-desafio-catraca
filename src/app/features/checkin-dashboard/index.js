import { html } from '../../http/html.js';
import { formatBRL } from '../../lib/money.js';
import { field } from '../../lib/validation.js';

// F06 — Check-in e painel.
// Publica ctx.checkin e ctx.dashboard e acrescenta duas seções à página de gestão da F02
// (slot 'management'): o painel (ordem 10) e o check-in (ordem 20), com a rota
// POST /organizador/eventos/:id/checkin.

// Mensagens de R10, na ordem em que são avaliadas (vale a primeira situação verdadeira).
export const CHECKIN_MESSAGES = Object.freeze({
  invalid: 'Ingresso inválido para este evento',
  cancelled: 'Evento cancelado',
  notConfirmed: 'Ingresso não confirmado',
  used: 'Ingresso já utilizado',
  allowed: 'Entrada liberada',
});

// Linhas do painel (R12), nesta ordem e com estes rótulos.
export const DASHBOARD_ROWS = Object.freeze([
  { metric: 'confirmed', label: 'Confirmados', value: (d) => d.confirmed },
  { metric: 'pending', label: 'Pendentes', value: (d) => d.pending },
  { metric: 'checkins', label: 'Check-ins', value: (d) => d.checkins },
  { metric: 'available', label: 'Vagas disponíveis', value: (d) => d.available },
  { metric: 'revenue', label: 'Receita', value: (d) => formatBRL(d.revenueCents) },
  { metric: 'refunded', label: 'Estornados', value: (d) => d.refunded },
]);

// Mesma normalização de ctx.tickets.findByCodeForEvent: aparado e em maiúsculas.
export function normalizeCode(rawCode) {
  return String(rawCode ?? '').trim().toUpperCase();
}

function outcome(kind) {
  return { kind, message: CHECKIN_MESSAGES[kind], allowed: kind === 'allowed' };
}

export function createCheckinService({ db, events }) {
  // Check-in de um código num evento (R10). Tudo numa transação que trava a linha do
  // evento (serializa com outros check-ins e com o cancelamento da F07). O ingresso é lido
  // pelo client da transação: ler pelo pool aqui exigiria uma segunda conexão por pedido.
  async function check(eventId, rawCode) {
    const code = normalizeCode(rawCode);
    return db.tx(async (client) => {
      const event = await events.lockForUpdate(client, String(eventId ?? ''));
      if (!event || !code) return outcome('invalid');

      const { rows } = await client.query(
        'SELECT id, status, checked_in_at FROM tickets WHERE event_id = $1 AND code = $2',
        [event.id, code],
      );
      const ticket = rows[0];
      if (!ticket) return outcome('invalid');
      if (event.status === 'cancelled') return outcome('cancelled');
      if (ticket.status !== 'confirmed') return outcome('notConfirmed');
      if (ticket.checked_in_at !== null) return outcome('used');

      // Marcação condicional: duas validações simultâneas do mesmo código liberam uma vez só.
      const updated = await client.query(
        `UPDATE tickets SET checked_in_at = now(), updated_at = now()
          WHERE id = $1 AND status = 'confirmed' AND checked_in_at IS NULL
        RETURNING id`,
        [ticket.id],
      );
      if (updated.rowCount === 1) return outcome('allowed');

      // O ingresso mudou entre a leitura e o UPDATE: decide pelo estado atual, na mesma ordem.
      const { rows: current } = await client.query('SELECT status, checked_in_at FROM tickets WHERE id = $1', [ticket.id]);
      if (current[0]?.status !== 'confirmed') return outcome('notConfirmed');
      return outcome('used');
    });
  }

  return { MESSAGES: CHECKIN_MESSAGES, check };
}

export function createDashboardService({ db, tickets }) {
  // Números do painel (R12, R05): uma consulta agregada sobre os ingressos do evento
  // (vitrine e API, mesma tabela) e as vagas disponíveis da F04.
  async function forEvent(eventId) {
    const id = String(eventId ?? '');
    const { rows } = await db.query(
      `SELECT count(*) FILTER (WHERE status = 'confirmed') AS confirmed,
              count(*) FILTER (WHERE status = 'pending') AS pending,
              count(*) FILTER (WHERE status = 'confirmed' AND checked_in_at IS NOT NULL) AS checkins,
              coalesce(sum(price_cents) FILTER (WHERE status = 'confirmed'), 0) AS revenue_cents,
              count(*) FILTER (WHERE status = 'refunded') AS refunded
         FROM tickets
        WHERE event_id = $1`,
      [id],
    );
    const row = rows[0];
    const availability = await tickets.availability(id);
    return {
      confirmed: Number(row.confirmed),
      pending: Number(row.pending),
      checkins: Number(row.checkins),
      available: availability?.available ?? 0,
      revenueCents: Number(row.revenue_cents),
      refunded: Number(row.refunded),
    };
  }

  return { forEvent };
}

const checkinPath = (event) => `/organizador/eventos/${encodeURIComponent(event.id)}/checkin`;

export function dashboardSection(data) {
  return html`<section id="painel">
<h2>Painel</h2>
<table class="card" id="painel-tabela">
${DASHBOARD_ROWS.map((row) => html`<tr><th>${row.label}</th><td data-metric="${row.metric}">${row.value(data)}</td></tr>
`)}</table>
</section>`;
}

// O formulário aparece também em evento cancelado: o brief permite, e então vale a lista
// inteira de R10 (código do evento → "Evento cancelado"; de outro evento → inválido).
export function checkinSection({ event, result }) {
  const resultBlock = result
    ? html`<p class="msg ${result.allowed ? 'msg-success' : 'msg-error'}" role="status" id="checkin-result">${result.message}</p>`
    : '';
  return html`<section id="checkin">
<h2>Check-in</h2>
${resultBlock}
<form method="post" action="${checkinPath(event)}" class="card" id="form-checkin">
  <label for="checkin-code">Código do ingresso</label>
  <input id="checkin-code" name="code" autocomplete="off" autocapitalize="characters" maxlength="64" required>
  <p><button type="submit">Validar entrada</button></p>
</form>
</section>`;
}

export default {
  id: 'F06',
  name: 'checkin-dashboard',
  register({ app, ctx }) {
    if (!ctx.events || !ctx.tickets) throw new Error('F06 precisa de ctx.events (F02) e ctx.tickets (F04) registrados antes');

    ctx.checkin = createCheckinService({ db: ctx.db, events: ctx.events });
    ctx.dashboard = createDashboardService({ db: ctx.db, tickets: ctx.tickets });

    ctx.ui.add('management', {
      id: 'dashboard',
      order: 10,
      render: async ({ event }) => dashboardSection(await ctx.dashboard.forEvent(event.id)),
    });
    ctx.ui.add('management', {
      id: 'checkin',
      order: 20,
      render: ({ event, notices = {} }) => checkinSection({ event, result: notices.checkin }),
    });

    // Dono do evento (requireOwnedEvent): outro organizador ou evento inexistente → 404
    // genérico, sem consultar o código (R13). Responde a página de gestão com a mensagem.
    app.post('/organizador/eventos/:id/checkin', ctx.events.requireOwnedEvent, async (req, res) => {
      const result = await ctx.checkin.check(req.event.id, field(req.body, 'code'));
      // Relê o evento para a página refletir o status atual (ex.: cancelado no meio do caminho).
      req.event = (await ctx.events.getOwned(req.user.id, req.event.id)) ?? req.event;
      await ctx.events.renderManagementPage(req, res, { notices: { checkin: result } });
    });
  },
};
