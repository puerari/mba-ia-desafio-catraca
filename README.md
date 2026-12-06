# Catraca — do brief ao produto em modo agente

MVP de venda de ingressos para eventos pequenos (shows em bar, workshops, meetups). Foi construído **por agentes**, a partir do brief da fundadora. As specs se conectam por um PRD com grafo de dependências e cada feature foi aprovada por um avaliador que não a implementou.

- Visitante vê a vitrine; participante cria conta, compra e vê "Meus ingressos"; organizador (vindo da seed) cria, publica, edita e cancela eventos, faz check-in e vê o painel; parceiro vende pela API com `X-Api-Key`.
- Gateway de pagamento **simulado**, num serviço separado que responde por webhook conforme o final do cartão. Nenhuma chave real.
- Regras R01 a R13 do brief, rastreadas no [PRD](docs/PRD.md#8-rastreio-regra--critérios).

## Como rodar

**Pré-requisitos:** Linux ou macOS (no Windows, WSL) com Docker (Compose v2), Git, bash e Node.js LTS. Nada mais: o banco, a aplicação e o gateway rodam em containers.

| Ação | Comando |
|---|---|
| Subir tudo (a partir de um clone limpo, com a seed carregada) | `./scripts/up.sh` |
| Derrubar tudo o que a subida iniciou | `./scripts/down.sh` (mantém o volume do banco; `--purge` apaga) |
| Rodar os gates (lint + verificação dos artefatos + testes automatizados) | `./scripts/gates.sh` |
| Rodar a seed de novo (idempotente) | `./scripts/seed.sh` |
| Fluxo do avaliador automatizado (passos 2 a 16, com o produto no ar, ~3 min) | `node scripts/evaluator-flow.mjs` |

Os mesmos comandos existem como `npm run up | down | gates | seed`, e nenhum deles precisa de `npm install` no host. O `up.sh` só termina quando os healthchecks passam, e a aplicação só fica saudável depois de migrar e rodar a seed. Os gates sobem um Postgres efêmero próprio, sem publicar portas, e se derrubam no fim.

## Endereços

| | Endereço |
|---|---|
| Produto (`$WEB`) | http://localhost:3000 |
| API de parceiros (`$API`) | http://localhost:3000 (rotas em `/api/partner/...`) |

A porta pode ser trocada com `CATRACA_PORT=3100 ./scripts/up.sh`. O gateway simulado não publica porta no host: só a aplicação fala com ele, pela rede interna do Compose.

## Credenciais

| Conta | E-mail | Senha |
|---|---|---|
| Organizador A | `organizador.a@catraca.dev` | `catraca123` |
| Organizador B | `organizador.b@catraca.dev` | `catraca123` |
| Participante | `participante@catraca.dev` | `catraca123` |
| **Chave de parceiro** (`X-Api-Key`) | `catraca-parceiro-2026` | |

Exemplo: `curl -s -H "X-Api-Key: catraca-parceiro-2026" http://localhost:3000/api/partner/events`.

Cartões do gateway simulado: final `0001` aprova em 2–5 s; `0002` recusa em 2–5 s; `0003` aprova em 30–40 s; `0004` recusa em 30–40 s; qualquer outro final recusa em 2–5 s. O número precisa ter 16 dígitos, como `4000000000000001`.

## Mapa dos artefatos

| Artefato | Onde |
|---|---|
| PRD: features com ID, provê/consome, grafo, waves, critérios por feature e cross-feature, rastreio R01–R13, fora de escopo | [docs/PRD.md](docs/PRD.md) |
| Porta de entrada dos agentes: comandos, regras, mapa e fluxo de trabalho | [AGENTS.md](AGENTS.md) ([CLAUDE.md](CLAUDE.md) aponta para ele) |
| Arquivo de estado do projeto: status e relatório mais recente de cada feature | [project-state.json](project-state.json) |
| Processo de avaliação independente e modelo de relatório | [docs/process/evaluation.md](docs/process/evaluation.md), [docs/templates/evaluation-report.md](docs/templates/evaluation-report.md) |
| Relatório do Fluxo do avaliador rodado na `main` | [docs/reports/](docs/reports/) |

Cada feature tem pasta própria com spec, plano, contrato e relatórios de avaliação:

| Feature | Wave | Pasta (spec, plano, contrato) | Relatórios | PR |
|---|---|---|---|---|
| F01 Fundação: harness, contas e sessões | W1 | [docs/features/F01-fundacao](docs/features/F01-fundacao) | [reports/](docs/features/F01-fundacao/reports) | merge local antes da criação do repositório remoto ([commit](https://github.com/puerari/mba-ia-desafio-catraca/commit/f91f584)) |
| F02 Eventos do organizador e vitrine | **W2 (paralela)** | [docs/features/F02-eventos](docs/features/F02-eventos) | [reports/](docs/features/F02-eventos/reports) (1 reprovado + 1 aprovado) | [#2](https://github.com/puerari/mba-ia-desafio-catraca/pull/2) |
| F03 Gateway de pagamento simulado | **W2 (paralela)** | [docs/features/F03-gateway](docs/features/F03-gateway) | [reports/](docs/features/F03-gateway/reports) | [#1](https://github.com/puerari/mba-ia-desafio-catraca/pull/1) |
| F04 Compra e ingressos | W3 | [docs/features/F04-compra](docs/features/F04-compra) | [reports/](docs/features/F04-compra/reports) | [#3](https://github.com/puerari/mba-ia-desafio-catraca/pull/3) |
| F05 API de parceiros | **W4 (paralela)** | [docs/features/F05-api-parceiros](docs/features/F05-api-parceiros) | [reports/](docs/features/F05-api-parceiros/reports) | [#5](https://github.com/puerari/mba-ia-desafio-catraca/pull/5) |
| F06 Check-in e painel | **W4 (paralela)** | [docs/features/F06-checkin-painel](docs/features/F06-checkin-painel) | [reports/](docs/features/F06-checkin-painel/reports) | [#4](https://github.com/puerari/mba-ia-desafio-catraca/pull/4) |
| F07 Cancelamento de evento | W5 | [docs/features/F07-cancelamento](docs/features/F07-cancelamento) | [reports/](docs/features/F07-cancelamento/reports) | [#6](https://github.com/puerari/mba-ia-desafio-catraca/pull/6) |

### PRs das waves paralelas

Duas waves foram implementadas em paralelo, cada feature na sua branch e worktree, ao mesmo tempo, e integradas à `main` por PR (merge commit, sem squash):

- **W2:** [#1 F03](https://github.com/puerari/mba-ia-desafio-catraca/pull/1) e [#2 F02](https://github.com/puerari/mba-ia-desafio-catraca/pull/2). O primeiro commit do #1 (23:06:59Z) é anterior ao último do #2 (23:29:41Z), e o primeiro do #2 (23:06:58Z) é anterior ao último do #1 (23:25:58Z). O conflito em `src/app/features/index.js` foi resolvido no #2.
- **W4:** [#4 F06](https://github.com/puerari/mba-ia-desafio-catraca/pull/4) e [#5 F05](https://github.com/puerari/mba-ia-desafio-catraca/pull/5). O #4 começou às 23:57:57Z e terminou às 00:11:28Z; o #5 começou às 23:57:56Z e terminou às 00:13:07Z. O conflito foi resolvido no #5.

Conferência: `gh pr view <n> --json commits --jq '.commits[] | .authoredDate + " " + .messageHeadline'`.

## Decisões

### Stack e por quê

- **Node.js 24 + Express 5, JavaScript ESM sem build.** A máquina do avaliador tem Node LTS, e sem etapa de compilação os agentes editam e rodam direto. O Express 5 encaminha erros de handlers `async` ao middleware de erro.
- **PostgreSQL 17.** Transações e trava de linha (`SELECT … FOR UPDATE`) resolvem a lotação sob concorrência sem servidor extra, e `UPDATE … WHERE status = …` torna cada transição de status atômica.
- **HTML renderizado no servidor**, com escape automático (`html```). O brief não avalia design; formulários e recarregar a página bastam.
- **Docker Compose** para tudo (banco, app, gateway, gates). Um comando sobe, um derruba, e os gates rodam isolados (nome de projeto único, sem portas), o que permitiu agentes em worktrees paralelas rodando ao mesmo tempo.
- **`node:test` + `fetch`.** Os testes sobem a aplicação real numa porta efêmera, com Postgres real, e exercitam HTTP de verdade, sem dependências de teste extras.
- **Arquitetura por features registradas.** Cada feature é um módulo com `register({ app, ctx })`. As interfaces entre elas (o "provê/consome" do PRD) são serviços publicados em `ctx` (`ctx.events`, `ctx.gateway`, `ctx.tickets`, …), e as páginas são estendidas por *slots* (`ctx.ui.add('management', …)`). Assim, features paralelas raramente tocam o mesmo arquivo: os únicos conflitos de merge foram na lista de features.

### Como R07 foi garantida sob concorrência

A compra (vitrine ou API) roda numa única transação que **trava a linha do evento** (`SELECT … FROM events WHERE id = $1 FOR UPDATE`) antes de contar as vagas ocupadas (pendentes + confirmados). Contagem e inserção do ingresso ficam na mesma transação. Duas compras do mesmo evento, portanto, nunca contam ao mesmo tempo: a segunda espera o `COMMIT` da primeira e já enxerga o ingresso dela. A mesma trava serializa a edição de lotação (R03), o check-in e o cancelamento, e compras de eventos diferentes não se bloqueiam. Alternativas descartadas: contador em memória (quebra com mais de um processo), `SERIALIZABLE` com retry (exige repetir a transação) e coluna contadora (duplica o estado).

**Como provamos:**
- testes automatizados com 10 rodadas de 30 compras simultâneas pelo serviço, 3 pela vitrine e 5 pela API, cada uma num evento novo de lotação 5, sempre com exatamente 5 sucessos e 25 `sold_out`;
- os mesmos testes **falham** se a trava for removida: o implementador da F04 retirou o `FOR UPDATE` de propósito e eles acusaram 6 e 9 vendas numa lotação de 5;
- os avaliadores rodaram a rajada `seq 30 | xargs -P 30 curl …` do enunciado em vários eventos novos, além do passo 15 do fluxo automatizado.

### Como a resposta assíncrona do gateway foi implementada

O gateway simulado é um **serviço separado** (container `gateway`, mesma imagem). A aplicação pede a cobrança depois do `COMMIT` da compra, sem esperar (`POST /charges` responde 202 na hora), e responde 202/303 ao comprador com o ingresso `pending` (R06). Depois do prazo sorteado conforme o final do cartão, o gateway chama o webhook da aplicação (`POST /internal/gateway/webhook`), assinado com HMAC-SHA256. A aplicação valida a assinatura e aplica o resultado com `UPDATE tickets SET status = … WHERE id = $1 AND status = 'pending'`. Por isso uma resposta que chega depois do cancelamento não muda nada (R11). O gateway é idempotente por `chargeId` e reenvia o webhook se a entrega falha. As janelas sorteadas ficam dentro das faixas do brief com folga para latência e para a deriva do relógio do host (2,2–4,4 s e 33–37 s). `GATEWAY_DELAY_SCALE` acelera só os testes; o padrão `1` é o modo do avaliador.

O cancelamento troca os status na própria transação (confirmado → estornado, pendente → cancelado), bem dentro dos 10 s. Ele também trava as linhas dos ingressos antes das trocas, para que um webhook concorrente não confirme um ingresso entre uma troca e outra. Essa corrida foi encontrada pelo implementador da F07 e coberta por teste.

### Como a avaliação foi isolada do implementador

- Implementadores e avaliadores foram **subagentes diferentes do Claude Code** (ferramenta `Agent`, `general-purpose`), cada um com **contexto vazio**. O avaliador recebia só o caminho do repositório, a feature, o commit e o [processo](docs/process/evaluation.md), e lia todo o resto do repositório. A sessão principal só orquestrou (escreveu PRD e specs, criou worktrees, abriu e mergeou PRs) e implementou a F01.
- O avaliador trabalhava num **clone limpo do commit avaliado**, com projeto Compose e porta próprios, exercitava cada item do contrato e registrava a evidência (saída de comando, resposta HTTP, trecho de HTML).
- Cada avaliação gerou **um relatório novo**, commitado sozinho e nunca editado depois (`git log --format="%h %ad" --date=iso -- <relatório>` mostra um único commit). Item reprovado voltou ao implementador, e um **novo** avaliador, também de contexto vazio, gerou outro relatório. Isso aconteceu na F02: o primeiro relatório reprovou por um teste intermitente, que um segundo aprovou após a correção.
- Ao final, o Fluxo do avaliador completo rodou na `main`, a partir de um clone limpo do GitHub, com um avaliador novo a cada rodada, para pegar regressões entre features ([docs/reports/](docs/reports/)):
  - a [primeira rodada](docs/reports/2026-12-05-2200-fluxo-avaliador.md) aprovou os passos 1 a 16 e reprovou o 17, porque um teste falhou numa das execuções dos gates. O teste comparava horários pelo relógio de parede, que recua no WSL2. A mesma rodada mostrou que o temporizador do host anda ~6,5% adiantado, o que levava a recusa lenta para perto dos 30 s;
  - a sessão principal corrigiu as duas coisas no [PR #8](https://github.com/puerari/mba-ia-desafio-catraca/pull/8): o teste passou a usar o estado da cobrança, e as janelas do gateway ganharam margem para deriva do relógio. Um avaliador novo reavaliou a F03 e a aprovou;
  - a [segunda rodada](docs/reports/2026-12-05-2233-fluxo-avaliador.md) aprovou os 17 passos, com os gates aprovados em 3 execuções seguidas.

## Regras de entrega

- Um projeto por repositório: este repositório contém só a Catraca.
- Os PRs das waves paralelas (#1, #2, #4, #5) e as branches das features continuam no GitHub, para conferência dos horários dos commits.
- Fora de escopo e limitações conhecidas: [PRD, seção 7](docs/PRD.md#7-fora-de-escopo).
