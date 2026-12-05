# Spec F04 — Compra e ingressos

Critérios do PRD: CA-F04-01 a CA-F04-09, CX-03, CX-04, CX-05, CX-06. Regras: R02, R03, R05, R06, R07, R08, R09, R12 (preço pago).
Consome: F01 (`requireParticipant`, `req.user`, cadastro), F02 (`ctx.events.lockForUpdate`, `isOnSale`, `setOccupancyCounter`, `renderPublicEventPage`, slot `publicEvent`), F03 (`ctx.gateway.requestCharge`, `ctx.gateway.onResult`, `isValidCardNumber`).

## Modelo

Migração `src/app/migrations/F04-001-ingressos.sql`:

```sql
CREATE TABLE tickets (
  id             text PRIMARY KEY,                       -- tkt_xxxxxxxxxxxx
  event_id       text NOT NULL REFERENCES events(id),
  code           text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{8}$'),
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','confirmed','declined','cancelled','refunded')),
  channel        text NOT NULL CHECK (channel IN ('storefront','partner')),
  user_id        text REFERENCES users(id),              -- null nas compras da API
  buyer_email    text NOT NULL,
  price_cents    integer NOT NULL CHECK (price_cents > 0), -- preço vigente na compra (R03, R12)
  card_last4     text NOT NULL,                          -- nunca o número inteiro
  checked_in_at  timestamptz,                            -- check-in não é status (F06)
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  created_seq    bigint GENERATED ALWAYS AS IDENTITY UNIQUE  -- ordem de criação sem depender do relógio
);
CREATE INDEX tickets_event_status_idx ON tickets(event_id, status);
CREATE INDEX tickets_user_idx ON tickets(user_id);
```

## Como R07 é garantida sob concorrência

A compra roda numa transação que **trava a linha do evento** (`ctx.events.lockForUpdate`, ou seja `SELECT … FOR UPDATE`) antes de contar as vagas ocupadas. Duas compras do mesmo evento nunca contam ao mesmo tempo: a segunda espera o `COMMIT` da primeira e já enxerga o ingresso que ela inseriu. A contagem e a inserção ficam na mesma transação, então "ocupadas ≤ lotação" vale para qualquer número de compras simultâneas, pela vitrine ou pela API. A edição de lotação (F02) e o cancelamento (F07) travam a mesma linha, então também não correm com a compra. Compras de eventos diferentes não se bloqueiam.

Alternativas descartadas: contador em memória (quebra com mais de um processo), `SERIALIZABLE` com retry (funciona, mas exige repetir a transação e complica a resposta 202), `UPDATE … SET sold = sold + 1 WHERE sold < capacity` (rápido, mas duplica o estado: o contador teria de acompanhar recusas, cancelamentos e mudanças de lotação).

## Serviço `ctx.tickets` (provê para F05, F06, F07)

| Função | Comportamento |
|---|---|
| `purchase({ eventId, channel, userId = null, buyerEmail, cardNumber })` | Verifica nesta ordem: (1) `buyerEmail` válido e `isValidCardNumber(cardNumber)` → senão `{ ok: false, error: 'invalid_request' }` sem tocar no banco; (2) em `ctx.db.tx`: `lockForUpdate(eventId)`; inexistente ou não `published` → `event_not_available` (R02); (3) `ocupadas = pendentes + confirmados` (R05); `ocupadas >= lotação` → `sold_out` (R07); (4) insere o ingresso `pending` com o preço vigente do evento, `card_last4` e um código novo (`randomCode()`, `INSERT … ON CONFLICT (code) DO NOTHING` e repete com outro código se colidir); (5) depois do `COMMIT`, chama `ctx.gateway.requestCharge({ chargeId: ticket.id, cardNumber, amountCents: price })` **sem esperar** (R06). Devolve `{ ok: true, ticket }`. |
| `applyGatewayResult({ chargeId, result })` | Registrado em `ctx.gateway.onResult`. `UPDATE tickets SET status = (approved ? 'confirmed' : 'declined'), updated_at = now() WHERE id = $1 AND status = 'pending'` (R08). Se o ingresso já saiu de pendente (ex.: cancelado pela F07), nada muda (R11). Idempotente. |
| `availability(eventId, client = db)` | `{ capacity, occupied, available }`; `available = 0` se o evento está cancelado, senão `max(0, capacity − occupied)` (R05). |
| `countOccupied(client, eventId)` | `count(*) WHERE status IN ('pending','confirmed')`. Registrado em `ctx.events.setOccupancyCounter` (R03). |
| `countsByStatus(eventId)` | `{ pending, confirmed, declined, cancelled, refunded }`. |
| `getById(id)` | Ingresso `{ id, eventId, code, status, channel, userId, buyerEmail, priceCents, checkedIn, checkedInAt, createdAt }` ou `null`. |
| `findByCodeForEvent(eventId, code)` | Ingresso daquele evento com aquele código (comparação em maiúsculas, aparado) ou `null`. |
| `listByUser(userId)` | Ingressos do participante com `eventName` e `eventStartsAt`, mais recentes primeiro (por `created_seq`, não por `created_at`: o relógio pode empatar ou recuar, como na F02-002). |
| `STATUS_LABELS` | `{ pending: 'pendente', confirmed: 'confirmado', declined: 'recusado', cancelled: 'cancelado', refunded: 'estornado' }`. |

## Páginas e rotas

- Slot `publicEvent` (página pública da F02), seção `purchase`:
  - vagas disponíveis `<= 0` → `<p class="sold-out">Ingressos esgotados</p>` **no lugar** do formulário (R07);
  - visitante → link "Entre como participante para comprar" (`/entrar?next=/eventos/:id`);
  - organizador → "Compras são feitas por contas de participante.";
  - participante → "Vagas disponíveis: N", preço e formulário `POST /eventos/:id/comprar` com o campo `cardNumber` ("Número do cartão (16 dígitos)").
- `POST /eventos/:id/comprar` (`requireParticipant`: visitante → login): `purchase({ channel: 'storefront', userId, buyerEmail: user.email })`.
  - ok → `303` para `/meus-ingressos?msg=compra`;
  - `invalid_request` → `422`, página pública com `Número de cartão inválido: informe os 16 dígitos.`;
  - `event_not_available` → `404`;
  - `sold_out` → `409`, página pública com `Ingressos esgotados` (R07).
- `GET /meus-ingressos` (`requireParticipant`): tabela Evento | Início | Status | Código (R09), com o rótulo do status; `?msg=compra` → "Compra recebida. O status muda quando o pagamento for processado; recarregue a página."; vazio → "Você ainda não comprou ingressos."

## Testes (`test/tickets.test.js`, `test/purchase-concurrency.test.js`)

- Compra pela vitrine: `pending` na resposta, sem esperar o gateway (gateway de teste com atraso longo); aparece em "Meus ingressos" com evento, `pendente` e código de 8 caracteres.
- Gateway real em processo (escala pequena): final 0001 → `confirmed`; 0002 → `declined` e a vaga volta.
- Pendente ocupa vaga: lotação 1 + compra pendente → página pública com `Ingressos esgotados` e nova compra `409`; depois da recusa, a vaga volta.
- Cartão inválido → `422`, nenhum ingresso criado.
- Rascunho e cancelado → `event_not_available` (serviço) e `404` (rota); rascunho não tem formulário.
- Preço pago: compra a R$ 100, muda para R$ 150, compra de novo → `price_cents` 10000 e 15000.
- Edição de lotação com ingressos reais (CX-05): 2 ocupadas → lotação 1 recusada; 3 aceita.
- Resultado do gateway depois de o ingresso sair de pendente não muda nada (`applyGatewayResult` idempotente).
- **Concorrência (R07)**: 30 `purchase()` simultâneos num evento de lotação 5, repetido em 10 rodadas com eventos novos → sempre 5 `ok` e 25 `sold_out`, e no banco exatamente 5 ingressos; o mesmo pela rota HTTP da vitrine (30 POSTs simultâneos) em 3 rodadas.
- Visitante que tenta comprar → `303` para o login; organizador → `403`.
