# Contrato F05 — API de parceiros

## Pré-requisitos de ambiente

- Os da F01. Clone limpo do commit avaliado; `./scripts/up.sh` (modo padrão).
- `WEB=http://localhost:3000`, `API=http://localhost:3000`, `KEY=catraca-parceiro-2026` (chave documentada no README).
- Sessões e criação/publicação de eventos como nos contratos da F02 e da F04 (`/tmp/a` organizador A, `/tmp/p` participante).

## Itens verificáveis

| ID | Item | Como verificar | Esperado |
|---|---|---|---|
| C-F05-01 | Listagem só com publicados, formato exato (R02, CX-07) | criar E (lotação 2, R$ 100,00) sem publicar; `curl -s -H "X-Api-Key: $KEY" $API/api/partner/events`; publicar; repetir | antes: E ausente; depois: objeto `{"id","name","startsAt","priceCents":10000,"availableSeats":2}` com exatamente essas chaves, `startsAt` ISO com fuso (`…-03:00`) |
| C-F05-02 | Compra 202 pendente (R06) | `curl -s -w ' %{http_code}' -X POST "$API/api/partner/events/$E/purchases" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d '{"buyerEmail":"t2@example.com","cardNumber":"4000000000000004"}'` | `{"ticketId":"…","code":"XXXXXXXX","status":"pending"} 202` com exatamente essas chaves |
| C-F05-03 | Consulta de ingresso | `curl -s -H "X-Api-Key: $KEY" $API/api/partner/tickets/$T` (ingresso de C-F05-02) | `200` `{"ticketId","code","eventId","status":"pending","checkedIn":false}` com exatamente essas chaves |
| C-F05-04 | Compra pela API ocupa vaga e esgota a vitrine (R05, R07, CX-08) | após C-F05-02 com outra compra pela API (cartão 0004, E de lotação 2): listagem; `GET /eventos/$E` como participante; nova compra pela API com 0001 | `availableSeats: 0`; página pública com `Ingressos esgotados`; compra → `409 {"error":"sold_out"}` |
| C-F05-05 | Ingresso da vitrine consultável pela API (CX-08, R09) | comprar um evento pela vitrine (participante, 0001); pegar o id no banco (`select id from tickets where channel='storefront' …`); `GET /api/partner/tickets/<id>` após 6 s | `200` com `status: "confirmed"` e `checkedIn: false` |
| C-F05-06 | 401 nas três rotas (sem chave e chave errada) | as três rotas sem `X-Api-Key` e com `X-Api-Key: errada` (inclusive o POST com corpo inválido) | `401 {"error":"unauthorized"}` nos seis casos (e no POST com corpo inválido) |
| C-F05-07 | Ordem dos erros da compra | (a) corpo `{"buyerEmail":"x","cardNumber":"123"}` em evento inexistente; (b) `"cardNumber":"123"` em evento publicado; (c) JSON malformado (`-d '{'`); (d) corpo válido em evento rascunho, inexistente (`evt_nao_existe`) e cancelado (status no banco); (e) corpo válido em evento esgotado | (a), (b), (c) → `422 {"error":"invalid_request"}`; (d) → `404 {"error":"event_not_available"}`; (e) → `409 {"error":"sold_out"}` |
| C-F05-08 | Ingresso inexistente | `GET /api/partner/tickets/tkt_nao_existe` | `404 {"error":"ticket_not_found"}` |
| C-F05-09 | 30 compras simultâneas, duas rodadas (R07) | evento novo de lotação 5 publicado; `seq 30 \| xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -X POST "$API/api/partner/events/$E4/purchases" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' \| sort \| uniq -c`; repetir com outro evento novo (E5) e, de preferência, uma terceira vez | em cada rodada exatamente `5 202` e `25 409`; listagem com `availableSeats: 0` |
| C-F05-10 | Testes automatizados da API | saída de `./scripts/gates.sh` (`test/partner-api.test.js`) | passam, incluindo as 5 rodadas de concorrência |
| C-F05-11 | Gates | `./scripts/gates.sh; echo $?` | código 0 |

## Mapeamento critério → itens

| Critério (PRD) | Itens |
|---|---|
| CA-F05-01 | C-F05-01, C-F05-04 |
| CA-F05-02 | C-F05-02 |
| CA-F05-03 | C-F05-07, C-F05-04, C-F05-06 |
| CA-F05-04 | C-F05-03, C-F05-05, C-F05-08 |
| CA-F05-05 | C-F05-06 |
| CA-F05-06 | C-F05-09, C-F05-10 |
| CX-07 (F05→F02) | C-F05-01 |
| CX-08 (F05→F04) | C-F05-04, C-F05-05 |
