import { requireOrganizer } from '../../http/auth.js';
import { notFoundHandler } from '../../http/errors.js';
import { html, sendPage } from '../../http/html.js';
import { createEventsService } from './service.js';
import {
  MSG_CODES,
  errorList,
  eventForm,
  formValuesFromInput,
  managementBody,
  managementPath,
  organizerEventsSection,
  publicEventBody,
  storefrontSection,
} from './views.js';

// F02 — Eventos do organizador e vitrine.
// Publica ctx.events (serviço + requireOwnedEvent + renderizadores de página) e as páginas
// de gestão e pública, com os slots 'management' e 'publicEvent' para as features seguintes.
export default {
  id: 'F02',
  name: 'events',
  register({ app, ctx }) {
    const service = createEventsService(ctx.db);

    // Organizador dono do evento :id. Visitante → login; participante → 403 (F01);
    // outro organizador ou evento inexistente → 404 genérico, sem nenhum dado (R13).
    function requireOwnedEvent(req, res, next) {
      requireOrganizer(req, res, () => {
        service.getOwned(req.user.id, req.params.id).then((event) => {
          if (!event) return notFoundHandler(req, res);
          req.event = event;
          next();
        }, next);
      });
    }

    // Página de gestão de req.event (R04). notices: { success, errors, form, ... };
    // o objeto inteiro segue para as seções do slot 'management' ({ event, req, notices }).
    async function renderManagementPage(req, res, { status = 200, notices = {} } = {}) {
      const event = req.event;
      const sections = await ctx.ui.render('management', { event, req, notices });
      sendPage(res, { status, title: event.name, body: managementBody({ event, notices, sections }) });
    }

    // Página pública de um evento à venda. notices segue para o slot 'publicEvent'.
    async function renderPublicEventPage(req, res, { event, status = 200, notices = {} } = {}) {
      const sections = await ctx.ui.render('publicEvent', { event, req, notices });
      sendPage(res, { status, title: event.name, body: publicEventBody({ event, notices, sections }) });
    }

    ctx.events = { ...service, requireOwnedEvent, renderManagementPage, renderPublicEventPage };

    // Seções nas páginas da F01.
    ctx.ui.add('organizerHome', {
      id: 'events',
      order: 10,
      render: async ({ req }) => organizerEventsSection(await service.listByOrganizer(req.user.id)),
    });
    ctx.ui.add('storefront', {
      id: 'events',
      order: 10,
      render: async () => storefrontSection(await service.listOnSale()),
    });

    function newEventPage(res, { status = 200, values = {}, errors = [] } = {}) {
      sendPage(res, {
        status,
        title: 'Criar evento',
        body: html`${errorList(errors)}
${eventForm({ action: '/organizador/eventos', values, submitLabel: 'Criar evento', id: 'form-criar' })}
<p><a href="/organizador">Voltar para meus eventos</a></p>`,
      });
    }

    // "novo" vem antes de ":id" para não ser lido como id de evento.
    app.get('/organizador/eventos/novo', requireOrganizer, (req, res) => {
      newEventPage(res);
    });

    app.post('/organizador/eventos', requireOrganizer, async (req, res) => {
      const result = await service.create(req.user.id, req.body);
      if (!result.ok) {
        return newEventPage(res, { status: 422, values: formValuesFromInput(req.body), errors: result.errors });
      }
      res.redirect(303, managementPath(result.event));
    });

    app.get('/organizador/eventos/:id', requireOwnedEvent, async (req, res) => {
      const success = Object.hasOwn(MSG_CODES, req.query.msg) ? MSG_CODES[req.query.msg] : undefined;
      await renderManagementPage(req, res, { notices: { success } });
    });

    app.post('/organizador/eventos/:id/editar', requireOwnedEvent, async (req, res) => {
      const result = await service.update(req.user.id, req.event.id, req.body);
      if (result.notFound) return notFoundHandler(req, res);
      if (!result.ok) {
        req.event = (await service.getOwned(req.user.id, req.event.id)) ?? req.event;
        const form = req.event.status === 'cancelled' ? undefined : formValuesFromInput(req.body);
        return renderManagementPage(req, res, { status: 422, notices: { errors: result.errors, form } });
      }
      res.redirect(303, `${managementPath(result.event)}?msg=salvo`);
    });

    app.post('/organizador/eventos/:id/publicar', requireOwnedEvent, async (req, res) => {
      const result = await service.publish(req.user.id, req.event.id);
      if (result.notFound) return notFoundHandler(req, res);
      if (!result.ok) {
        req.event = (await service.getOwned(req.user.id, req.event.id)) ?? req.event;
        return renderManagementPage(req, res, { status: 422, notices: { errors: result.errors } });
      }
      res.redirect(303, `${managementPath(result.event)}?msg=publicado`);
    });

    // Página pública: só evento à venda (R02); rascunho, cancelado ou inexistente → 404.
    app.get('/eventos/:id', async (req, res) => {
      const event = await service.getById(req.params.id);
      if (!service.isOnSale(event)) return notFoundHandler(req, res);
      await renderPublicEventPage(req, res, { event });
    });
  },
};
