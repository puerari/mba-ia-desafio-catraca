import { requireParticipant } from '../../http/auth.js';
import { notFoundHandler } from '../../http/errors.js';
import { sendPage } from '../../http/html.js';
import { field } from '../../lib/validation.js';
import { createTicketsService } from './service.js';
import { INVALID_CARD, PURCHASE_RECEIVED, myTicketsBody, purchaseSection } from './views.js';

// F04 — Compra e ingressos.
// Publica ctx.tickets, registra o contador de ocupação na F02 (R03) e o handler de resultado
// no gateway da F03 (R08), acrescenta a seção de compra à página pública (slot 'publicEvent')
// e cria as rotas POST /eventos/:id/comprar e GET /meus-ingressos.
export default {
  id: 'F04',
  name: 'tickets',
  register({ app, ctx }) {
    if (!ctx.events || !ctx.gateway) throw new Error('F04 precisa de ctx.events (F02) e ctx.gateway (F03) registrados antes');

    const service = createTicketsService({ db: ctx.db, events: ctx.events, gateway: ctx.gateway, log: ctx.log });
    ctx.tickets = service;

    // A edição de lotação da F02 conta as ocupadas reais, na transação que trava o evento.
    ctx.events.setOccupancyCounter(service.countOccupied);
    // Resultado do gateway (webhook) → confirmado ou recusado, só se ainda pendente.
    ctx.gateway.onResult(service.applyGatewayResult);

    ctx.ui.add('publicEvent', {
      id: 'purchase',
      order: 10,
      render: async ({ event, req, notices = {} }) => {
        const availability = await service.availability(event.id);
        return purchaseSection({
          event,
          user: req.user,
          available: availability?.available ?? 0,
          soldOut: notices.soldOut === true,
        });
      },
    });

    // Quem chega aqui por GET (ex.: depois do login com ?next=…/comprar) volta à página do evento.
    app.get('/eventos/:id/comprar', (req, res) => {
      res.redirect(303, `/eventos/${encodeURIComponent(req.params.id)}`);
    });

    app.post('/eventos/:id/comprar', requireParticipant, async (req, res) => {
      const result = await service.purchase({
        eventId: req.params.id,
        channel: 'storefront',
        userId: req.user.id,
        buyerEmail: req.user.email,
        cardNumber: field(req.body, 'cardNumber'),
      });
      if (result.ok) return res.redirect(303, '/meus-ingressos?msg=compra');
      if (result.error === 'event_not_available') return notFoundHandler(req, res);

      // Os outros erros reapresentam a página pública, que só existe para evento à venda (R02).
      const event = await ctx.events.getById(req.params.id);
      if (!ctx.events.isOnSale(event)) return notFoundHandler(req, res);
      if (result.error === 'invalid_request') {
        return ctx.events.renderPublicEventPage(req, res, { event, status: 422, notices: { errors: [INVALID_CARD] } });
      }
      // sold_out (R07): a seção de compra mostra "Ingressos esgotados" no lugar do formulário.
      return ctx.events.renderPublicEventPage(req, res, { event, status: 409, notices: { soldOut: true } });
    });

    app.get('/meus-ingressos', requireParticipant, async (req, res) => {
      const tickets = await service.listByUser(req.user.id);
      const notice = req.query.msg === 'compra' ? PURCHASE_RECEIVED : undefined;
      sendPage(res, { title: 'Meus ingressos', body: myTicketsBody({ tickets, notice }) });
    });
  },
};
