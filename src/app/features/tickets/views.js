import { html, message } from '../../http/html.js';
import { formatDateTimeBR } from '../../lib/dates.js';
import { formatBRL } from '../../lib/money.js';
import { STATUS_LABELS } from './service.js';

export const SOLD_OUT = 'Ingressos esgotados';
export const INVALID_CARD = 'Número de cartão inválido: informe os 16 dígitos.';
export const PURCHASE_RECEIVED = 'Compra recebida. O status muda quando o pagamento for processado; recarregue a página.';
export const NO_TICKETS = 'Você ainda não comprou ingressos.';
export const ORGANIZER_CANNOT_BUY = 'Compras são feitas por contas de participante.';

const eventPath = (event) => `/eventos/${encodeURIComponent(event.id)}`;

// Seção 'purchase' do slot 'publicEvent' (página pública da F02).
// Sem vaga, "Ingressos esgotados" fica no lugar do formulário para qualquer visitante (R07).
export function purchaseSection({ event, user, available, soldOut }) {
  let content;
  if (soldOut || available <= 0) {
    content = html`<p class="sold-out">${SOLD_OUT}</p>`;
  } else if (!user) {
    const next = eventPath(event);
    content = html`<p><a href="/entrar?next=${encodeURIComponent(next)}">Entre como participante para comprar</a></p>`;
  } else if (user.role !== 'participant') {
    content = html`<p class="muted">${ORGANIZER_CANNOT_BUY}</p>`;
  } else {
    content = html`<p>Vagas disponíveis: ${available}</p>
<p>Preço: ${formatBRL(event.priceCents)}</p>
<form method="post" action="${eventPath(event)}/comprar" class="card" id="form-comprar">
  <label for="cardNumber">Número do cartão (16 dígitos)</label>
  <input id="cardNumber" name="cardNumber" inputmode="numeric" pattern="[0-9]{16}" maxlength="16" autocomplete="cc-number" required>
  <p><button type="submit">Comprar ingresso</button></p>
</form>`;
  }
  return html`<section id="comprar">
<h2>Ingressos</h2>
${content}
</section>`;
}

export function myTicketsBody({ tickets, notice }) {
  const table =
    tickets.length === 0
      ? html`<p class="muted">${NO_TICKETS}</p>`
      : html`<table id="meus-ingressos">
<thead><tr><th>Evento</th><th>Início</th><th>Status</th><th>Código</th></tr></thead>
<tbody>${tickets.map(
          (t) => html`<tr>
  <td>${t.eventName}</td>
  <td>${formatDateTimeBR(t.eventStartsAt)}</td>
  <td>${STATUS_LABELS[t.status] ?? t.status}</td>
  <td><code>${t.code}</code></td>
</tr>`,
        )}</tbody>
</table>`;
  return html`${message(notice, 'success')}
${table}
<p><a href="/">Voltar para a vitrine</a></p>`;
}
