# Spec F06 — Check-in e painel

Critérios do PRD: CA-F06-01 a CA-F06-04, CX-09, CX-10. Regras: R04, R05, R10, R12, R13.
Consome: F02 (`ctx.events.requireOwnedEvent`, `lockForUpdate`, `renderManagementPage`, slot `management`), F04 (`ctx.tickets.findByCodeForEvent`, `availability`, tabela `tickets` com `price_cents` e `checked_in_at`).

## Check-in (R10)

Seção `checkin` no slot `management` (ordem 20): campo `code` ("Código do ingresso") e botão "Validar entrada", enviando `POST /organizador/eventos/:id/checkin`. O campo continua disponível mesmo em evento cancelado — o brief permite, e então vale a lista inteira (código de outro evento continua dando `Ingresso inválido para este evento`).

`ctx.checkin.check(eventId, rawCode)` → `{ message, kind, allowed }`, numa transação que trava o evento (`lockForUpdate`, serializando com o cancelamento da F07):

1. código normalizado (aparado, maiúsculas); ingresso daquele evento com aquele código não existe → `Ingresso inválido para este evento`
2. evento `cancelled` → `Evento cancelado`
3. ingresso não `confirmed` → `Ingresso não confirmado`
4. `checked_in_at` preenchido → `Ingresso já utilizado`
5. `UPDATE tickets SET checked_in_at = now() WHERE id = $1 AND status = 'confirmed' AND checked_in_at IS NULL` → `Entrada liberada`

O `UPDATE` condicional garante que duas validações simultâneas do mesmo código liberam só uma vez (a outra dá `Ingresso já utilizado`).

A rota responde `200` com a página de gestão (`renderManagementPage`) e a mensagem na seção (`<p class="msg" role="status" id="checkin-result">…</p>`). Evento de outro organizador → 404 genérico (via `requireOwnedEvent`).

## Painel (R12)

Seção `dashboard` no slot `management` (ordem 10), tabela com as linhas, nesta ordem e com estes rótulos:

| Rótulo | Definição | Consulta |
|---|---|---|
| Confirmados | ingressos `confirmed`, com ou sem check-in | `count(*) FILTER (WHERE status='confirmed')` |
| Pendentes | ingressos `pending` | `count(*) FILTER (WHERE status='pending')` |
| Check-ins | `confirmed` com `checked_in_at` | `count(*) FILTER (WHERE status='confirmed' AND checked_in_at IS NOT NULL)` |
| Vagas disponíveis | R05 (zero se cancelado) | `ctx.tickets.availability(eventId).available` |
| Receita | soma do preço **pago** pelos confirmados | `coalesce(sum(price_cents) FILTER (WHERE status='confirmed'), 0)`, exibida com `formatBRL` (`R$ 350,00`) |
| Estornados | ingressos `refunded` | `count(*) FILTER (WHERE status='refunded')` |

Vitrine e API contam igual (mesma tabela). Cada célula tem `data-metric` (`confirmed`, `pending`, `checkins`, `available`, `revenue`, `refunded`) para facilitar a conferência. `ctx.dashboard.forEvent(eventId)` → `{ confirmed, pending, checkins, available, revenueCents, refunded }`.

## Arquivos

- `src/app/features/checkin-dashboard/index.js` (serviços, seções, rota), registrado em `src/app/features/index.js` depois de `tickets`.
- `test/checkin-dashboard.test.js`: as cinco mensagens (inclusive código de outro evento e `ZZZZZZZZ`; cancelado via `UPDATE` no banco, já que o cancelamento é da F07); código em minúsculas aceito; check-in simultâneo do mesmo código libera uma vez; painel com mistura de status (inclui `refunded` gravado no banco) e receita com mudança de preço; ingressos de canal `partner` (criados por `ctx.tickets.purchase`) entram no painel e no check-in (CX-10); organizador B → 404 no POST e no GET, sem dados (CX-09).
