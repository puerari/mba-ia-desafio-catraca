import { html, message } from '../../http/html.js';
import { formatDateTimeBR, toLocalInputValue } from '../../lib/dates.js';
import { centsToInput, formatBRL } from '../../lib/money.js';
import { STATUS_LABELS } from './service.js';

export const CANCELLED_NOTICE = 'Evento cancelado. Não pode ser editado nem republicado.';

// Códigos aceitos em ?msg= (nada da URL é refletido na página).
export const MSG_CODES = Object.freeze({ salvo: 'Alterações salvas.', publicado: 'Evento publicado.' });

export const managementPath = (event) => `/organizador/eventos/${encodeURIComponent(event.id)}`;
export const publicPath = (event) => `/eventos/${encodeURIComponent(event.id)}`;

// Valores do formulário a partir de um evento salvo.
export function formValuesFromEvent(event) {
  return {
    name: event.name,
    startsAt: toLocalInputValue(event.startsAt),
    venue: event.venue,
    capacity: String(event.capacity),
    price: centsToInput(event.priceCents),
  };
}

// Valores do formulário a partir do que foi enviado (para reapresentar depois de um erro).
export function formValuesFromInput(body) {
  const pick = (name) => (typeof body?.[name] === 'string' ? body[name] : '');
  return { name: pick('name'), startsAt: pick('startsAt'), venue: pick('venue'), capacity: pick('capacity'), price: pick('price') };
}

export function errorList(errors = []) {
  return errors.map((e) => message(e, 'error'));
}

export function eventForm({ action, values = {}, submitLabel, id }) {
  const v = { name: '', startsAt: '', venue: '', capacity: '', price: '', ...values };
  return html`<form method="post" action="${action}" class="card" id="${id}">
  <label for="${id}-name">Nome</label><input id="${id}-name" name="name" value="${v.name}" required>
  <label for="${id}-startsAt">Início</label><input id="${id}-startsAt" name="startsAt" type="datetime-local" value="${v.startsAt}" required>
  <label for="${id}-venue">Local</label><input id="${id}-venue" name="venue" value="${v.venue}" required>
  <label for="${id}-capacity">Lotação</label><input id="${id}-capacity" name="capacity" type="number" min="1" step="1" value="${v.capacity}" required>
  <label for="${id}-price">Preço em R$</label><input id="${id}-price" name="price" inputmode="decimal" placeholder="100,00" value="${v.price}" required>
  <p><button type="submit">${submitLabel}</button></p>
</form>`;
}

export function eventDetails(event, { withStatus = false } = {}) {
  return html`<table class="card">
  ${withStatus ? html`<tr><th>Status</th><td>${STATUS_LABELS[event.status] ?? event.status}</td></tr>` : ''}
  <tr><th>Início</th><td>${formatDateTimeBR(event.startsAt)}</td></tr>
  <tr><th>Local</th><td>${event.venue}</td></tr>
  ${withStatus ? html`<tr><th>Lotação</th><td>${event.capacity}</td></tr>` : ''}
  <tr><th>Preço</th><td>${formatBRL(event.priceCents)}</td></tr>
</table>`;
}

// Mensagens genéricas que a própria página entende: notices.success (texto) e
// notices.errors (lista). Outras chaves seguem para as seções do slot.
function noticeBlock(notices = {}) {
  return html`${notices.success ? message(notices.success, 'success') : ''}${errorList(notices.errors ?? [])}`;
}

export function managementBody({ event, notices = {}, sections }) {
  const cancelled = event.status === 'cancelled';
  const path = managementPath(event);
  return html`${noticeBlock(notices)}
<p><a href="/organizador">Voltar para meus eventos</a>${event.status === 'published' ? html` · <a href="${publicPath(event)}">Ver página pública</a>` : ''}</p>
${cancelled ? message(CANCELLED_NOTICE, 'error') : ''}
<section id="dados">
<h2>Dados do evento</h2>
${eventDetails(event, { withStatus: true })}
</section>
${event.status === 'draft'
    ? html`<section id="publicar">
<form method="post" action="${path}/publicar"><button type="submit">Publicar</button></form>
</section>`
    : ''}
${cancelled
    ? ''
    : html`<section id="editar">
<h2>Editar evento</h2>
${eventForm({ action: `${path}/editar`, values: notices.form ?? formValuesFromEvent(event), submitLabel: 'Salvar alterações', id: 'form-editar' })}
</section>`}
${sections}`;
}

export function organizerEventsSection(events) {
  const rows = events.map(
    (e) => html`<tr>
  <td>${e.name}</td>
  <td>${formatDateTimeBR(e.startsAt)}</td>
  <td>${STATUS_LABELS[e.status] ?? e.status}</td>
  <td><a href="${managementPath(e)}">Gerenciar</a></td>
</tr>`,
  );
  return html`<section id="meus-eventos">
<h2>Meus eventos</h2>
<p><a href="/organizador/eventos/novo">Criar evento</a></p>
${events.length === 0
    ? html`<p class="muted">Você ainda não criou nenhum evento.</p>`
    : html`<table>
<thead><tr><th>Nome</th><th>Início</th><th>Status</th><th></th></tr></thead>
<tbody>${rows}</tbody>
</table>`}
</section>`;
}

export function storefrontSection(events) {
  if (events.length === 0) return html`<p class="muted">Nenhum evento à venda no momento.</p>`;
  const rows = events.map(
    (e) => html`<tr>
  <td><a href="${publicPath(e)}">${e.name}</a></td>
  <td>${formatDateTimeBR(e.startsAt)}</td>
  <td>${e.venue}</td>
  <td>${formatBRL(e.priceCents)}</td>
</tr>`,
  );
  return html`<section id="eventos-a-venda">
<h2>Eventos à venda</h2>
<table>
<thead><tr><th>Evento</th><th>Início</th><th>Local</th><th>Preço</th></tr></thead>
<tbody>${rows}</tbody>
</table>
</section>`;
}

export function publicEventBody({ event, notices = {}, sections }) {
  return html`${noticeBlock(notices)}
${eventDetails(event)}
${sections}
<p><a href="/">Voltar para a vitrine</a></p>`;
}
