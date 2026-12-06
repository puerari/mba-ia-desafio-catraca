# Relatório — Fluxo do avaliador na `main`

| Campo | Valor |
|---|---|
| Data | 2026-12-05 22:33 (−03:00) |
| Escopo | Fluxo do avaliador do enunciado, passos 1 a 17 (passo 18 registrado em Observações) |
| Commit avaliado | `2a3dfcf88d7f6dedc8fde2af88f872d47321b6a1` (branch `main`, "Merge PR #8: folga do gateway e teste sem relogio de parede") |
| Ferramenta | Claude Code, subagente `general-purpose` com contexto vazio |
| Modelo | Claude Opus 5.5 (`claude-opus-5-5`) |
| Avaliador | agente independente (não implementou nenhuma feature) |
| Veredito geral | **APROVADO**: os 17 passos foram aprovados na execução manual (curl com cookie jar e formulários). O script `scripts/evaluator-flow.mjs` deu 54/54 como evidência complementar. As 3 execuções de `./scripts/gates.sh` passaram (116/116). |

## Ambiente

- Windows 11 com WSL2 Ubuntu (kernel 6.18.58.1-microsoft-standard-WSL2), Docker 28.1.1 (Compose v2), Node v22.18.0, git e gh no WSL.
- Clone limpo: `git clone https://github.com/puerari/mba-ia-desafio-catraca /tmp/fluxo-final2`, depois `git rev-parse HEAD` → `2a3dfcf88d7f6dedc8fde2af88f872d47321b6a1`.
- Modo padrão: `./scripts/up.sh`, sem variáveis extras, porta 3000, projeto Compose `catraca`, `GATEWAY_DELAY_SCALE=1` (padrão). Antes de subir não havia container, volume nem porta 3000 da Catraca. Outros containers da máquina (de outros projetos) não foram tocados.
- `$WEB` = `$API` = `http://localhost:3000`, `$KEY` = `catraca-parceiro-2026`. Contas da seed: `organizador.a@catraca.dev`, `organizador.b@catraca.dev` e `participante@catraca.dev`, todas com a senha `catraca123` (tirado do README).
- **Relógios.** Neste host, o relógio de parede do WSL2 pode recuar cerca de 2 s de vez em quando, e o monotônico anda cerca de 6% adiantado. Usei três fontes de tempo:
  - `date +%s.%N` no WSL, para todos os passos;
  - `powershell.exe -c "Get-Date -Format o"` no Windows, antes e depois das esperas de 45 s (passos 6–8 e 12–14);
  - os horários do log do gateway (`docker compose logs --timestamps gateway`), mais uma medição independente com `[Diagnostics.Stopwatch]` do Windows chamando a API em `localhost:3000` direto do PowerShell.

## Veredito por passo

| Passo | Veredito | Evidência (resumo) |
|---|---|---|
| 1 | APROVADO | `./scripts/up.sh` → exit 0 em 15,1 s (wall WSL). `app`, `db` e `gateway` ficaram healthy e `curl $WEB/` → 200. A seed foi carregada sem nenhum outro passo (no `up` após `--purge`, o log da app diz `seed concluída: 3 conta(s) criada(s), 0 já existia(m)`). |
| 2 | APROVADO | Login de A → 303 `/organizador`. `POST /organizador/eventos` (lotação 2, `100,00`, `2027-01-10T20:00`) → 303 para `/organizador/eventos/evt_6ae3h1sfw77y`, com status "Rascunho". A vitrine deslogada mostra "Nenhum evento à venda no momento." e a API responde `[]` com HTTP 200. |
| 3 | APROVADO | Criação com `startsAt=2026-12-04T20:00` → HTTP 422 com "A data de início precisa estar no futuro."; o evento não aparece na lista de A (0 ocorrências). |
| 4 | APROVADO | `POST …/publicar` → 303 `?msg=publicado`. A vitrine deslogada lista "Fluxo E1 Jazz", e a API devolve `{"id":"evt_6ae3h1sfw77y",…,"priceCents":10000,"availableSeats":2}`. |
| 5 | APROVADO | `POST /cadastro` cria uma conta nova → 303, com o cabeçalho "Olá, Novo Participante". A compra na vitrine com `4000000000000001` → 303 `/meus-ingressos?msg=compra` em 0,05 s. "Meus ingressos" (Evento/Início/Status/Código) mostra `pendente` em 0,07 s e `confirmado` em 3,16 s; código C1 = `HVJ3UUBH`. |
| 6 | APROVADO | Compra pela API com `4000000000000004` → `{"ticketId":"tkt_h744p3c82nsx","code":"NHPG5K7X","status":"pending"}` HTTP 202. Em seguida, a listagem mostra E1 com `availableSeats 0`. |
| 7 | APROVADO | Em t = 0,03 s do passo 6, a compra pela API com 0001 → `{"error":"sold_out"}` HTTP 409. A página do evento para o participante do passo 5 mostra `<p class="sold-out">Ingressos esgotados</p>`, e a tentativa de compra pela vitrine responde 409 com "Ingressos esgotados". |
| 8 | APROVADO | T2 passou a `declined` em t = 33,81 s (wall WSL; o log do gateway mostra 33,47 s entre a cobrança e o webhook). Em t = 46,1 s (no relógio do Windows, de 22:20:53,77 a 22:21:38,93, ≥ 45,16 s), T2 está `declined` e E1 tem `availableSeats 1`. T3 (0001) → 202 pending e chegou a `confirmed` em 2,02 s. |
| 9 | APROVADO | Lotação 1 → HTTP 422 com "A lotação não pode ficar menor que as vagas ocupadas (2).", e os dados continuam 2 / R$ 100,00. Preço `150,00` com lotação 3 → 303 `?msg=salvo`, e a página mostra 3 / R$ 150,00. T4 (0001) ficou `confirmed` em 2,35 s. Painel: Confirmados 3, Pendentes 0, Check-ins 0, Vagas 0, Receita R$ 350,00, Estornados 0. |
| 10 | APROVADO | `HVJ3UUBH` → "Entrada liberada"; `HVJ3UUBH` de novo → "Ingresso já utilizado"; `NHPG5K7X` (C2) → "Ingresso não confirmado"; `ZZZZZZZZ` → "Ingresso inválido para este evento". Depois disso o painel mostra Check-ins 1. URL copiada: `/organizador/eventos/evt_6ae3h1sfw77y`. |
| 11 | APROVADO | B: a lista mostra "Você ainda não criou nenhum evento." e a URL de E1 → 404 genérico, com 0 ocorrências de nome, local, códigos, valores ou `data-metric`. `POST` de B em editar, cancelar e publicar de E1 → 404. B criou e publicou E2 (`evt_3b3aj2cfcopj`, lotação 1, R$ 20,00) e o pegou na listagem da API; a compra pela API com 0001 → 202, C3 = `ERPRN8G6`. Participante da seed na URL → 403 "Acesso restrito a organizadores." (0 dados de E1). Deslogado → 303 para `/entrar?next=…` (0 dados). A: C3 no check-in de E1 → "Ingresso inválido para este evento". |
| 12 | APROVADO | E3 = `evt_8fdpvaz6dz7c` (lotação 5, R$ 50,00), publicado, com a página de gestão aberta (200). T5 (0003) = `tkt_w24tgc6yfe3s` e logo depois T6 (0001) = `tkt_uovid4os9jmp`, C6 = `3BPTJTBM`. T6 ficou `confirmed` em t = 2,67 s; o cancelamento foi feito em t = 2,68 s desde T5 (antes de 30 s), com T5 ainda `pending`. |
| 13 | APROVADO | 0,03 s depois do cancelamento: T5 `cancelled` e T6 `refunded`. A vitrine tem 0 ocorrências de E3 e a listagem da API não contém E3. A compra de E3 pela API → `{"error":"event_not_available"}` HTTP 404, e `/eventos/E3` → 404. A gestão de E3 mostra "Evento cancelado. Não pode ser editado nem republicado.", sem formulário de edição e sem botão de publicar. `POST …/editar` → 422 "Evento cancelado não pode ser editado." e `POST …/publicar` → 422. |
| 14 | APROVADO | O gateway entregou o webhook `approved` de T5 em 01:23:36,26Z, 33,49 s depois da cobrança (log do gateway). Em t = 45,92 s (no relógio do Windows, de 22:23:02,50 a 22:23:49,35, ≥ 46,8 s), T5 continua `cancelled` e T6 `refunded`. C6 no check-in de E3 → "Evento cancelado". Painel: 0 / 0 / 0 / 0 / R$ 0,00 / 1. |
| 15 | APROVADO | E4 (`evt_pqcqz4100jup`) com a rajada exata do enunciado: `5 202` e `25 409`. Painel em 4,28 s: Confirmados 5, Vagas 0. E5 (`evt_2gm3p0dxpzcs`): `5 202` e `25 409`, painel em 2,34 s: Confirmados 5, Vagas 0. |
| 16 | APROVADO | Nas 3 rotas, sem cabeçalho e com `X-Api-Key: errada` → `{"error":"unauthorized"}` HTTP 401 (6 de 6). `cardNumber "123"` → `{"error":"invalid_request"}` 422. `GET /api/partner/tickets/tkt_naoexiste000` → `{"error":"ticket_not_found"}` 404. |
| 17 | APROVADO | `./scripts/gates.sh`: exit 0, `ℹ tests 116 ℹ pass 116 ℹ fail 0`, "Gates: OK" (mais 2 execuções iguais; ver Gates). `./scripts/down.sh` → exit 0. Depois do down: `docker ps -a` não tem nenhum `catraca*`, a rede `catraca_default` foi removida, `ss -ltn` não mostra nada em :3000, curl no WSL → 000 e PowerShell no Windows → "Impossível conectar-se ao servidor remoto". O volume `catraca_db-data` fica, como o README documenta. `./scripts/up.sh` de novo → exit 0 em 15 s, seed `0 conta(s) criada(s), 3 já existia(m)`; as 3 contas logam ("Olá, Ana Organizadora", "Olá, Bruno Organizador", "Olá, Paula Participante"). `./scripts/seed.sh` 2× → exit 0, sem duplicar (3 linhas em `users`). |

## Evidências

### Passo 1

```text
$ git clone https://github.com/puerari/mba-ia-desafio-catraca /tmp/fluxo-final2 && git rev-parse HEAD
2a3dfcf88d7f6dedc8fde2af88f872d47321b6a1
$ ./scripts/up.sh
 Container catraca-db-1  Healthy
 Container catraca-gateway-1  Healthy
 Container catraca-app-1  Healthy
Catraca no ar.
  Produto ($WEB):          http://localhost:3000
exit=0  elapsed=15.08s
$ curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/
200
```

### Passos 2 a 4

```text
login A 303 -> http://localhost:3000/organizador
create E1 303 -> http://localhost:3000/organizador/eventos/evt_6ae3h1sfw77y
--- vitrine deslogado: <p class="muted">Nenhum evento à venda no momento.</p>
$ curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"
[]   (HTTP 200)
--- passo 3 (startsAt=2026-12-04T20:00)
<p class="msg msg-error" role="status">A data de início precisa estar no futuro.</p>
HTTP 422
--- passo 4
publish 303 -> …/evt_6ae3h1sfw77y?msg=publicado
vitrine: <td><a href="/eventos/evt_6ae3h1sfw77y">Fluxo E1 Jazz</a></td> … R$ 100,00
[{"id":"evt_6ae3h1sfw77y","name":"Fluxo E1 Jazz","startsAt":"2027-01-10T20:00:00-03:00","priceCents":10000,"availableSeats":2}]
```

### Passo 5

```text
cadastro 303 -> http://localhost:3000/     (header: "Olá, Novo Participante", link "Meus ingressos")
buy 303 -> http://localhost:3000/meus-ingressos?msg=compra (0.052515s)
  0.07s <td>Fluxo E1 Jazz</td> <td>10/01/2027 20:00</td> <td>pendente</td> <td><code>HVJ3UUBH</code></td>
  ...
  2.64s ... <td>pendente</td> ...
  3.16s <td>Fluxo E1 Jazz</td> <td>10/01/2027 20:00</td> <td>confirmado</td> <td><code>HVJ3UUBH</code></td>
cabeçalho da tabela: <th>Evento</th><th>Início</th><th>Status</th><th>Código</th>
```

### Passos 6 a 8 (cronometrados)

```text
WIN_T6_BEFORE 2026-12-05T22:20:53.7721404-03:00
== passo 6
{"ticketId":"tkt_h744p3c82nsx","code":"NHPG5K7X","status":"pending"} HTTP 202
listagem: [{"id":"evt_6ae3h1sfw77y",…,"priceCents":10000,"availableSeats":0}]
== passo 7 (t=.033555234s)
{"error":"sold_out"} HTTP 409
vitrine participante (pagina do evento):
41:<p class="sold-out">Ingressos esgotados</p>
tentativa de compra pela vitrine:
<p class="sold-out">Ingressos esgotados</p>  HTTP 409
== monitorando T2
t=0.08s  {"ticketId":"tkt_h744p3c82nsx",…,"status":"pending","checkedIn":false}
t=33.81s {"ticketId":"tkt_h744p3c82nsx",…,"status":"declined","checkedIn":false}
WIN_T45 2026-12-05T22:21:38.9326428-03:00
== passo 8 (t=46.127446656s)
{"ticketId":"tkt_h744p3c82nsx","code":"NHPG5K7X","eventId":"evt_6ae3h1sfw77y","status":"declined","checkedIn":false}
[{"id":"evt_6ae3h1sfw77y",…,"availableSeats":1}]
T3: {"ticketId":"tkt_lz680xax3s9e","code":"DT5VP7R5","status":"pending"} HTTP 202
T3 confirmed at t=2.02s: {…"status":"confirmed","checkedIn":false}

$ docker compose logs --timestamps gateway
01:20:53.530Z gateway: cobrança tkt_h744p3c82nsx (final 0004) → declined em 35.40 s
01:21:26.999Z gateway: webhook tkt_h744p3c82nsx entregue (declined, tentativa 1)
01:21:39.661Z gateway: cobrança tkt_lz680xax3s9e (final 0001) → approved em 3.83 s
01:21:41.551Z gateway: webhook tkt_lz680xax3s9e entregue (approved, tentativa 1)
```

### Passo 9

```text
== lotação 1, preço 100,00
<p class="msg msg-error" role="status">A lotação não pode ficar menor que as vagas ocupadas (2).</p>
HTTP 422
  <tr><th>Lotação</th><td>2</td></tr>  <tr><th>Preço</th><td>R$ 100,00</td></tr>
== lotação 3, preço 150,00
HTTP 303 redirect=…/evt_6ae3h1sfw77y?msg=salvo
  <tr><th>Lotação</th><td>3</td></tr>  <tr><th>Preço</th><td>R$ 150,00</td></tr>
T4: {"ticketId":"tkt_cyol3tn4l4yr","code":"JBE7GWV3","status":"pending"} HTTP 202
T4 confirmed after 2.349126860s
== painel E1
Confirmados 3 | Pendentes 0 | Check-ins 0 | Vagas disponíveis 0 | Receita R$ 350,00 | Estornados 0
```

### Passo 10

```text
HVJ3UUBH  -> <p … id="checkin-result">Entrada liberada</p>
HVJ3UUBH  -> <p … id="checkin-result">Ingresso já utilizado</p>
NHPG5K7X  -> <p … id="checkin-result">Ingresso não confirmado</p>
ZZZZZZZZ  -> <p … id="checkin-result">Ingresso inválido para este evento</p>
painel: Confirmados 3 | Pendentes 0 | Check-ins 1 | Vagas 0 | Receita R$ 350,00 | Estornados 0
URL gestão E1: http://localhost:3000/organizador/eventos/evt_6ae3h1sfw77y
```

### Passo 11

```text
login B 303 -> /organizador
== B lista: <p class="muted">Você ainda não criou nenhum evento.</p>   ocorrencias E1: 0
== B abre URL de E1: HTTP 404  <h1>Página não encontrada</h1>          ocorrencias de dados E1: 0
== B POST em E1: editar 404 | checkin (0 dados) | cancelar 404 | publicar 404
== B cria e publica E2: …/evt_3b3aj2cfcopj  publicar 303
listagem: …{"id":"evt_3b3aj2cfcopj","name":"Fluxo E2 B",…,"priceCents":2000,"availableSeats":1}
C3 compra: {"ticketId":"tkt_1ajjewkrz1js","code":"ERPRN8G6","status":"pending"} HTTP 202
== participante da seed: HTTP 403 <h1>Acesso negado</h1> Acesso restrito a organizadores.  ocorrencias: 0
== deslogado: HTTP 303 -> /entrar?next=%2Forganizador%2Feventos%2Fevt_6ae3h1sfw77y   ocorrencias: 0
== A: C3 no check-in de E1 -> id="checkin-result">Ingresso inválido para este evento
```

(A contagem de "ocorrências" procura por `Fluxo E1 Jazz`, `Bar do Porao`, os códigos C1, C2, T3 e T4, `R$ 350`, `R$ 150` e `data-metric`.)

### Passos 12 a 14 (cronometrados)

```text
E3=evt_8fdpvaz6dz7c  publicar 303  pagina gestao E3 aberta: HTTP 200
WIN_T5 2026-12-05T22:23:02.4955236-03:00
T5: {"ticketId":"tkt_w24tgc6yfe3s","code":"57UU4WQ3","status":"pending"}
T6: {"ticketId":"tkt_uovid4os9jmp","code":"3BPTJTBM","status":"pending"}
T6 confirmed t=2.67s
{"ticketId":"tkt_w24tgc6yfe3s",…,"status":"pending",…}
== cancelando E3 em t=2.68s desde T5
cancelar 200
== passo 13
t_cancel=0.03s T5 "status":"cancelled" T6 "status":"refunded"
vitrine contem E3? 0
API listagem: [ … sem evt_8fdpvaz6dz7c … ]
{"error":"event_not_available"} HTTP 404
pagina publica /eventos/evt_8fdpvaz6dz7c: 404
gestao E3 apos cancelamento: form-editar=0 publicar=0
<p class="msg msg-error" role="status">Evento cancelado. Não pode ser editado nem republicado.</p>
POST editar: HTTP 422  "Evento cancelado não pode ser editado."
POST publicar: HTTP 422
== passo 14
WIN_T45 2026-12-05T22:23:49.3508978-03:00
t=45.92s
{"ticketId":"tkt_w24tgc6yfe3s","code":"57UU4WQ3","eventId":"evt_8fdpvaz6dz7c","status":"cancelled","checkedIn":false}
{"ticketId":"tkt_uovid4os9jmp","code":"3BPTJTBM","eventId":"evt_8fdpvaz6dz7c","status":"refunded","checkedIn":false}
check-in C6=3BPTJTBM: <p … id="checkin-result">Evento cancelado</p>  HTTP 200
painel: Confirmados 0 | Pendentes 0 | Check-ins 0 | Vagas 0 | Receita R$ 0,00 | Estornados 1

$ docker compose logs --timestamps gateway
01:23:02.769Z gateway: cobrança tkt_w24tgc6yfe3s (final 0003) → approved em 35.48 s
01:23:02.774Z gateway: cobrança tkt_uovid4os9jmp (final 0001) → approved em 2.55 s
01:23:05.339Z gateway: webhook tkt_uovid4os9jmp entregue (approved, tentativa 1)
01:23:36.260Z gateway: webhook tkt_w24tgc6yfe3s entregue (approved, tentativa 1)   <- chegou depois do cancelamento; T5 seguiu cancelled
```

### Passo 15

```text
E4=evt_pqcqz4100jup publicar 303   listagem: …"availableSeats":5
$ seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -X POST "$API/api/partner/events/$E4/purchases" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c
      5 202
     25 409
painel E4 t=4.28s: confirmed 5 | pending 0 | available 0   (Receita R$ 50,00)
E5=evt_2gm3p0dxpzcs publicar 303   listagem: …"availableSeats":5
      5 202
     25 409
painel E5 t=2.34s: confirmed 5 | pending 0 | available 0   (Receita R$ 50,00)
```

### Passo 16

```text
== sem cabeçalho
GET events      : {"error":"unauthorized"} HTTP 401
POST purchases  : {"error":"unauthorized"} HTTP 401
GET ticket      : {"error":"unauthorized"} HTTP 401
== X-Api-Key: errada
GET events      : {"error":"unauthorized"} HTTP 401
POST purchases  : {"error":"unauthorized"} HTTP 401
GET ticket      : {"error":"unauthorized"} HTTP 401
== cardNumber 123   : {"error":"invalid_request"} HTTP 422
== ticket inexistente: {"error":"ticket_not_found"} HTTP 404
-- extras: evento inexistente + cartão 123 → 422 (ordem certa); evento inexistente → 404 event_not_available;
   e-mail inválido / corpo não-JSON / campo faltando → 422 invalid_request; rascunho pela API → 404 event_not_available
```

### Passo 17

```text
$ ./scripts/gates.sh          (execução 1: exit=0, 47 s)
> eslint .
check-docs: OK (7 features, 7 contratos)
ℹ tests 116  ℹ suites 17  ℹ pass 116  ℹ fail 0  ℹ cancelled 0  ℹ skipped 0
Gates: OK
$ ./scripts/down.sh
 Container catraca-app-1 / catraca-gateway-1 / catraca-db-1  Removed
 Network catraca_default  Removed
Catraca derrubada.   exit=0
$ docker ps -a | grep -i catraca      -> (nenhum)
$ docker network ls | grep catraca    -> (nenhuma)
$ docker volume ls | grep catraca     -> catraca_db-data  (mantido por padrão; --purge apaga)
$ ss -ltn | grep :3000                -> (nada)
$ curl -m 3 http://localhost:3000/    -> 000 (sem resposta)
PowerShell (Windows) Invoke-WebRequest http://localhost:3000/ -> "Impossível conectar-se ao servidor remoto"
$ ./scripts/up.sh   -> exit=0, 15 s
app-1 | seed concluída: 0 conta(s) criada(s), 3 já existia(m)
organizador.a: login 303 -> /organizador; Olá, Ana Organizadora
organizador.b: login 303 -> /organizador; Olá, Bruno Organizador
participante:  login 303 -> /;            Olá, Paula Participante
$ ./scripts/seed.sh ; ./scripts/seed.sh
seed concluída: 0 conta(s) criada(s), 3 já existia(m)   exit=0   (2×)
users: organizador.a (organizer), organizador.b (organizer), participante (participant) — 3 linhas
$ ./scripts/down.sh --purge && ./scripts/up.sh     (extra: banco vazio)
app-1 | seed concluída: 3 conta(s) criada(s), 0 já existia(m)
```

## Gates

| Execução | Resultado | Duração |
|---|---|---|
| 1 (a do passo 17) | exit 0: lint OK, `check-docs: OK (7 features, 7 contratos)`, 116/116, "Gates: OK" | 47 s |
| 2 (estabilidade) | exit 0, 116/116, "Gates: OK" | 47 s |
| 3 (estabilidade) | exit 0, 116/116, "Gates: OK" | 44 s |

Depois das execuções não sobrou nenhum container `catraca-gates-*`.

## Fluxo automatizado (evidência complementar)

```text
$ node scripts/evaluator-flow.mjs        (produto no ar, exit=0, 101 s)
Fluxo do avaliador contra WEB=http://localhost:3000 API=http://localhost:3000 (rodada MXB5SFEH)
PASS  [passo 1] … PASS  [passo 16] …   (54 linhas PASS)
PASS  [passo 5] ingresso confirmado em até 5 s  (3.3 s)
PASS  [passo 12] E3 cancelado antes de 30 s da compra de T5  (200, 3.8 s)
PASS  [passo 15] E4: 30 compras simultâneas → 5×202 e 25×409  ({"c202":5,"c409":25,"other":[]})
PASS  [passo 15] E5: 30 compras simultâneas → 5×202 e 25×409  ({"c202":5,"c409":25,"other":[]})
Resultado: 54/54 verificações passaram.
```

## Medição independente dos prazos do gateway (Stopwatch do Windows)

Medição feita do lado do Windows, com `[Diagnostics.Stopwatch]` (QPC do host, imune à deriva do WSL), chamando `POST /api/partner/events/{id}/purchases` e consultando `GET /api/partner/tickets/{id}` a cada ~0,2 s:

| Cartão | Resultado | Tempo até mudar de `pending` | Faixa do brief |
|---|---|---|---|
| 4000000000000001 | confirmed | 2,48 s | 2–5 s |
| 4000000000000002 | declined | 2,92 s | 2–5 s |
| 4000000000000004 | declined | 32,99 s | 30–40 s |
| 4000000000000003 | confirmed | 34,73 s | 30–40 s |

## Observações (passo 18 e outras; não alteram o veredito)

1. **Artefatos (passo 18).**
   - `docs/PRD.md` tem 7 features (F01–F07) com provê/consome, grafo de 14 arestas (E01–E14) e waves W1–W5, das quais W2 (F02, F03) e W4 (F05, F06) são paralelas.
   - Também traz critérios por feature, um ou mais critérios cross-feature por aresta (CX-01 a CX-15), rastreio de R01 a R13, a cobertura dos CX nos contratos e uma seção de fora de escopo.
   - Cada pasta `docs/features/F0X-*` tem `spec.md`, `plan.md`, `contract.md` e `reports/`.
   - `AGENTS.md` traz os comandos, as regras e o mapa, e `CLAUDE.md` aponta para ele.
   - O README tem todas as seções do Entregável: Como rodar, Endereços, Credenciais, Mapa dos artefatos com os links dos PRs, Decisões (stack, R07, gateway assíncrono, isolamento da avaliação) e Regras de entrega.
2. **Estado.**
   - `project-state.json` lista as 7 features como `done`, e todos os `latestReport` existem e são o relatório mais recente da pasta.
   - Os 7 relatórios mais recentes têm "Veredito geral APROVADO", sem nenhum item REPROVADO.
   - Os 10 relatórios do repositório aparecem, cada um, em um único commit (`git log --format="%h %ad" --date=iso -- <relatório>`).
   - O relatório REPROVADO da F02 (2016) foi seguido de um APROVADO (2027).
3. **Paralelismo** (`gh pr view <n> --json commits`):
   - W2: o 1º commit do #1 é de 23:06:59Z e o último do #2 é de 23:29:41Z; o 1º do #2 é de 23:06:58Z e o último do #1 é de 23:25:58Z.
   - W4: o 1º commit do #4 é de 23:57:57Z e o último do #5 é de 00:13:07Z; o 1º do #5 é de 23:57:56Z e o último do #4 é de 00:11:28Z.
   - Os quatro PRs estão MERGED e listados no README, e o critério é satisfeito nas duas waves.
   - Detalhe sem efeito no critério: o último commit do #2 (23:29:41Z) tem data posterior ao `mergedAt` do PR (23:29:07Z), provavelmente por causa da deriva do relógio local de quem commitou.
4. **Contrato da F03 alterado depois da avaliação mais recente.**
   - O relatório `2026-12-05-2216` avaliou o commit `c9d704a`. Depois dele, o commit `bf8cdb6` mudou só o texto esperado de C-F03-08 no `contract.md`, para incluir `PARTNER_API_KEY`, conforme o próprio relatório sugeria, e apontou o `project-state.json`.
   - O código não mudou entre `c9d704a` e a `main`.
5. **Relatório anterior do fluxo.** `docs/reports/2026-12-05-2200-fluxo-avaliador.md` (commit `cd111ca`) reprovou o passo 17 porque a 1ª execução dos gates falhou num teste intermitente. Na `main` atual (`2a3dfcf`, que inclui o PR #8 "teste sem relógio de parede"), as 3 execuções dos gates passaram.
6. **Prazos.**
   - Pelo relógio de parede do WSL, a confirmação de T3 (0001) apareceu em 2,02 s, e o log do gateway marcou 1,89 s entre a cobrança e a entrega do webhook. Isso fica abaixo de 2 s, mas é efeito da deriva do relógio de parede do host.
   - A medição com o Stopwatch do Windows deu 2,48 s e 2,92 s para os cartões rápidos, dentro de 2–5 s.
   - Os critérios do fluxo ("em até 5 s", "antes de 30 s", "após 45 s") foram cumpridos com folga em todas as medições.
7. **Derrubar.** `down.sh` mantém o volume `catraca_db-data` por padrão (documentado; `--purge` apaga). Nenhum container ou porta continua ativo, e é isso que o critério pede.
8. **Pequenos desvios de forma**, sem impacto nos critérios:
   - `POST /organizador/eventos/:id/cancelar` responde 200 (renderiza a página), em vez de redirecionar.
   - A página de gestão de E1 mostra o aviso "O cancelamento é irreversível…" com a classe `msg-error`.
