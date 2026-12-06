# Spec F05 — API de parceiros

Critérios do PRD: CA-F05-01 a CA-F05-06, CX-07, CX-08. Regras: R02, R05, R06, R07, R09.
Consome: F02 (`ctx.events.listOnSale`, `getById`), F04 (`ctx.tickets.purchase`, `availability`, `getById`). Não consome sessão (a API não tem login).

## Contrato fixo (do brief)

Toda rota exige `X-Api-Key` igual à chave de parceiro; sem ela, ou com chave inválida → `401 {"error":"unauthorized"}`. A chave vem de `PARTNER_API_KEY` (padrão `catraca-parceiro-2026`, documentado no README) e é comparada com `timingSafeEqual` (sobre o SHA-256 das duas, para não vazar o tamanho).

| Rota | Sucesso | Erros (nesta ordem, depois da chave) |
|---|---|---|
| `GET /api/partner/events` | `200` com `[{ id, name, startsAt, priceCents, availableSeats }]`, só eventos publicados e não cancelados (`listOnSale`); `startsAt` em ISO 8601 com fuso (`2027-01-05T21:00:00-03:00`); `availableSeats` = vagas disponíveis de R05 (`ctx.tickets.availability`) | — |
| `POST /api/partner/events/{eventId}/purchases` | `202` com `{ ticketId, code, status: "pending" }` | `422 {"error":"invalid_request"}` (corpo inválido: JSON malformado, não objeto, campo faltando, `buyerEmail` mal formado, `cardNumber` que não é string de 16 dígitos); `404 {"error":"event_not_available"}` (inexistente, rascunho ou cancelado); `409 {"error":"sold_out"}` |
| `GET /api/partner/tickets/{ticketId}` | `200` com `{ ticketId, code, eventId, status, checkedIn }`, para ingresso de qualquer canal (vitrine ou API) | `404 {"error":"ticket_not_found"}` |

## Decisões

- Router montado em `/api/partner` com o middleware da chave **primeiro**. O corpo JSON só é lido depois (`express.json({ limit: '10kb' })` na rota de compra), e o erro de parse vira `422 invalid_request` dentro do próprio router — assim chave errada + corpo quebrado responde `401`, como manda a ordem do brief.
- A compra chama `ctx.tickets.purchase({ eventId, channel: 'partner', buyerEmail, cardNumber })`; a F04 já verifica na ordem corpo → evento → vaga, então o mapeamento é direto: `invalid_request → 422`, `event_not_available → 404`, `sold_out → 409`, ok → `202`. A lotação sob concorrência é garantida pela trava da F04 (mesma transação da vitrine).
- Compras pela API não têm `user_id`; valem para lotação, painel, check-in e cancelamento porque são linhas da mesma tabela `tickets`.
- Rota desconhecida dentro de `/api/partner` com chave válida → `404 {"error":"not_found"}` (handler da F01).
- Configuração nova em `src/config.js`: `partnerApiKey` (`PARTNER_API_KEY`).

## Arquivos

- `src/app/features/partner-api/index.js` (router, auth, mapeamento de erros), registrado em `src/app/features/index.js` depois de `tickets`.
- `test/partner-api.test.js`: formato exato das três rotas; 401 nas três (sem chave e chave errada, inclusive com corpo inválido); ordem dos erros (corpo inválido em evento inexistente → 422; corpo válido em rascunho → 404; evento cheio → 409); JSON malformado → 422; `cardNumber: "123"` → 422; ticket inexistente → 404; rascunho fora e publicado dentro da listagem com `priceCents` certo (CX-07); compra pela API derruba `availableSeats` e deixa a vitrine `Ingressos esgotados` (CX-08); ingresso da vitrine consultável pela API (CX-08); **concorrência**: 30 POSTs simultâneos em evento de lotação 5 → 5×202 e 25×409, em 5 rodadas com eventos novos.
