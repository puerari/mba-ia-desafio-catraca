# Spec F07 — Cancelamento de evento

Critérios do PRD: CA-F07-01 a CA-F07-06, CX-11 a CX-15 e CI-01. Regras: R02, R05, R08, R10, R11, R12, R13.
Consome: F02 (`ctx.events.requireOwnedEvent`, `lockForUpdate`, `renderManagementPage`, estado `cancelled` já respeitado pela vitrine e pela edição), F03 (resultado assíncrono do gateway, que pode chegar depois), F04 (tabela `tickets`, `applyGatewayResult` condicional, `availability`), F05 (listagem e compra pela API) e F06 (check-in e painel). É a última feature: é aqui que todas as outras se encontram.

## Cancelamento (R11)

`ctx.cancellation.cancel(organizerId, eventId)`, numa única transação:

1. `ctx.events.lockForUpdate(client, eventId)` — a mesma trava da compra (F04), da edição de lotação (F02) e do check-in (F06). Nenhuma compra fica "no meio" do cancelamento: ou ela termina antes (e o ingresso entra nas transições abaixo) ou começa depois (e encontra o evento cancelado → `event_not_available`).
2. Evento inexistente ou de outro organizador → `{ ok: false, notFound: true }` (404, R13).
3. Status diferente de `published`: rascunho → `Só é possível cancelar um evento publicado.`; já cancelado → `O evento já está cancelado.` (irreversível).
4. `UPDATE events SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE id = $1`.
4a. `SELECT id FROM tickets WHERE event_id = $1 AND status IN ('pending','confirmed') FOR UPDATE` (acrescentado na implementação): sem essa trava, um webhook que confirma um pendente entre os passos 5 e 6 deixaria o ingresso `confirmed` num evento cancelado (o passo 5 já passou e o 6 não o encontra mais como pendente). Com as linhas travadas, o `UPDATE … WHERE status = 'pending'` do webhook espera o `COMMIT` do cancelamento e, ao reavaliar, encontra o ingresso já `cancelled`, então não muda nada.
5. `UPDATE tickets SET status = 'refunded', updated_at = now() WHERE event_id = $1 AND status = 'confirmed'`.
6. `UPDATE tickets SET status = 'cancelled', updated_at = now() WHERE event_id = $1 AND status = 'pending'`.
7. Devolve `{ ok: true, refunded, cancelled }`.

As transições acontecem no próprio `COMMIT` do cancelamento — bem dentro dos 10 s de R11, sem fila nem tarefa de fundo.

**Resposta tardia do gateway**: o handler da F04 só muda ingresso `pending` (`UPDATE … WHERE status = 'pending'`). Depois do cancelamento, o ingresso está `cancelled` ou `refunded`, então a resposta que chega depois (ex.: cartão final 0003, 30–40 s) não muda nada (R11, CX-12). Não há estorno real no gateway (fora de escopo).

**Depois do cancelamento**, sem código novo nas outras features: a vitrine e a API listam só `published` (F02/F05); a compra encontra o evento não publicado (`event_not_available`, F04/F05); a edição e a publicação recusam evento cancelado (F02); as vagas disponíveis são zero (F04); o check-in de um código do evento dá `Evento cancelado` (F06); o painel passa a mostrar Confirmados 0, Pendentes 0, Check-ins 0, Vagas 0, Receita R$ 0,00 e Estornados = confirmados de antes (F06).

## Página e rota

- Seção `cancel` no slot `management` (ordem 90): evento `published` → formulário `POST /organizador/eventos/:id/cancelar` com o aviso "O cancelamento é irreversível: confirmados serão estornados e pendentes cancelados." e o botão "Cancelar evento" (com `confirm()` no navegador); rascunho → "Só eventos publicados podem ser cancelados."; cancelado → nada (a F02 já mostra o aviso).
- `POST /organizador/eventos/:id/cancelar` (`requireOwnedEvent`): sucesso → `200` com a página de gestão e `Evento cancelado. N ingresso(s) estornado(s) e M cancelado(s).`; erro de estado → `422` com a mensagem; não-dono → 404.

## Arquivos

- `src/app/features/cancellation/index.js`, registrado em `src/app/features/index.js` por último.
- `test/cancellation.test.js`: transições; resposta tardia do gateway (gateway de teste com atraso maior que o tempo até o cancelamento) não muda nada; rascunho e cancelado de novo → 422; B → 404; editar/publicar depois → 422 e página sem formulário (CX-11); vagas 0 (CX-13); API: some da listagem, compra 404 `event_not_available`, consulta mostra `refunded`/`cancelled` (CX-14); check-in `Evento cancelado` e painel zerado com Estornados (CX-15); cancelamento concorrente com uma rajada de compras não deixa ingresso `pending`/`confirmed` num evento cancelado.
- `test/integration.test.js` (CI-01): mistura de compras pela vitrine e pela API no mesmo evento passando por lotação, check-in, painel e cancelamento.
