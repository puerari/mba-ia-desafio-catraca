# Contrato F06 — Check-in e painel

## Pré-requisitos de ambiente

- Os da F01. Clone limpo do commit avaliado; `./scripts/up.sh` (modo padrão).
- `WEB=http://localhost:3000`; sessões e criação/publicação de eventos como nos contratos da F02 e da F04 (`/tmp/a` organizador A, `/tmp/b` organizador B, `/tmp/p` participante).
- Check-in: `curl -s -b /tmp/a --data-urlencode code=<código> $WEB/organizador/eventos/<id>/checkin | grep -o 'id="checkin-result"[^<]*<'` (ou procurar a mensagem no HTML).
- Painel: `curl -s -b /tmp/a $WEB/organizador/eventos/<id> | grep -o 'data-metric="[a-z]*">[^<]*'`.
- Códigos e status: `docker compose exec -T db psql -U catraca -d catraca -tAc "select code,status,checked_in_at is not null from tickets where event_id='<id>'"`.

## Itens verificáveis

| ID | Item | Como verificar | Esperado |
|---|---|---|---|
| C-F06-01 | Seções na página de gestão do dono (R04, CX-09) | `GET /organizador/eventos/<id>` com `/tmp/a` | a página tem o painel (as seis linhas: Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita, Estornados) e o formulário de check-in |
| C-F06-02 | Mensagens de R10 na ordem | evento E1 (lotação 3) publicado; C1 = compra pela vitrine com 0001 (esperar confirmar); C2 = compra com 0004 (fica pendente ~35 s); evento E2 de A com um ingresso C3; check-in em E1 com: C1; C1 de novo; C2; `ZZZZZZZZ`; C3 | `Entrada liberada`; `Ingresso já utilizado`; `Ingresso não confirmado`; `Ingresso inválido para este evento`; `Ingresso inválido para este evento` |
| C-F06-03 | `Evento cancelado` (R10) | marcar E1 como `cancelled` no banco (`update events set status='cancelled' …`); check-in com um código **confirmado** de E1 e com `ZZZZZZZZ` | código de E1 → `Evento cancelado`; `ZZZZZZZZ` → `Ingresso inválido para este evento` |
| C-F06-04 | Check-in marca o ingresso | após C-F06-02: consultar o banco | C1 com `checked_in_at` preenchido; os outros não |
| C-F06-05 | Check-in simultâneo libera uma vez | saída de `./scripts/gates.sh` (`test/checkin-dashboard.test.js`) | teste de check-in simultâneo passa (uma `Entrada liberada`, demais `Ingresso já utilizado`) |
| C-F06-06 | Painel bate com os ingressos (R12, R05) | evento E (lotação 3, R$ 100,00): compra 0001 (C1), esperar; editar preço para R$ 150,00 e lotação 4; compra 0001; compra 0004 (pendente); check-in de C1; ler o painel | Confirmados 2, Pendentes 1, Check-ins 1, Vagas disponíveis 1, Receita `R$ 250,00`, Estornados 0 |
| C-F06-07 | Estornados e receita sem estornos (R12) | no evento de C-F06-06, marcar no banco um confirmado como `refunded`; ler o painel | Confirmados 1, Estornados 1, Receita igual ao preço do confirmado restante |
| C-F06-08 | Compras de outro canal entram no painel e no check-in (CX-10) | saída de `./scripts/gates.sh` (teste com ingresso de canal `partner` criado por `ctx.tickets.purchase`) | o ingresso conta no painel e libera no check-in |
| C-F06-09 | Isolamento (R13, CX-09) | com `/tmp/b`: `GET /organizador/eventos/<id de A>` e `POST /organizador/eventos/<id de A>/checkin` com um código válido | `404` nos dois, sem nome, números ou mensagens de check-in; o ingresso continua sem check-in |
| C-F06-10 | Gates | `./scripts/gates.sh; echo $?` | código 0 |

## Mapeamento critério → itens

| Critério (PRD) | Itens |
|---|---|
| CA-F06-01 | C-F06-02, C-F06-03 |
| CA-F06-02 | C-F06-02, C-F06-04, C-F06-05 |
| CA-F06-03 | C-F06-06, C-F06-07 |
| CA-F06-04 | C-F06-01, C-F06-09 |
| CX-09 (F06→F02) | C-F06-01, C-F06-09 |
| CX-10 (F06→F04) | C-F06-06, C-F06-08, C-F06-02 |
