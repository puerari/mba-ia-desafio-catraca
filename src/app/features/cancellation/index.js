import { notFoundHandler } from '../../http/errors.js';
import { html } from '../../http/html.js';

// F07 — Cancelamento de evento (R11).
// Publica ctx.cancellation.cancel, acrescenta a seção 'cancel' à página de gestão da F02
// (slot 'management', ordem 90) e cria a rota POST /organizador/eventos/:id/cancelar.
// Depois do cancelamento, nada novo nas outras features: vitrine e API listam só
// 'published' (F02/F05), a compra recusa (F04), edição e publicação recusam (F02),
// vagas = 0 (F04), check-in dá "Evento cancelado" (F06) e o painel conta Estornados (F06).

export const CANCEL_MESSAGES = Object.freeze({
  notPublished: 'Só é possível cancelar um evento publicado.',
  alreadyCancelled: 'O evento já está cancelado.',
  warning: 'O cancelamento é irreversível: confirmados serão estornados e pendentes cancelados.',
  draftHint: 'Só eventos publicados podem ser cancelados.',
  success: (refunded, cancelled) => `Evento cancelado. ${refunded} ingresso(s) estornado(s) e ${cancelled} cancelado(s).`,
});

export function createCancellationService({ db, events }) {
  // Tudo numa transação só, com a linha do evento travada (a mesma trava da compra, da
  // edição de lotação e do check-in): nenhuma compra fica "no meio" do cancelamento.
  // As transições acontecem no COMMIT, bem dentro dos 10 s de R11.
  async function cancel(organizerId, eventId) {
    return db.tx(async (client) => {
      const event = await events.lockForUpdate(client, String(eventId ?? ''));
      if (!event || event.organizerId !== organizerId) return { ok: false, notFound: true }; // R13
      if (event.status === 'cancelled') return { ok: false, errors: [CANCEL_MESSAGES.alreadyCancelled] };
      if (event.status !== 'published') return { ok: false, errors: [CANCEL_MESSAGES.notPublished] };

      await client.query(
        `UPDATE events SET status = 'cancelled', cancelled_at = now(), updated_at = now()
          WHERE id = $1 AND status = 'published'`,
        [event.id],
      );

      // Trava os ingressos que ainda ocupam vaga antes das duas transições. Sem isto, um
      // webhook do gateway que confirma um pendente ENTRE as duas UPDATEs (ou durante a
      // segunda) deixaria o ingresso 'confirmed' num evento cancelado: a 1ª UPDATE não o
      // via como confirmado e a 2ª já não o acha pendente. Com a trava, o webhook ou
      // termina antes (e o ingresso é estornado) ou espera o COMMIT (e não muda nada,
      // pois o handler da F04 só altera 'pending').
      await client.query(
        "SELECT id FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed') FOR UPDATE",
        [event.id],
      );
      const refunded = await client.query(
        `UPDATE tickets SET status = 'refunded', updated_at = now()
          WHERE event_id = $1 AND status = 'confirmed'`,
        [event.id],
      );
      const cancelled = await client.query(
        `UPDATE tickets SET status = 'cancelled', updated_at = now()
          WHERE event_id = $1 AND status = 'pending'`,
        [event.id],
      );
      return { ok: true, refunded: refunded.rowCount, cancelled: cancelled.rowCount };
    });
  }

  return { MESSAGES: CANCEL_MESSAGES, cancel };
}

const cancelPath = (event) => `/organizador/eventos/${encodeURIComponent(event.id)}/cancelar`;

// Publicado → formulário com aviso e confirm(); rascunho → explicação; cancelado → nada
// (a F02 já mostra "Evento cancelado. Não pode ser editado nem republicado.").
export function cancelSection(event) {
  if (event.status === 'published') {
    return html`<section id="cancelar">
<h2>Cancelar evento</h2>
<p class="msg msg-error">${CANCEL_MESSAGES.warning}</p>
<form method="post" action="${cancelPath(event)}" id="form-cancelar" onsubmit="return confirm('Cancelar este evento? Esta ação é irreversível.')">
  <p><button type="submit">Cancelar evento</button></p>
</form>
</section>`;
  }
  if (event.status === 'draft') {
    return html`<section id="cancelar">
<h2>Cancelar evento</h2>
<p class="muted">${CANCEL_MESSAGES.draftHint}</p>
</section>`;
  }
  return '';
}

export default {
  id: 'F07',
  name: 'cancellation',
  register({ app, ctx }) {
    if (!ctx.events || !ctx.tickets) throw new Error('F07 precisa de ctx.events (F02) e ctx.tickets (F04) registrados antes');

    ctx.cancellation = createCancellationService({ db: ctx.db, events: ctx.events });

    ctx.ui.add('management', {
      id: 'cancel',
      order: 90,
      render: ({ event }) => cancelSection(event),
    });

    // Dono do evento (requireOwnedEvent): outro organizador ou inexistente → 404 genérico (R13).
    app.post('/organizador/eventos/:id/cancelar', ctx.events.requireOwnedEvent, async (req, res) => {
      const result = await ctx.cancellation.cancel(req.user.id, req.event.id);
      if (result.notFound) return notFoundHandler(req, res);
      // Relê o evento: a página mostra o status atual (cancelado, sem formulários de edição).
      req.event = (await ctx.events.getOwned(req.user.id, req.event.id)) ?? req.event;
      if (!result.ok) {
        return ctx.events.renderManagementPage(req, res, { status: 422, notices: { errors: result.errors } });
      }
      const success = CANCEL_MESSAGES.success(result.refunded, result.cancelled);
      return ctx.events.renderManagementPage(req, res, { notices: { success } });
    });
  },
};
