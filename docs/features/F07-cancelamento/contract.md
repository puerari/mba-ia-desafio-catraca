# Contrato F07 — Cancelamento de evento

## Pré-requisitos de ambiente

- Os da F01. Clone limpo do commit avaliado; `./scripts/up.sh` (modo padrão, prazos reais do gateway).
- `WEB=API=http://localhost:3000`, `KEY=catraca-parceiro-2026`; sessões `/tmp/a` (organizador A), `/tmp/b` (organizador B), `/tmp/p` (participante); criação/publicação, check-in e painel como nos contratos da F02, F04 e F06; API como no contrato da F05.
- Cancelar: `curl -s -b /tmp/a -o /tmp/cancel.html -w '%{http_code}' -X POST $WEB/organizador/eventos/<id>/cancelar`.

## Itens verificáveis

| ID | Item | Como verificar | Esperado |
|---|---|---|---|
| C-F07-01 | Botão de cancelar na gestão de evento publicado | `GET /organizador/eventos/<id publicado>` (A) | formulário com ação `/organizador/eventos/<id>/cancelar` e o aviso de irreversível |
| C-F07-02 | Cenário dos passos 12–14 do Fluxo do avaliador (R11, CX-12, CX-13) | E3 (lotação 5, R$ 50,00) publicado; compra API com `4000000000000003` (T5) e logo depois com `4000000000000001` (T6, código C6); esperar T6 `confirmed`; cancelar antes de 30 s da compra de T5; consultar T5 e T6 pela API até 10 s depois; consultar T5 de novo aos 45 s da compra | cancelar → `200` com `Evento cancelado.`; em ≤ 10 s T6 `refunded` e T5 `cancelled`; aos 45 s T5 continua `cancelled` |
| C-F07-03 | Evento some da vitrine e da API e não vende (R11, R02, CX-11, CX-14) | após C-F07-02: `GET /`; `GET /eventos/<E3>`; `GET /api/partner/events`; `POST /api/partner/events/<E3>/purchases` com corpo válido | vitrine sem E3; página pública `404`; listagem sem E3; compra `404 {"error":"event_not_available"}` |
| C-F07-04 | Não edita nem republica (R11, CX-11) | `GET /organizador/eventos/<E3>` (A); `POST …/editar` com campos válidos; `POST …/publicar`; `POST …/cancelar` de novo | página `200` com `Evento cancelado. Não pode ser editado nem republicado.` e sem formulário com ação `…/editar`, `…/publicar` ou `…/cancelar` (o formulário de check-in da F06 continua); editar `422`; publicar `422`; cancelar de novo `422` com `O evento já está cancelado.` |
| C-F07-05 | Check-in e painel depois do cancelamento (R10, R12, CX-15) | check-in de C6 em E3; ler o painel de E3 | `Evento cancelado`; Confirmados 0, Pendentes 0, Check-ins 0, Vagas disponíveis 0, Receita `R$ 0,00`, Estornados 1 |
| C-F07-06 | Vagas zero em evento cancelado (R05, CX-13) | painel de C-F07-05 e `select status from tickets where event_id='<E3>'` | `Vagas disponíveis 0`; nenhum ingresso `pending` nem `confirmed` |
| C-F07-07 | Rascunho não é cancelável | evento em rascunho: `POST …/cancelar` (A) | `422` com `Só é possível cancelar um evento publicado.`; o evento continua rascunho |
| C-F07-08 | Isolamento (R13) | `POST /organizador/eventos/<id publicado de A>/cancelar` com `/tmp/b` | `404` sem dados; o evento continua publicado |
| C-F07-09 | Compras pela API contam no check-in, no painel e no cancelamento (CI-01) | evento novo (lotação 3, R$ 10,00): 1 compra pela vitrine (0001) e 1 pela API (0001); esperar confirmar; check-in do código da API; painel; cancelar; painel e consulta dos dois pela API | antes: Confirmados 2, Check-ins 1, Receita `R$ 20,00`; check-in do ingresso da API → `Entrada liberada`; depois de cancelar: Estornados 2, Receita `R$ 0,00`, os dois `refunded` na API |
| C-F07-10 | Testes automatizados | saída de `./scripts/gates.sh` (`test/cancellation.test.js`, `test/integration.test.js`) | passam, incluindo resposta tardia do gateway e cancelamento concorrente com compras |
| C-F07-11 | Gates | `./scripts/gates.sh; echo $?` | código 0 |

## Mapeamento critério → itens

| Critério (PRD) | Itens |
|---|---|
| CA-F07-01 | C-F07-01, C-F07-02, C-F07-03 |
| CA-F07-02 | C-F07-02 |
| CA-F07-03 | C-F07-02, C-F07-10 |
| CA-F07-04 | C-F07-04, C-F07-07 |
| CA-F07-05 | C-F07-06 |
| CA-F07-06 | C-F07-08 |
| CX-11 (F07→F02) | C-F07-03, C-F07-04 |
| CX-12 (F07→F03) | C-F07-02, C-F07-10 |
| CX-13 (F07→F04) | C-F07-02, C-F07-06 |
| CX-14 (F07→F05) | C-F07-03, C-F07-02 |
| CX-15 (F07→F06) | C-F07-05 |
| CI-01 (integração) | C-F07-09, C-F07-10 |
