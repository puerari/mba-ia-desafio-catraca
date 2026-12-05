# Spec F02 — Eventos do organizador e vitrine

Critérios do PRD: CA-F02-01 a CA-F02-07 e CX-01. Regras: R01, R02, R03, R04, R11 (trava de edição), R13.
Consome da F01: `requireOrganizer`, `req.user`, `ctx.db`, `ctx.ui`, `html`/`sendPage`, `lib/dates`, `lib/money`, `lib/ids`, helpers de teste.

## Modelo

Migração `src/app/migrations/F02-001-eventos.sql`:

```sql
CREATE TABLE events (
  id            text PRIMARY KEY,                 -- evt_xxxxxxxxxxxx
  organizer_id  text NOT NULL REFERENCES users(id),
  name          text NOT NULL,
  venue         text NOT NULL,
  starts_at     timestamptz NOT NULL,
  capacity      integer NOT NULL CHECK (capacity >= 1),
  price_cents   integer NOT NULL CHECK (price_cents > 0),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','cancelled')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  published_at  timestamptz,
  cancelled_at  timestamptz
);
CREATE INDEX events_organizer_idx ON events(organizer_id);
CREATE INDEX events_status_idx ON events(status);
```

Migração `F02-002-eventos-ordem-criacao.sql` (correção após a 1ª avaliação): coluna `created_seq bigint` alimentada por sequência; `listByOrganizer` ordena por ela ("mais recentes primeiro" sem depender do relógio do servidor, que pode empatar ou recuar e deixava um teste intermitente).

Estados: `draft → published → cancelled`. A F02 cria `draft` e faz `draft → published`; a transição para `cancelled` é da F07, mas a F02 já respeita o estado (vitrine, edição, publicação).

Objeto de evento em JS (`toEvent(row)`): `{ id, organizerId, name, venue, startsAt: Date, capacity, priceCents, status, createdAt, updatedAt, publishedAt, cancelledAt }`.

## Serviço `ctx.events` (provê para F04, F05, F06, F07)

Arquivo `src/app/features/events/service.js`, publicado em `ctx.events` no `register`.

| Função | Comportamento |
|---|---|
| `validate(input)` | `input` com strings do formulário `{ name, venue, startsAt, capacity, price }`. Devolve `{ values, errors }`; `values = { name, venue, startsAt: Date, capacity: int, priceCents: int }`. Mensagens: `Informe o nome do evento.`, `Informe o local.`, `Informe a data e hora de início.`, `A data de início precisa estar no futuro.`, `A lotação precisa ser um número inteiro maior ou igual a 1.`, `O preço precisa ser maior que zero.` (R01) |
| `create(organizerId, input)` | Valida e insere `draft`. `{ ok: true, event }` ou `{ ok: false, errors }`. |
| `update(organizerId, eventId, input)` | Numa transação: `lockForUpdate`; não é dono → `{ ok: false, notFound: true }`; cancelado → `{ ok: false, errors: ['Evento cancelado não pode ser editado.'] }`; valida (inclui data no futuro, R01); `occupied = await occupancyCounter(client, eventId)`; `capacity < occupied` → erro `A lotação não pode ficar menor que as vagas ocupadas (N).` (R03); grava nome, local, início, lotação e preço. O preço novo só afeta compras futuras porque cada ingresso guarda o preço pago (F04). |
| `publish(organizerId, eventId)` | Transação com trava. Só `draft → published`. Cancelado → `Evento cancelado não pode ser publicado.`; já publicado → `O evento já está publicado.` |
| `getById(id)` | Evento ou `null`. |
| `getOwned(organizerId, id)` | Evento se pertence ao organizador, senão `null`. |
| `listByOrganizer(organizerId)` | Eventos do organizador, mais recentes primeiro. |
| `listOnSale()` | Eventos `published` (não cancelados), por data de início. É a fonte da vitrine e da listagem da API (F05). (R02) |
| `isOnSale(event)` | `event.status === 'published'`. |
| `lockForUpdate(client, id)` | `SELECT … FROM events WHERE id = $1 FOR UPDATE` dentro da transação do chamador; devolve o evento ou `null`. **Toda** operação que dependa da lotação (compra, edição de lotação, cancelamento) trava aqui primeiro, o que serializa as operações por evento. |
| `setOccupancyCounter(fn)` | `fn(client, eventId) → Promise<int>` com as vagas ocupadas (R05). Padrão: `async () => 0`. A F04 registra a implementação real. |
| `requireOwnedEvent` | Middleware: aplica `requireOrganizer` (F01) e carrega `req.event = getOwned(req.user.id, req.params.id)`; se `null`, responde o 404 genérico da F01 (sem nome, números ou ingressos do evento — R13). |
| `renderManagementPage(req, res, { status = 200, notices = {} })` | Renderiza a página de gestão de `req.event` (ver abaixo). Outras features usam para responder seus POSTs (ex.: F06 mostra a mensagem do check-in). |
| `renderPublicEventPage(req, res, { event, status = 200, notices = {} })` | Renderiza a página pública de um evento à venda. A F04 usa para responder uma tentativa de compra (ex.: `Ingressos esgotados`). |
| `STATUS_LABELS` | `{ draft: 'Rascunho', published: 'Publicado', cancelled: 'Cancelado' }`. |

## Páginas e rotas

| Rota | Quem | O que faz |
|---|---|---|
| `GET /organizador` (F01) | organizador | A F02 acrescenta no slot `organizerHome` a lista dos **próprios** eventos (nome, início, status, link "Gerenciar") e o link "Criar evento". |
| `GET /organizador/eventos/novo` | organizador | Formulário: Nome (`name`), Início (`startsAt`, `datetime-local`), Local (`venue`), Lotação (`capacity`), Preço em R$ (`price`). |
| `POST /organizador/eventos` | organizador | Cria rascunho. Sucesso: `303` para `/organizador/eventos/{id}`. Erro: `422` com as mensagens e o formulário preenchido. |
| `GET /organizador/eventos/:id` | dono | **Página de gestão** (R04): título = nome; dados (status, início, local, lotação, preço); formulário de edição (se não cancelado); botão "Publicar" (se rascunho); aviso `Evento cancelado. Não pode ser editado nem republicado.` (se cancelado); depois o slot `management` com `{ event, req, notices }`. |
| `POST /organizador/eventos/:id/editar` | dono | `update`. Sucesso: `303` para a gestão com `?msg=salvo`. Erro: `422` com a página de gestão e as mensagens. |
| `POST /organizador/eventos/:id/publicar` | dono | `publish`. Sucesso: `303` com `?msg=publicado`. Erro: `422`. |
| `GET /` (F01) | todos | A F02 acrescenta no slot `storefront` a lista de `listOnSale()` (nome com link, início, local, preço). Sem eventos: `Nenhum evento à venda no momento.` |
| `GET /eventos/:id` | todos | Página pública só para evento à venda (`published`); rascunho, cancelado ou inexistente → 404. Mostra dados e o slot `publicEvent` com `{ event, req, notices }`. |

`?msg=` aceita só códigos conhecidos (`salvo` → "Alterações salvas.", `publicado` → "Evento publicado."); nada da URL é refletido na página.

Não-dono (outro organizador) em qualquer rota `/organizador/eventos/:id…` → 404 genérico. Participante → 403 da F01; visitante → login (R13, CX-01).

## Testes (`test/events.test.js`)

- Criação válida vira rascunho; cada campo inválido gera a mensagem certa; data passada recusada ao criar e ao editar (R01).
- Rascunho fora da vitrine e sem página pública; publicado aparece; cancelado (status gravado direto no banco) some da vitrine, não edita, não publica e a página de gestão não tem formulário (R02, R11).
- Organizador B: não vê o evento de A na lista; `GET`, `editar` e `publicar` no evento de A → 404 sem o nome do evento no HTML (R13).
- Participante → 403 em `/organizador/eventos/novo`; visitante → 303 para o login (CX-01).
- Contador de ocupação: com um contador de teste que devolve 3, lotação 2 é recusada com a mensagem de R03 e lotação 5 é aceita; mudança de preço é gravada.
- Edição concorrente com o contador: duas edições simultâneas não corrompem os dados (a trava serializa).
