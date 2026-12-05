# PRD — Catraca (MVP)

> Fonte: o brief da fundadora (regras **R01 a R13**, gateway simulado e API de parceiros com contrato fixo), reproduzido no enunciado do desafio. Este PRD transforma o brief em features com ID, declara o que cada uma **provê** e **consome**, monta o grafo de dependências e as waves e fixa os critérios de aceite, inclusive os que atravessam features.
>
> A lição da primeira tentativa guia o documento inteiro: cada feature funcionava sozinha e quebrava quando encontrava as outras. Por isso cada aresta do grafo tem pelo menos um critério **cross-feature** (`CX-…`), e o fim do projeto tem critérios de **integração** (`CI-…`) verificados na `main`.

## 1. Visão

A Catraca vende ingressos para eventos pequenos (shows em bar, workshops, meetups). O MVP tem quatro atores:

| Ator | O que faz |
|---|---|
| Visitante | Sem login, vê a vitrine de eventos à venda. |
| Participante | Cria a própria conta (nome, e-mail, senha), entra, sai, compra ingressos na vitrine e vê "Meus ingressos". |
| Organizador | Conta criada pela seed (não se cadastra). Cria, edita, publica e cancela os próprios eventos, faz check-in e vê o painel na página de gestão de cada evento. |
| Parceiro | Sistema externo que lista eventos e compra ingressos pela API de parceiros, autenticado pelo cabeçalho `X-Api-Key`. |

### Status do ingresso

| Rótulo (interface) | Valor (API) | Quando |
|---|---|---|
| pendente | `pending` | compra criada, aguardando o gateway |
| confirmado | `confirmed` | gateway aprovou |
| recusado | `declined` | gateway recusou |
| cancelado | `cancelled` | estava pendente quando o evento foi cancelado |
| estornado | `refunded` | estava confirmado quando o evento foi cancelado |

Check-in não é status: é o campo `checkedIn` (na base, `checked_in_at`).

### Regras do brief (resumo para rastreio)

| Regra | Resumo |
|---|---|
| R01 | Evento: nome, início (data e hora), local, lotação inteira ≥ 1, preço em reais > 0. Início no futuro ao criar e ao editar. |
| R02 | Evento nasce rascunho. Só publicado e não cancelado aparece na vitrine e na API de parceiros e aceita compras. |
| R03 | Lotação nunca menor que as vagas ocupadas. Mudança de preço vale só para compras posteriores. |
| R04 | Cada evento tem página de gestão com URL própria (editar, publicar, cancelar, check-in, painel). |
| R05 | Ocupadas = pendentes + confirmados. Disponíveis = lotação − ocupadas; em evento cancelado, zero. |
| R06 | Compra de um ingresso, pela vitrine ou pela API. Nasce pendente, já ocupa vaga, é respondida sem esperar o gateway. |
| R07 | Sem vaga, compra recusada (vitrine: `Ingressos esgotados`; API: `sold_out`). Ocupadas nunca passam da lotação, nem com compras simultâneas. |
| R08 | Gateway aprova → confirmado. Recusa → recusado, e a vaga é liberada. |
| R09 | Código único por ingresso, usado no check-in. "Meus ingressos" mostra evento, status e código. |
| R10 | Check-in pelo código, mensagens na ordem: inválido para o evento → evento cancelado → não confirmado → já utilizado → entrada liberada. |
| R11 | Cancelar evento publicado é irreversível: sai da vitrine e da API, não vende, não edita, não republica. Em até 10 s confirmados → estornados, pendentes → cancelados. Resposta tardia do gateway não muda nada. |
| R12 | Painel: Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita (preço vigente em cada compra), Estornados. Vitrine e API contam igual. |
| R13 | Organizador só vê e opera os próprios eventos, inclusive pelo endereço direto. Participante e visitante não acessam a área de organizador. |

## 2. Features

Toda feature se registra na base da F01 (registro de módulos em `src/app/features/index.js`, migrações em `src/app/migrations/`, layout HTML). Essa dependência estrutural de "rodar dentro da aplicação" não vira aresta para todas; as arestas abaixo listam o **comportamento** que uma feature consome da outra.

### F01 — Fundação: harness, contas e sessões

**Provê**
- `P-F01-harness`: `./scripts/up.sh`, `./scripts/down.sh`, `./scripts/gates.sh` (também `npm run up|down|gates`), `docker-compose.yml`, seed idempotente, `AGENTS.md`.
- `P-F01-app`: aplicação Express com registro de features (`{ id, name, register({ app, ctx }) }`), `ctx` compartilhado (`config`, `db`, `log`), migrações SQL ordenadas, layout HTML com escape automático (`html`, `sendPage`), erros (`HttpError`, página 404 sem dados).
- `P-F01-db`: `ctx.db.query(sql, params)` e `ctx.db.tx(async (client) => …)` (transação com `BEGIN/COMMIT/ROLLBACK`).
- `P-F01-auth`: cadastro de participante, login, logout, sessão por cookie; `req.user` (`{ id, name, email, role }` ou `null`); middlewares `requireLogin`, `requireParticipant`, `requireOrganizer`.
- `P-F01-seed`: organizador A, organizador B e participante, com credenciais no README.
- `P-F01-test`: helpers de teste (`startTestApp`, `resetDatabase`, `createBrowser` com cookie jar).

**Consome**: nada.

### F02 — Eventos do organizador e vitrine

**Provê**
- `P-F02-events`: tabela `events` e serviço `ctx.events` (`create`, `update`, `publish`, `getById`, `getOwned`, `listByOrganizer`, `listOnSale`, `isOnSale`, `lockForUpdate(client, id)`), com validação de R01 e estados `draft → published → cancelled`.
- `P-F02-occupancy-hook`: `ctx.events.setOccupancyCounter(fn)`; a edição de lotação compara com o contador dentro da mesma transação que trava o evento (R03).
- `P-F02-management`: página de gestão `/organizador/eventos/:id` (R04) com o slot `management` (`ctx.ui.add('management', …)`), e o middleware `ctx.events.requireOwnedEvent` (404 sem dados para quem não é dono, R13).
- `P-F02-storefront`: vitrine `/` e página pública `/eventos/:id` (só eventos à venda), com o slot `publicEvent` (`ctx.ui.add('publicEvent', …)`).
- `P-F02-edit-guard`: evento cancelado não aceita edição nem publicação.

**Consome**: `P-F01-app`, `P-F01-db`, `P-F01-auth` (F01).

### F03 — Gateway de pagamento simulado

**Provê**
- `P-F03-gateway-service`: serviço separado (container `gateway`) que aceita `POST /charges`, responde `202` na hora e entrega o resultado depois, por webhook assinado (HMAC-SHA256), conforme o final do cartão (0001 aprova 2–5 s; 0002 recusa 2–5 s; 0003 aprova 30–40 s; 0004 recusa 30–40 s; outro final recusa 2–5 s). Atraso escalável só por `GATEWAY_DELAY_SCALE` (padrão `1`).
- `P-F03-client`: `ctx.gateway.requestCharge({ chargeId, cardNumber, amountCents })` e `ctx.gateway.onResult(handler)`; rota `POST /internal/gateway/webhook` que valida a assinatura e despacha `{ chargeId, result }` aos handlers.
- `P-F03-card`: `isValidCardNumber(value)` (string com exatamente 16 dígitos).

**Consome**: `P-F01-app`, `P-F01-harness` (F01).

### F04 — Compra e ingressos

**Provê**
- `P-F04-tickets`: tabela `tickets` (código único, preço pago, canal, `checked_in_at`) e serviço `ctx.tickets` (`purchase`, `getById`, `findByCodeForEvent`, `listByUser`, `availability`, `countsByStatus`).
- `P-F04-purchase`: `ctx.tickets.purchase({ eventId, channel, userId?, buyerEmail, cardNumber })` → `{ ok: true, ticket }` ou `{ ok: false, error: 'invalid_request' | 'event_not_available' | 'sold_out' }`, nessa ordem de verificação; trava a linha do evento (`SELECT … FOR UPDATE`) para garantir R07; pede a cobrança ao gateway depois do commit, sem esperar.
- `P-F04-gateway-result`: handler registrado em `ctx.gateway.onResult` que só muda ingresso **pendente** (`UPDATE … WHERE status = 'pending'`).
- `P-F04-storefront-purchase`: seção de compra na página pública (formulário ou `Ingressos esgotados`), `POST /eventos/:id/comprar`, `GET /meus-ingressos`.

**Consome**: `P-F01-auth` (F01); `P-F02-events`, `P-F02-occupancy-hook`, `P-F02-storefront` (F02); `P-F03-client`, `P-F03-card` (F03).

### F05 — API de parceiros

**Provê**
- `P-F05-partner-api`: `GET /api/partner/events`, `POST /api/partner/events/{eventId}/purchases`, `GET /api/partner/tickets/{ticketId}` no contrato fixo do brief, com `X-Api-Key` (chave em `PARTNER_API_KEY`, documentada no README).

**Consome**: `P-F02-events` (F02); `P-F04-purchase`, `P-F04-tickets` (F04).

### F06 — Check-in e painel

**Provê**
- `P-F06-checkin`: seção de check-in na página de gestão e `POST /organizador/eventos/:id/checkin`, com as mensagens de R10 na ordem; marcação atômica (`UPDATE … WHERE checked_in_at IS NULL`).
- `P-F06-dashboard`: seção de painel na página de gestão (R12) e `ctx.dashboard.forEvent(eventId)`.

**Consome**: `P-F02-management` (F02); `P-F04-tickets` (F04).

### F07 — Cancelamento de evento

**Provê**
- `P-F07-cancel`: `POST /organizador/eventos/:id/cancelar` e `ctx.cancellation.cancel(organizerId, eventId)`: numa transação, trava o evento, exige `published`, marca `cancelled` e muda confirmados para `refunded` e pendentes para `cancelled` (imediato, dentro dos 10 s de R11).

**Consome**: `P-F02-events`, `P-F02-management`, `P-F02-edit-guard` (F02); `P-F03-client` (F03, resposta tardia); `P-F04-tickets` (F04); `P-F05-partner-api` (F05); `P-F06-checkin`, `P-F06-dashboard` (F06).

## 3. Grafo de dependências e waves

Arestas no sentido **consumidor → provedor**:

| Aresta | Consumidor → Provedor | O que atravessa | Critério cross-feature |
|---|---|---|---|
| E01 | F02 → F01 | sessão de organizador, `requireOrganizer`, migrações, layout | CX-01 |
| E02 | F03 → F01 | registro de feature, compose do harness | CX-02 |
| E03 | F04 → F01 | sessão de participante, cadastro | CX-03 |
| E04 | F04 → F02 | evento publicado, trava, contador de ocupação, vitrine | CX-04, CX-05 |
| E05 | F04 → F03 | cobrança e resultado assíncrono | CX-06 |
| E06 | F05 → F02 | eventos à venda | CX-07 |
| E07 | F05 → F04 | compra, vagas, consulta de ingresso | CX-08 |
| E08 | F06 → F02 | página de gestão, posse do evento | CX-09 |
| E09 | F06 → F04 | ingressos, preço pago, vagas | CX-10 |
| E10 | F07 → F02 | estado `cancelled`, vitrine, trava de edição | CX-11 |
| E11 | F07 → F03 | resposta tardia do gateway | CX-12 |
| E12 | F07 → F04 | transição dos ingressos, vagas | CX-13 |
| E13 | F07 → F05 | API depois do cancelamento | CX-14 |
| E14 | F07 → F06 | check-in e painel depois do cancelamento | CX-15 |

```mermaid
graph RL
  F02[F02 Eventos e vitrine] --> F01[F01 Fundação]
  F03[F03 Gateway simulado] --> F01
  F04[F04 Compra e ingressos] --> F01
  F04 --> F02
  F04 --> F03
  F05[F05 API de parceiros] --> F02
  F05 --> F04
  F06[F06 Check-in e painel] --> F02
  F06 --> F04
  F07[F07 Cancelamento] --> F02
  F07 --> F03
  F07 --> F04
  F07 --> F05
  F07 --> F06
```

| Wave | Features | Execução |
|---|---|---|
| W1 | F01 | sequencial |
| W2 | F02, F03 | **paralela** (worktrees e branches separadas, PRs) |
| W3 | F04 | sequencial |
| W4 | F05, F06 | **paralela** (worktrees e branches separadas, PRs) |
| W5 | F07 | sequencial |

Regra de ouro do handoff: uma feature só começa quando tudo o que ela consome está na `main`, com relatório de avaliação aprovado. Dentro de uma wave paralela, as features não consomem uma da outra.

## 4. Critérios de aceite por feature

### F01 — Fundação

- **CA-F01-01** — Em um clone limpo, `./scripts/up.sh` deixa o produto acessível em `http://localhost:3000` (`GET /health` → 200) com a seed carregada, sem nenhum outro passo.
- **CA-F01-02** — `./scripts/down.sh` encerra tudo o que a subida iniciou (porta 3000 não responde, nenhum container do projeto em `docker ps`); subir de novo funciona e a seed roda de novo sem erro.
- **CA-F01-03** — `./scripts/gates.sh` roda lint, verificação dos artefatos e testes automatizados, e termina com código 0.
- **CA-F01-04** — A seed cria organizador A, organizador B e um participante; rodar a seed de novo não falha nem duplica contas.
- **CA-F01-05** — Visitante cria conta de participante (nome, e-mail, senha) e fica logado; login com credenciais erradas é recusado; e-mail repetido é recusado; logout encerra a sessão.
- **CA-F01-06** — Área de organizador (`/organizador`): visitante é mandado ao login, participante recebe 403 sem dados de organizador, organizador entra (**R13**).
- **CA-F01-07** — `AGENTS.md` na raiz tem os comandos de subir, derrubar e gates, as regras do projeto e o mapa dos artefatos; `CLAUDE.md` aponta para ele.

### F02 — Eventos e vitrine

- **CA-F02-01** — Organizador cria evento com nome, início, local, lotação e preço; nome ou local vazios, lotação não inteira ou < 1 e preço ≤ 0 são recusados com mensagem (**R01**).
- **CA-F02-02** — Início no passado é recusado ao criar e ao editar (**R01**).
- **CA-F02-03** — Evento novo é rascunho e não aparece na vitrine nem tem página pública; publicado aparece na vitrine (**R02**).
- **CA-F02-04** — Cada evento tem página de gestão em `/organizador/eventos/{id}`, onde o organizador edita e publica; `/organizador` lista só os eventos dele (**R04**, **R13**).
- **CA-F02-05** — Organizador B não vê evento de A na lista, e o endereço direto da página de gestão (e os POSTs de editar e publicar) respondem 404 sem nome nem números do evento (**R13**).
- **CA-F02-06** — Lotação abaixo das vagas ocupadas informadas pelo contador de ocupação é recusada; aumento é aceito; mudança de preço é salva (**R03**).
- **CA-F02-07** — Evento cancelado não aparece na vitrine, não pode ser editado nem republicado, e a página de gestão não mostra formulário de edição (**R02**, **R11**).

### F03 — Gateway simulado

- **CA-F03-01** — O gateway decide pelo final do cartão: 0001 aprova em 2–5 s, 0002 recusa em 2–5 s, 0003 aprova em 30–40 s, 0004 recusa em 30–40 s, outro final recusa em 2–5 s, com `GATEWAY_DELAY_SCALE=1` (padrão).
- **CA-F03-02** — `POST /charges` responde 202 imediatamente e o resultado chega depois por webhook; quem pede a cobrança não espera a resposta (**R06**).
- **CA-F03-03** — O webhook só é aceito com assinatura válida (401 caso contrário); a mesma cobrança enviada duas vezes gera um único resultado; falha na entrega do webhook é tentada de novo.
- **CA-F03-04** — O modo padrão sobe e funciona sem nenhuma chave de pagamento real; `isValidCardNumber` aceita só 16 dígitos.

### F04 — Compra e ingressos

- **CA-F04-01** — Participante logado compra pela vitrine com cartão de 16 dígitos: o ingresso nasce `pending`, a resposta não espera o gateway, e "Meus ingressos" mostra evento, status (rótulo) e código (**R06**, **R09**).
- **CA-F04-02** — Com cartão final 0001 o ingresso fica confirmado em até 5 s; com final 0002 fica recusado e a vaga volta (**R08**).
- **CA-F04-03** — Ingresso pendente ocupa vaga até a resposta do gateway: vagas disponíveis = lotação − (pendentes + confirmados) (**R05**, **R06**).
- **CA-F04-04** — Sem vaga, a página pública mostra `Ingressos esgotados` no lugar do formulário, e uma tentativa de compra também responde `Ingressos esgotados` (**R07**).
- **CA-F04-05** — 30 compras simultâneas num evento de lotação 5 resultam em exatamente 5 sucessos e 25 `sold_out`, repetido em várias rodadas com eventos novos nos testes automatizados (**R07**).
- **CA-F04-06** — O ingresso guarda o preço vigente na compra; mudar o preço depois não altera ingressos anteriores (**R03**, **R12**).
- **CA-F04-07** — Cartão sem 16 dígitos é recusado antes de criar ingresso (nenhuma vaga ocupada).
- **CA-F04-08** — Só evento publicado e não cancelado aceita compra; rascunho ou cancelado → `event_not_available` (**R02**).
- **CA-F04-09** — Códigos são únicos (restrição no banco) e usam 8 caracteres maiúsculos (**R09**).

### F05 — API de parceiros

- **CA-F05-01** — `GET /api/partner/events` devolve 200 com `id`, `name`, `startsAt`, `priceCents`, `availableSeats`, só para eventos publicados e não cancelados (**R02**, **R05**).
- **CA-F05-02** — `POST /api/partner/events/{eventId}/purchases` devolve 202 com `ticketId`, `code` e `status: "pending"` (**R06**).
- **CA-F05-03** — Erros da compra na ordem: 401 `unauthorized` → 422 `invalid_request` → 404 `event_not_available` → 409 `sold_out` (**R07**).
- **CA-F05-04** — `GET /api/partner/tickets/{ticketId}` devolve `ticketId`, `code`, `eventId`, `status`, `checkedIn`, para ingresso de qualquer canal; inexistente → 404 `ticket_not_found` (**R09**).
- **CA-F05-05** — Sem `X-Api-Key` ou com chave inválida, as três rotas respondem 401 `{"error":"unauthorized"}`.
- **CA-F05-06** — Em duas rodadas, cada uma num evento novo de lotação 5, 30 compras simultâneas pela API resultam em exatamente 5 respostas 202 e 25 respostas 409 (**R07**).

### F06 — Check-in e painel

- **CA-F06-01** — O check-in na página de gestão exibe a mensagem exata da primeira situação verdadeira: `Ingresso inválido para este evento`, `Evento cancelado`, `Ingresso não confirmado`, `Ingresso já utilizado`, `Entrada liberada` (**R10**).
- **CA-F06-02** — Check-in liberado marca o ingresso (`checkedIn: true`); o mesmo código de novo dá `Ingresso já utilizado`, inclusive com duas tentativas simultâneas (só uma libera) (**R10**).
- **CA-F06-03** — O painel mostra Confirmados (inclui check-in), Pendentes, Check-ins, Vagas disponíveis (R05), Receita (soma do preço pago pelos confirmados) e Estornados (**R12**, **R05**).
- **CA-F06-04** — Check-in e painel de evento de outro organizador respondem 404 sem dados (**R13**), e ficam na página de gestão do evento (**R04**).

### F07 — Cancelamento

- **CA-F07-01** — O organizador cancela um evento publicado pela página de gestão; o evento sai da vitrine e da página pública e não vende mais (**R11**, **R02**).
- **CA-F07-02** — No cancelamento, confirmados viram `refunded` e pendentes viram `cancelled` imediatamente (bem antes de 10 s) (**R11**).
- **CA-F07-03** — Resposta do gateway que chega depois do cancelamento não muda o status de nenhum ingresso (**R11**, **R08**).
- **CA-F07-04** — Evento cancelado não pode ser editado nem republicado (página sem formulário de edição; POSTs recusados), e cancelar de novo ou cancelar rascunho é recusado (**R11**).
- **CA-F07-05** — Em evento cancelado, vagas disponíveis são zero (**R05**).
- **CA-F07-06** — Organizador B não cancela evento de A (404) (**R13**).

## 5. Critérios cross-feature (um ou mais por aresta)

- **CX-01 (E01, F02→F01)** — Só uma sessão de organizador criada pela F01 (login da seed) acessa a criação e a gestão de eventos da F02; participante logado recebe 403 em `/organizador/eventos/novo` (**R13**).
- **CX-02 (E02, F03→F01)** — `./scripts/up.sh` da F01 sobe também o container `gateway` saudável, e o webhook da F03 responde dentro da aplicação da F01 (`POST /internal/gateway/webhook` sem assinatura → 401).
- **CX-03 (E03, F04→F01)** — Uma conta criada pelo cadastro da F01 compra pela vitrine e vê o ingresso em "Meus ingressos"; visitante que tenta comprar é mandado ao login (**R06**, **R09**).
- **CX-04 (E04, F04→F02)** — Só evento publicado pela F02 tem formulário de compra; rascunho não tem página pública nem aceita `POST /eventos/:id/comprar` (**R02**).
- **CX-05 (E04, F04→F02)** — Com ingressos pendentes e confirmados criados pela F04, a edição da F02 recusa lotação abaixo das ocupadas e aceita aumento; o preço novo vale só para compras seguintes (**R03**, **R05**).
- **CX-06 (E05, F04→F03)** — A compra da F04 pede a cobrança ao gateway da F03 e o resultado volta pelo webhook: final 0001 → `confirmed` em até 5 s; final 0002 → `declined` e a vaga é liberada (**R08**, **R06**).
- **CX-07 (E06, F05→F02)** — Evento criado na F02 só aparece na listagem da API depois de publicado, com `priceCents` igual ao preço da F02 (**R02**).
- **CX-08 (E07, F05→F04)** — Compra pela API ocupa vaga como a da vitrine (`availableSeats` cai, vitrine mostra `Ingressos esgotados` quando zera), e um ingresso comprado na vitrine é consultável em `GET /api/partner/tickets/{id}` (**R05**, **R07**).
- **CX-09 (E08, F06→F02)** — Check-in e painel aparecem na página de gestão da F02 do dono do evento e ficam invisíveis (404) para outro organizador pelo endereço direto (**R04**, **R13**).
- **CX-10 (E09, F06→F04)** — Ingressos criados pela F04 (vitrine e API) entram no painel e no check-in; a receita soma o preço pago em cada compra, inclusive depois de mudança de preço (**R12**, **R03**, **R10**).
- **CX-11 (E10, F07→F02)** — Depois do cancelamento, a F02 tira o evento da vitrine e recusa editar e republicar (**R11**, **R02**).
- **CX-12 (E11, F07→F03)** — Ingresso pendente com cartão final 0003 continua `cancelled` depois que o gateway da F03 aprova (30–40 s após a compra) (**R11**, **R08**).
- **CX-13 (E12, F07→F04)** — Ingressos da F04 mudam no cancelamento (confirmado → estornado, pendente → cancelado) e as vagas disponíveis ficam zero (**R11**, **R05**).
- **CX-14 (E13, F07→F05)** — Depois do cancelamento, o evento some de `GET /api/partner/events`, a compra pela API responde 404 `event_not_available` e `GET /api/partner/tickets/{id}` mostra `refunded`/`cancelled` (**R11**).
- **CX-15 (E14, F07→F06)** — Depois do cancelamento, o check-in de um código do evento mostra `Evento cancelado` e o painel mostra Confirmados 0, Pendentes 0, Vagas disponíveis 0, Receita R$ 0,00 e Estornados igual aos confirmados de antes (**R10**, **R12**).

## 6. Critérios de integração (na `main`, ao final)

Verificados pelo **Fluxo do avaliador** rodado na `main` a partir de um clone limpo (`scripts/evaluator-flow.mjs` automatiza os passos 2 a 16) e cobertos também no contrato da F07, a última feature, que é avaliada com todas as outras presentes.

- **CI-01** — Compras pela API contam na lotação, no painel, no check-in e no cancelamento como as da vitrine (**R05**, **R10**, **R11**, **R12**).
- **CI-02** — O fluxo completo do avaliador (passos 1 a 17) passa na `main` (**R01** a **R13**).

## 7. Fora de escopo

- Deploy e qualquer ambiente além do local.
- Gateway de pagamento real, estorno real no gateway, e-mail e notificações.
- App mobile e qualidade visual.
- Cadastro de organizador pelo produto (só seed).
- Mais de um ingresso por compra, mapa de assentos, cancelamento ou transferência de ingresso pelo participante.
- Atualização em tempo real (recarregar a página basta).
- Fusos horários: o produto usa um fuso fixo, America/Sao_Paulo (UTC−03:00, sem horário de verão).
- Recuperar cobranças em andamento se o container do gateway for reiniciado (o webhook é tentado de novo se a aplicação estiver fora, mas o gateway guarda os agendamentos em memória).
- Gateway inalcançável na hora da compra: a aplicação tenta pedir a cobrança de novo algumas vezes e registra o erro; se mesmo assim não conseguir, o ingresso continua pendente (sem reconciliação automática).
- Recuperação de senha, edição de perfil, paginação, busca.

## 8. Rastreio regra → critérios

| Regra | Critérios |
|---|---|
| R01 | CA-F02-01, CA-F02-02, CI-02 |
| R02 | CA-F02-03, CA-F02-07, CA-F04-08, CA-F05-01, CA-F07-01, CX-04, CX-07, CX-11 |
| R03 | CA-F02-06, CA-F04-06, CX-05, CX-10 |
| R04 | CA-F02-04, CA-F06-04, CX-09 |
| R05 | CA-F04-03, CA-F05-01, CA-F06-03, CA-F07-05, CX-05, CX-08, CX-13, CI-01 |
| R06 | CA-F03-02, CA-F04-01, CA-F04-03, CA-F05-02, CX-03, CX-06 |
| R07 | CA-F04-04, CA-F04-05, CA-F05-03, CA-F05-06, CX-08 |
| R08 | CA-F04-02, CA-F07-03, CX-06, CX-12 |
| R09 | CA-F04-01, CA-F04-09, CA-F05-04, CX-03 |
| R10 | CA-F06-01, CA-F06-02, CX-10, CX-15, CI-01 |
| R11 | CA-F02-07, CA-F07-01, CA-F07-02, CA-F07-03, CA-F07-04, CX-11, CX-12, CX-13, CX-14, CI-01 |
| R12 | CA-F04-06, CA-F06-03, CX-10, CX-15, CI-01 |
| R13 | CA-F01-06, CA-F02-04, CA-F02-05, CA-F06-04, CA-F07-06, CX-01, CX-09 |

## 9. Cobertura dos critérios cross-feature nos contratos

| Critério | Contrato que cobre |
|---|---|
| CX-01 | F02 |
| CX-02 | F03 |
| CX-03, CX-04, CX-05, CX-06 | F04 |
| CX-07, CX-08 | F05 |
| CX-09, CX-10 | F06 |
| CX-11, CX-12, CX-13, CX-14, CX-15, CI-01 | F07 |
| CI-02 | Fluxo do avaliador na `main` (`docs/reports/`) |
