# Relatório — Fluxo do avaliador na `main`

| Campo | Valor |
|---|---|
| Data | 2026-12-05 22:00 (-03:00) |
| Escopo | Fluxo do avaliador do enunciado, passos 1 a 17 (passo 18 como observações) |
| Commit avaliado | `cd111ca434fc1580278d7f74afa939c2e637c970` (branch `main`, "Merge PR #7: entrega final") |
| Ferramenta | Claude Code, subagente `general-purpose` com contexto vazio (não implementou nada do projeto) |
| Modelo | Claude Opus 5.5 (`claude-opus-5-5`) |
| Avaliador | agente independente |
| Veredito geral | **REPROVADO**: os passos 1 a 16 foram aprovados. O passo 17 foi reprovado porque a **primeira** execução de `./scripts/gates.sh` falhou (115/116, teste intermitente). As três execuções seguintes passaram (116/116). Causa e detalhes estão no passo 17 e em Observações. |

## Ambiente

- Host Windows 11 com WSL2 Ubuntu (kernel `6.18.58.1-microsoft-standard-WSL2`), Docker 28.1.1, Docker Compose v2.34.0, Node v22.18.0 no host.
- Clone limpo: `git clone https://github.com/puerari/mba-ia-desafio-catraca /tmp/fluxo-final`. Antes de subir, não havia nenhum container, rede ou volume `catraca*` na máquina, e a porta 3000 estava livre.
- Modo padrão, como o avaliador real: `./scripts/up.sh` sem variáveis, porta 3000, projeto Compose `catraca`, `GATEWAY_DELAY_SCALE=1`.
- `$WEB` = `$API` = `http://localhost:3000`, `$KEY` = `catraca-parceiro-2026` (README, seções Endereços e Credenciais).
- Passos executados à mão com `curl` (cookie jar e formulários HTML). O texto das páginas foi extraído removendo as tags. Os tempos foram medidos com `date +%s.%N` no WSL.
- **Relógio do host:** neste WSL2, o relógio monotônico anda cerca de 6,5% mais rápido que o de parede, e o de parede recua cerca de 1,9 s periodicamente. Medição independente: `sleep 31` no WSL levou 29,1 s de relógio de parede; um `setTimeout(31000)` em Node mediu 31.028 ms em `hrtime` e 29.099 ms em `Date.now()`; um cronômetro do Windows marcou 58,5 s para 62 s monotônicos; em 20 s monotônicos, `Date.now()` avançou 18.066 ms, com 1 recuo de 1.934 ms. Isso explica as duas ressalvas abaixo: o teste intermitente e os atrasos do gateway.

## Veredito por passo

| Passo | Veredito | Evidência (resumo) |
|---|---|---|
| 1 | APROVADO | `./scripts/up.sh` → rc=0 em 13 s; app, gateway e db `healthy`; `GET /` → 200; seed carregada (login de A, B e participante → 303). |
| 2 | APROVADO | A cria E1 (`evt_ejtty2htnn7n`, lotação 2, R$ 100,00, 05/01/2027 20:00) → 303, status Rascunho. A vitrine deslogada não mostra E1 (0 ocorrências) e a API devolve `[]`. |
| 3 | APROVADO | Criar com a data de ontem (2026-12-04T20:00) → HTTP 422 "A data de início precisa estar no futuro." O evento não foi criado (a lista de A mostra só E1). |
| 4 | APROVADO | Publicar → 303, status Publicado. Aparece na vitrine deslogada. API: `{"id":"evt_ejtty2htnn7n",...,"priceCents":10000,"availableSeats":2}`. |
| 5 | APROVADO | Cadastro pela interface → 303. Compra na vitrine com 0001 → 303 em 0,05 s. "Meus ingressos": `E1 Fluxo Final · pendente · PWGVS77R` em t+0,07 s, e `confirmado` em t+4,25 s (pendente ainda em t+3,74 s). C1=`PWGVS77R`. |
| 6 | APROVADO | API com 0004 → `202 {"ticketId":"tkt_022fcgfvxnt8","code":"QTK66AVY","status":"pending"}`. A listagem passa a mostrar `availableSeats":0`. |
| 7 | APROVADO | Em t+2,03 s do passo 6: API com 0001 → `409 {"error":"sold_out"}`. A página do evento para o participante do passo 5 exibe "Ingressos esgotados" (sem formulário). Uma tentativa de compra pela vitrine → 409 "Ingressos esgotados". |
| 8 | APROVADO | T2 lido como `pending` em leituras a cada ~0,55 s e `declined` na leitura de t+29,8 s (relógio de parede, ver Observações). Em t+45,3 s: `"status":"declined"` e `availableSeats":1`. T3 (0001) → 202 `pending`, `confirmed` em t+2,87 s. |
| 9 | APROVADO | Lotação 1 → 422 "A lotação não pode ficar menor que as vagas ocupadas (2)." Preço 150,00 e lotação 3 → 303. T4 confirmado em 4,05 s. Painel: Confirmados 3, Pendentes 0, Check-ins 0, Vagas disponíveis 0, Receita R$ 350,00, Estornados 0. |
| 10 | APROVADO | C1 → "Entrada liberada"; C1 de novo → "Ingresso já utilizado"; C2 (`QTK66AVY`) → "Ingresso não confirmado"; `ZZZZZZZZ` → "Ingresso inválido para este evento". Painel com Check-ins 1. URL: `/organizador/eventos/evt_ejtty2htnn7n`. |
| 11 | APROVADO | B: a lista mostra "Você ainda não criou nenhum evento."; o GET da URL de E1 → 404 genérico, com 0 ocorrências de nome, local, números ou códigos. POSTs de B em E1 (publicar, cancelar, checkin, editar) → 404. B cria e publica E2 (`evt_ftlkpt7b4rsl`, lotação 1, R$ 20,00), pega o id na API e compra → 202, C3=`3Q5EWQ25`. Participante da seed → 403 "Acesso restrito a organizadores." (0 dados). Deslogado → 303 para `/entrar` (0 dados). A, check-in de C3 em E1 → "Ingresso inválido para este evento". |
| 12 | APROVADO | E3 (`evt_pyprl610d1mu`, lotação 5, R$ 50,00) publicado, com a gestão aberta antes das compras. T5 (0003) em t+0,02 s, T6 (0001) em t+0,03 s, T6 `confirmed` em t+2,86 s. Painel antes: 1/1/0/3/R$ 50,00/0. Cancelamento em t+2,89 s da compra de T5 → HTTP 200. |
| 13 | APROVADO | 0,1 s após o cancelamento: T6 `refunded` e T5 `cancelled`. E3 fora da vitrine (0) e da API. Compra de E3 → `404 {"error":"event_not_available"}`. A gestão de E3 só tem o form de check-in ("Evento cancelado. Não pode ser editado nem republicado."). POST direto em editar → 422 "Evento cancelado não pode ser editado."; publicar → 422. |
| 14 | APROVADO | Em t+45,8 s da compra de T5: T5 continua `cancelled` (o log do gateway mostra o webhook de aprovação de T5 entregue 33 s depois da compra, sem efeito). Check-in de C6 (`H8BAX4TP`) → "Evento cancelado". Painel E3: 0/0/0/0/R$ 0,00/1. |
| 15 | APROVADO | E4 (`evt_v9l6rzk6zkpz`): `5 202` e `25 409`; painel Confirmados 5 e Vagas 0 em 2,87 s. E5 (`evt_quwr63l5eb35`): `5 202` e `25 409`; painel com Confirmados 5 e Vagas 0 em 3,72 s. Três rajadas extras em eventos novos: sempre 5×202 `pending` e 25×409 `sold_out`. |
| 16 | APROVADO | As 3 rotas, sem cabeçalho e com chave errada → `401 {"error":"unauthorized"}` (6/6). `cardNumber:"123"` → `422 invalid_request`. `tkt_naoexiste` → `404 ticket_not_found`. |
| 17 | **REPROVADO** | Gates: a **1ª execução falhou** (rc=1, `ℹ pass 115 ℹ fail 1`, teste `a resposta tardia do gateway (aprovação de T5) chega e não muda nada`). As execuções 2, 3 e 4 passaram (rc=0, 116/116, "Gates: OK"). Derrubar: rc=0, sem container `catraca*`, nada escutando em 3000. Subir de novo: rc=0 em 15 s, seed "0 conta(s) criada(s), 3 já existia(m)", as 3 credenciais logam. `seed.sh` 2× → rc=0 sem duplicar. |

## Evidências

### Passo 1 — subida a partir do clone limpo

```text
$ git rev-parse HEAD
cd111ca434fc1580278d7f74afa939c2e637c970
$ docker ps -a | grep catraca ; docker volume ls | grep catraca ; ss -ltn | grep 3000
(nada; porta 3000 livre)
$ ./scripts/up.sh          # rc=0 dur=13s
 Container catraca-db-1  Healthy
 Container catraca-gateway-1  Healthy
 Container catraca-app-1  Healthy
Catraca no ar.
  Produto ($WEB):          http://localhost:3000
  API de parceiros ($API): http://localhost:3000  (rotas em /api/partner/...)
$ curl -s -o /dev/null -w "WEB %{http_code}\n" http://localhost:3000/
WEB 200
$ curl -c a.jar -d "email=organizador.a@catraca.dev&password=catraca123" $WEB/entrar
login 303 -> http://localhost:3000/organizador
```

### Passos 2 a 4 — rascunho, data passada, publicação

```text
$ curl -b a.jar --data-urlencode name="E1 Fluxo Final" ... startsAt=2027-01-05T20:00 capacity=2 price=100,00 $WEB/organizador/eventos
criar E1: 303 -> http://localhost:3000/organizador/eventos/evt_ejtty2htnn7n
(gestão) Status Rascunho | Lotação 2 | Preço R$ 100,00
$ curl -s $WEB/ | grep -c "E1 Fluxo Final"
0
$ curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"
[]
$ curl -b a.jar ... startsAt=2026-12-04T20:00 ... $WEB/organizador/eventos
criar passado: 422
 A data de início precisa estar no futuro.
$ curl -b a.jar -X POST $WEB/organizador/eventos/evt_ejtty2htnn7n/publicar
publicar: 303 -> .../evt_ejtty2htnn7n?msg=publicado
(vitrine deslogada) E1 Fluxo Final | 05/01/2027 20:00 | Bar do Teste | R$ 100,00
$ curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"
[{"id":"evt_ejtty2htnn7n","name":"E1 Fluxo Final","startsAt":"2027-01-05T20:00:00-03:00","priceCents":10000,"availableSeats":2}]
```

### Passo 5 — compra na vitrine

```text
cadastro: 303 -> http://localhost:3000/
comprar: 303 -> http://localhost:3000/meus-ingressos?msg=compra (0.052194s)
t+.068s:  E1 Fluxo Final   05/01/2027 20:00   pendente   PWGVS77R
t+3.74s:  E1 Fluxo Final   05/01/2027 20:00   pendente   PWGVS77R
t+4.25s:  E1 Fluxo Final   05/01/2027 20:00   confirmado   PWGVS77R
Meus ingressos: Evento Início Status Código | E1 Fluxo Final | 05/01/2027 20:00 | confirmado | PWGVS77R
```

### Passos 6 a 8 — pendente ocupa vaga, esgotado, recusa libera vaga

```text
[passo 6] 21:47:03.847
{"ticketId":"tkt_022fcgfvxnt8","code":"QTK66AVY","status":"pending"}
HTTP 202
[{"id":"evt_ejtty2htnn7n",...,"priceCents":10000,"availableSeats":0}]
[passo 7] t+2.030s
{"error":"sold_out"}
HTTP 409
vitrine (participante passo 5) - pagina do evento:  Ingressos esgotados
tentativa de compra na vitrine: HTTP 409 ->  Ingressos esgotados
t+10.62s T2 "status":"pending"   (primeira leitura do laço; leituras a cada ~0,55 s, imprime só na mudança)
t+29.81s T2 "status":"declined"
[passo 8] t+45.34s
{"ticketId":"tkt_022fcgfvxnt8","code":"QTK66AVY","eventId":"evt_ejtty2htnn7n","status":"declined","checkedIn":false}
[{"id":"evt_ejtty2htnn7n",...,"availableSeats":1}]
T3: {"ticketId":"tkt_tg0tkfk2fmxe","code":"HX4W27RJ","status":"pending"} HTTP 202
t+2.866s {"ticketId":"tkt_tg0tkfk2fmxe",...,"status":"confirmed","checkedIn":false}
```

Log do gateway para T2: `00:47:03.866Z cobrança tkt_022fcgfvxnt8 (final 0004) → declined em 31.48 s` e `00:47:33.364Z webhook ... entregue`. Pelo relógio de parede a entrega veio 29,5 s depois, pela deriva do relógio deste host (ver Ambiente).

### Passo 9 — lotação, preço e painel

```text
reduzir lotação para 1: HTTP 422 ->  A lotação não pode ficar menor que as vagas ocupadas (2).
(gestão) Lotação 2 | Preço R$ 100,00
preço 150,00 e lotação 3: HTTP 303 -> .../evt_ejtty2htnn7n?msg=salvo
(gestão) Lotação 3 | Preço R$ 150,00
T4: {"ticketId":"tkt_f4207ay4ezxg","code":"HB69CKPU","status":"pending"} HTTP 202
t+4.053s {...,"status":"confirmed","checkedIn":false}
Painel: Confirmados 3 | Pendentes 0 | Check-ins 0 | Vagas disponíveis 0 | Receita R$ 350,00 | Estornados 0
```

### Passo 10 — check-in

```text
[200] PWGVS77R ->  Entrada liberada
[200] PWGVS77R ->  Ingresso já utilizado
[200] QTK66AVY ->  Ingresso não confirmado
[200] ZZZZZZZZ ->  Ingresso inválido para este evento
Painel: Confirmados 3 | Pendentes 0 | Check-ins 1 | Vagas disponíveis 0 | Receita R$ 350,00 | Estornados 0
URL gestão: http://localhost:3000/organizador/eventos/evt_ejtty2htnn7n
```

### Passo 11 — isolamento entre organizadores e perfis

```text
login B 303 -> /organizador
lista B: Meus eventos | Criar evento | Você ainda não criou nenhum evento.
B GET /organizador/eventos/evt_ejtty2htnn7n: HTTP 404
  Página não encontrada | O endereço não existe ou você não tem acesso a ele.
  grep -ciE "E1 Fluxo|Bar do Teste|350|PWGVS77R|Confirmados" → 0
B POST publicar/cancelar/checkin/editar em E1: 404 / 404 / 404 / 404
criar E2: 303 -> .../evt_ftlkpt7b4rsl ; publicar E2: 303
E2 (da API)=evt_ftlkpt7b4rsl
C3 compra: {"ticketId":"tkt_63k11mo38swc","code":"3Q5EWQ25","status":"pending"} HTTP 202
participante seed GET gestão E1: HTTP 403 | Acesso negado | Acesso restrito a organizadores. | dados de E1: 0
participante seed GET /organizador: 403
deslogado GET gestão E1: HTTP 303 -> /entrar?next=%2Forganizador%2Feventos%2Fevt_ejtty2htnn7n | dados de E1: 0
visitante GET /organizador: 303 -> /entrar?next=%2Forganizador
A check-in C3 em E1:  Ingresso inválido para este evento
```

### Passos 12 a 14 — cancelamento

```text
t+.0156s T5: {"ticketId":"tkt_p6mt4tdgksny","code":"7AF5SAWX","status":"pending"}
t+.0326s T6: {"ticketId":"tkt_diijxxdr8wxy","code":"H8BAX4TP","status":"pending"}
t+2.862s T6 confirmed
painel antes do cancelamento: Confirmados 1 Pendentes 1 Check-ins 0 Vagas disponíveis 3 Receita R$ 50,00 Estornados 0
t+2.891s cancelando E3 → cancelar: HTTP 200
t+2.916s [passo 13]
T6: {...,"status":"refunded","checkedIn":false}
T5: {...,"status":"cancelled","checkedIn":false}
vitrine contém E3? 0
API listagem: [E1, E2]  (sem E3)
compra E3 API: {"error":"event_not_available"} HTTP 404
decorrido desde cancelamento: .1002s
(gestão E3) Evento cancelado. Não pode ser editado nem republicado. | forms: /sair, /checkin (sem editar/publicar/cancelar)
POST editar direto: HTTP 422 -> Evento cancelado não pode ser editado.
POST publicar (republicar): HTTP 422
[passo 14] t+45.78s
T5: {"ticketId":"tkt_p6mt4tdgksny",...,"status":"cancelled","checkedIn":false}
T6: {"ticketId":"tkt_diijxxdr8wxy",...,"status":"refunded","checkedIn":false}
check-in C6=H8BAX4TP: HTTP 200 → Evento cancelado
Painel E3: Confirmados 0 | Pendentes 0 | Check-ins 0 | Vagas disponíveis 0 | Receita R$ 0,00 | Estornados 1
gateway: 00:49:34.323Z cobrança tkt_p6mt4tdgksny (final 0003) → approved em 35.04 s
gateway: 00:50:07.454Z webhook tkt_p6mt4tdgksny entregue (approved, tentativa 1)   ← tardio, sem efeito
```

### Passo 15 — 30 compras simultâneas

```text
$ seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -X POST "$API/api/partner/events/$E4/purchases" ... | sort | uniq -c
== E4=evt_v9l6rzk6zkpz  API: {...,"priceCents":1000,"availableSeats":5}
      5 202
     25 409
t+2.866s painel:  Confirmados 5   Pendentes 0   Check-ins 0   Vagas disponíveis 0   Receita R$ 50,00   Estornados 0
== E5=evt_quwr63l5eb35  API: {...,"priceCents":1000,"availableSeats":5}
      5 202
     25 409
t+3.724s painel:  Confirmados 5   Pendentes 0   Check-ins 0   Vagas disponíveis 0   Receita R$ 50,00   Estornados 0
extra 1 (evt_qk4r0838rr0y):       5 202 pending;     25 409 sold_out;
extra 2 (evt_daeh3pteneuy):       5 202 pending;     25 409 sold_out;
extra 3 (evt_xi4sfwl1e16t):       5 202 pending;     25 409 sold_out;
```

### Passo 16 — autenticação e erros da API

```text
[none] GET events: {"error":"unauthorized"} HTTP 401
[none] POST purchase: {"error":"unauthorized"} HTTP 401
[none] GET ticket: {"error":"unauthorized"} HTTP 401
[wrong] GET events: {"error":"unauthorized"} HTTP 401
[wrong] POST purchase: {"error":"unauthorized"} HTTP 401
[wrong] GET ticket: {"error":"unauthorized"} HTTP 401
cardNumber 123: {"error":"invalid_request"} HTTP 422
ticket inexistente: {"error":"ticket_not_found"} HTTP 404
--- extras de ordem de erros:
card 123 em evento inexistente (422 antes de 404): {"error":"invalid_request"} HTTP 422
evento inexistente: {"error":"event_not_available"} HTTP 404
email mal formado: {"error":"invalid_request"} HTTP 422
sem chave + corpo inválido (401 primeiro): {"error":"unauthorized"} HTTP 401
```

### Passo 17 — gates, derrubar e subir de novo

```text
$ ./scripts/gates.sh        # execução 1: rc=1 dur=50s
eslint . (ok) | check-docs: OK (7 features, 7 contratos)
ℹ tests 116  ℹ pass 115  ℹ fail 1
test at test/cancellation.test.js:239:5
✖ a resposta tardia do gateway (aprovação de T5) chega e não muda nada (CA-F07-03, CX-12) (1619.474051ms)
  AssertionError [ERR_ASSERTION]: o webhook chegou depois do cancelamento
      at TestContext.<anonymous> (file:///app/test/cancellation.test.js:242:14)
$ ./scripts/gates.sh        # execução 2: rc=0 dur=48s  ℹ pass 116 ℹ fail 0  Gates: OK
$ ./scripts/gates.sh        # execução 3: rc=0 dur=50s  ℹ pass 116 ℹ fail 0  Gates: OK
$ ./scripts/gates.sh        # execução 4: rc=0 dur=45s  ℹ pass 116 ℹ fail 0  Gates: OK
$ docker ps -a | grep gates
nenhum container de gates restante

$ ./scripts/down.sh
 Container catraca-gateway-1  Removed
 Container catraca-db-1  Removed
 Network catraca_default  Removed
Catraca derrubada.
$ docker ps -a | grep catraca
(nenhum container catraca)
$ ss -ltn | grep 3000
(nada escutando em 3000)
$ curl -m 3 http://localhost:3000/
000 (sem resposta)
$ docker volume ls | grep catraca
local     catraca_db-data          ← mantido de propósito (down sem --purge, documentado)

$ ./scripts/up.sh           # rc=0 dur=15s
app-1  | seed concluída: 0 conta(s) criada(s), 3 já existia(m)
login 303 -> /organizador   (organizador.a@catraca.dev / catraca123)
login 303 -> /organizador   (organizador.b@catraca.dev / catraca123)
login 303 -> /              (participante@catraca.dev / catraca123)
login senha errada: 401
$ ./scripts/seed.sh ; ./scripts/seed.sh
seed concluída: 0 conta(s) criada(s), 3 já existia(m)   rc=0
seed concluída: 0 conta(s) criada(s), 3 já existia(m)   rc=0
$ psql ... select email from users where email like '%@catraca.dev'
organizador.a@catraca.dev | organizador.b@catraca.dev | participante@catraca.dev   (e-mail é UNIQUE)
```

**Por que o passo 17 foi reprovado.** O enunciado pede "Rode o comando de gates: passa", e a primeira execução não passou. A falha vem de uma asserção frágil em `test/cancellation.test.js:242`: `assert.ok(Date.now() > cancelledAt, ...)`. Ela compara dois instantes de **relógio de parede** separados por cerca de 1,6 s. Neste host (WSL2), o relógio de parede recua cerca de 1,9 s periodicamente (medido: 1 recuo de 1.934 ms em 20 s), e a comparação falha quando o recuo cai dentro dessa janela. O comportamento do produto está correto: no mesmo teste, a parte que importa (T5 continua `cancelled` depois do webhook) não chegou a falhar, e o fluxo manual do passo 14 confirmou isso. Mesmo assim, o comando de gates foi intermitente, 1 falha em 4 execuções. Para corrigir, a ordem tem de vir de um relógio monotônico (`performance.now()`/`process.hrtime`) ou do estado do gateway (por exemplo, `charge.status` era `processing` no cancelamento e virou `delivered` depois), e não de `Date.now()`.

## Script automatizado (evidência complementar)

```text
$ node scripts/evaluator-flow.mjs      # rc=0 dur=104s, com o produto no ar
Fluxo do avaliador contra WEB=http://localhost:3000 API=http://localhost:3000 (rodada MXB4NJUE)
PASS  [passo 1] produto acessível (/health 200)
...
PASS  [passo 5] ingresso confirmado em até 5 s  (1.8 s)
...
PASS  [passo 15] E4: 30 compras simultâneas → 5×202 e 25×409  ({"c202":5,"c409":25,"other":[]})
PASS  [passo 15] E5: 30 compras simultâneas → 5×202 e 25×409  ({"c202":5,"c409":25,"other":[]})
...
PASS  [passo 16] ticketId inexistente → 404 ticket_not_found  ({"error":"ticket_not_found"})
Resultado: 54/54 verificações passaram.
```

## Observações (passo 18 e artefatos; não alteram o veredito acima)

1. **Atrasos do gateway e relógio do host.** `src/gateway/rules.js` sorteia 2–4,5 s (finais 0001, 0002 e outros) e 31–39 s (0003, 0004), dentro das faixas do brief, e o log confirma (`declined em 31.48 s`, `approved em 35.04 s`). Neste WSL2, porém, o relógio monotônico (que o `setTimeout` usa) anda cerca de 6,5% mais rápido que o tempo real. Por isso, pelo relógio de parede, a recusa de T2 (0004) chegou em cerca de 29,5 s, abaixo do piso de 30 s do brief, e o webhook de T5 (0003) em 33,1 s. A causa é o ambiente, não a lógica do produto. Mas a folga de 1 s no piso (31 s contra 30 s) não absorve essa deriva. Nenhum passo do fluxo depende do piso: o passo 7 só exige o 409 antes de 30 s, e foi feito em t+2 s.
2. **Paralelismo (W2 e W4)** conferido com `gh pr view <n> --json commits`. Os 4 PRs estão `MERGED`.
   - #1 (F03): primeiro commit 23:06:59Z, último 23:25:58Z. #2 (F02): primeiro 23:06:58Z, último 23:29:41Z. Cada primeiro commit é anterior ao último do outro: OK.
   - #4 (F06): primeiro commit 23:57:57Z, último 00:11:28Z. #5 (F05): primeiro 23:57:56Z, último 00:13:07Z. OK.
   - Os PRs estão listados no README.
3. **Relatórios de feature:** 8 relatórios, cada um aparece em **um único commit** (`git log --format="%h %ad" --date=iso -- <arquivo>` → 1 linha). O mais recente de cada feature tem "Veredito geral APROVADO" e nenhuma linha `REPROVADO`. A F02 tem 1 relatório reprovado (20:16) e 1 aprovado (20:27).
4. **project-state.json:** F01 a F07 estão `done`, e todos os `latestReport` existem e são os mais recentes de cada pasta.
5. **PRD:** 7 features (F01–F07) com provê/consome, grafo e waves (W2 e W4 com 2 features cada), critérios por feature, critérios cross-feature (CX-*) e fora de escopo (seção 7). R01 a R13 são citadas, e todos os CX-* aparecem em pelo menos um `contract.md`. Cada pasta de feature tem `spec.md`, `plan.md`, `contract.md` e `reports/`. `scripts/check-docs.mjs` → "OK (7 features, 7 contratos)".
6. **AGENTS.md / CLAUDE.md:** o AGENTS.md tem os comandos de subir, derrubar e gates, as regras e o mapa dos artefatos. O CLAUDE.md só aponta para o AGENTS.md.
7. **README:** tem as seções Como rodar, Endereços, Credenciais, Mapa dos artefatos (com os links dos PRs), Decisões (stack, R07, gateway assíncrono, isolamento da avaliação) e Regras de entrega. O link `docs/reports/` do mapa não existia no commit avaliado: a pasta é criada por este relatório.
8. **Derrubar** sem `--purge` mantém o volume `catraca_db-data`, como o README documenta. Containers, rede e porta somem, o que atende ao critério ("nenhuma porta responde e nenhum container continua rodando").
9. A primeira subida levou 13 s porque as camadas da imagem já estavam em cache nesta máquina. O `--build` roda sempre, então numa máquina sem cache só o tempo de build muda.
