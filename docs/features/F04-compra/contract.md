# Contrato F04 — Compra e ingressos

## Pré-requisitos de ambiente

- Os da F01. Clone limpo do commit avaliado; `./scripts/up.sh` (modo padrão: gateway com os prazos reais).
- `WEB=http://localhost:3000`; sessões como no contrato da F02 (`/tmp/a` organizador A, `/tmp/p` participante da seed); `FUT=$(date -d '+30 days' +%Y-%m-%dT21:00)`.
- Criar e publicar evento como A: `POST /organizador/eventos` (campos `name`, `startsAt`, `venue`, `capacity`, `price`) e `POST /organizador/eventos/<id>/publicar`.
- Comprar pela vitrine: `curl -s -b /tmp/p -o /dev/null -w '%{http_code} %{redirect_url}\n' -d cardNumber=<cartão> $WEB/eventos/<id>/comprar`.
- Status no banco: `docker compose exec -T db psql -U catraca -d catraca -tAc "select code,status,price_cents from tickets where event_id='<id>' order by created_seq"`.

## Itens verificáveis

| ID | Item | Como verificar | Esperado |
|---|---|---|---|
| C-F04-01 | Conta nova compra e vê o ingresso pendente (CX-03, R06, R09) | criar conta em `/cadastro` (cookie `/tmp/n`); evento de lotação 2, R$ 100,00, publicado; comprar com `4000000000000001` medindo o tempo (`-w '%{time_total}'`); `GET /meus-ingressos` logo em seguida | compra `303` para `/meus-ingressos?msg=compra` em menos de 1 s; a página lista o nome do evento, `pendente` e um código de 8 caracteres maiúsculos |
| C-F04-02 | Confirmação em até 5 s com final 0001 (R08, CX-06) | recarregar `/meus-ingressos` a cada segundo por até 5 s | o mesmo ingresso aparece `confirmado` em ≤ 5 s |
| C-F04-03 | Pendente ocupa vaga; recusa libera (R05, R06, R08, CX-06) | evento de lotação 1 publicado; comprar com `4000000000000002`; imediatamente `GET /eventos/<id>`; nova compra com `4000000000000001`; esperar 6 s; `GET /eventos/<id>` de novo | logo após a compra: página com `Ingressos esgotados` e sem formulário; segunda compra → `409` com `Ingressos esgotados`; após 6 s o primeiro ingresso está `declined` no banco e a página volta a ter o formulário |
| C-F04-04 | Esgotado na vitrine (R07) | evento de lotação 1; comprar com `4000000000000001`; esperar confirmar; `GET /eventos/<id>` e nova compra | página com `Ingressos esgotados` no lugar do formulário; compra → `409` com `Ingressos esgotados` |
| C-F04-05 | Lotação sob compras simultâneas (R07) | evento novo de lotação 5; `seq 30 \| xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -b /tmp/p -d cardNumber=4000000000000001 $WEB/eventos/<id>/comprar \| sort \| uniq -c`; repetir em mais 2 eventos novos; contar ingressos no banco | em cada rodada exatamente `5 303` e `25 409`; exatamente 5 ingressos por evento |
| C-F04-06 | Testes automatizados de concorrência | saída de `./scripts/gates.sh` (`test/purchase-concurrency.test.js`) | rodadas múltiplas (serviço e HTTP) passam: sempre 5 sucessos e 25 `sold_out` |
| C-F04-07 | Preço vigente gravado na compra (R03, R12, CX-05) | evento a R$ 100,00 com lotação 3; comprar 1; editar preço para `150,00`; comprar 1; consultar `price_cents` | `10000` e `15000`, na ordem das compras |
| C-F04-08 | Lotação vs. ocupadas reais (R03, R05, CX-05) | no evento de C-F04-07 (2 ocupadas), editar como A com `capacity=1`, depois `capacity=4` | `capacity=1` → `422` com `A lotação não pode ficar menor que as vagas ocupadas (2).`; `capacity=4` → `303` (aceito) |
| C-F04-09 | Cartão inválido recusado antes de criar ingresso | comprar com `cardNumber=123` e com `cardNumber=40000000000000011` | `422` com `Número de cartão inválido`; nenhum ingresso novo no banco |
| C-F04-10 | Só evento publicado vende (R02, CX-04) | evento em rascunho: `GET /eventos/<id>` e `POST /eventos/<id>/comprar` como participante | `404` nos dois; nenhum ingresso |
| C-F04-11 | Visitante e organizador não compram (CX-03) | `POST /eventos/<id publicado>/comprar` sem cookie; com `/tmp/a` | visitante → `303` para `/entrar?next=…`; organizador → `403` |
| C-F04-12 | Código único de 8 caracteres (R09) | `select count(*), count(distinct code) from tickets`; `\d tickets` (restrição `UNIQUE`) | contagens iguais; índice único em `code`; códigos casam `^[A-Z0-9]{8}$` |
| C-F04-13 | Gates | `./scripts/gates.sh; echo $?` | código 0 |

## Mapeamento critério → itens

| Critério (PRD) | Itens |
|---|---|
| CA-F04-01 | C-F04-01 |
| CA-F04-02 | C-F04-02, C-F04-03 |
| CA-F04-03 | C-F04-03 |
| CA-F04-04 | C-F04-04, C-F04-03 |
| CA-F04-05 | C-F04-05, C-F04-06 |
| CA-F04-06 | C-F04-07 |
| CA-F04-07 | C-F04-09 |
| CA-F04-08 | C-F04-10 |
| CA-F04-09 | C-F04-12 |
| CX-03 (F04→F01) | C-F04-01, C-F04-11 |
| CX-04 (F04→F02) | C-F04-10 |
| CX-05 (F04→F02) | C-F04-07, C-F04-08 |
| CX-06 (F04→F03) | C-F04-02, C-F04-03 |
