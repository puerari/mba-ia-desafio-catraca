# AGENTS.md — porta de entrada dos agentes

Este arquivo é o ponto de partida de qualquer agente (implementador ou avaliador) neste repositório. Leia-o inteiro antes de mexer em qualquer coisa. `CLAUDE.md` só aponta para cá.

## Comandos

| Para | Comando | Observações |
|---|---|---|
| Subir tudo | `./scripts/up.sh` (ou `npm run up`) | Docker Compose: banco, app e (a partir da F03) gateway simulado. Espera os healthchecks; sai com a seed carregada. Produto em `http://localhost:3000`. |
| Derrubar tudo | `./scripts/down.sh` (ou `npm run down`) | Para e remove containers e rede. Mantém o volume do banco; `./scripts/down.sh --purge` apaga também. |
| Gates | `./scripts/gates.sh` (ou `npm run gates`) | Lint (ESLint) + `scripts/check-docs.mjs` + testes (`node --test`) num Postgres efêmero. Precisa terminar com código 0 antes de abrir PR. |
| Rodar a seed de novo | `./scripts/seed.sh` | Idempotente. |
| Logs | `docker compose logs -f app gateway` | |
| Conferir o gateway simulado | `docker compose exec -T app node src/gateway/probe.js 4000000000000001 4000000000000002` | Com o produto no ar. Uma linha JSON por cartão (resultado, segundos até o webhook, assinatura). O gateway não publica porta no host. |
| Fluxo do avaliador automatizado | `node scripts/evaluator-flow.mjs` | Com o produto no ar (passos 2 a 16 do Fluxo do avaliador, ~3 min). Variáveis opcionais: `WEB`, `API`, `KEY`. |

Para rodar duas cópias ao mesmo tempo (ex.: em worktrees diferentes): `COMPOSE_PROJECT_NAME=catraca-f02 CATRACA_PORT=3102 ./scripts/up.sh` e o mesmo prefixo no `down.sh`. Os gates já usam um nome de projeto único por execução e não publicam portas.

Só Docker, Git, bash e Node.js LTS são necessários no host. No Windows, trabalhe dentro do WSL.

## Endereços e credenciais (seed)

- Produto (`$WEB`) e API de parceiros (`$API`): `http://localhost:3000`.
- Organizador A: `organizador.a@catraca.dev` / `catraca123`
- Organizador B: `organizador.b@catraca.dev` / `catraca123`
- Participante: `participante@catraca.dev` / `catraca123`
- Chave de parceiro (`X-Api-Key`): `catraca-parceiro-2026` (padrão de `PARTNER_API_KEY`; também no README, seção Credenciais).

## Mapa dos artefatos

| Artefato | Onde |
|---|---|
| PRD (features, provê/consome, grafo, waves, critérios, fora de escopo) | [docs/PRD.md](docs/PRD.md) |
| Spec, plano, contrato e relatórios de cada feature | `docs/features/F0X-<nome>/` (`spec.md`, `plan.md`, `contract.md`, `reports/`) |
| Arquivo de estado do projeto | [project-state.json](project-state.json) |
| Processo de avaliação independente e modelo de relatório | [docs/process/evaluation.md](docs/process/evaluation.md), [docs/templates/evaluation-report.md](docs/templates/evaluation-report.md) |
| Relatórios do Fluxo do avaliador na `main` | `docs/reports/` |
| Código da aplicação | `src/app/` (features em `src/app/features/<nome>/`, migrações em `src/app/migrations/`) |
| Gateway simulado | `src/gateway/` |
| Testes | `test/` (helpers em `test/helpers/`) |

## Regras do projeto

### Regras de negócio

As regras do brief são **R01 a R13** e estão resumidas no PRD (seção 1). Todo comportamento novo precisa rastrear a uma regra e a um critério do PRD. Os textos que o avaliador confere são exatos: `Ingressos esgotados`, `Ingresso inválido para este evento`, `Evento cancelado`, `Ingresso não confirmado`, `Ingresso já utilizado`, `Entrada liberada`, e os códigos de erro da API (`unauthorized`, `invalid_request`, `event_not_available`, `sold_out`, `ticket_not_found`).

### Regras de engenharia

1. **Feature = módulo registrado.** Cada feature vive em `src/app/features/<nome>/index.js`, exporta `{ id, name, register({ app, ctx }), start? }` e entra em `src/app/features/index.js` na ordem das waves. Serviços que outras features consomem são publicados em `ctx` (ex.: `ctx.events`, `ctx.gateway`, `ctx.tickets`) com a interface descrita no PRD (seção 2) e na spec.
2. **Páginas de outra feature se estendem por slot**, nunca editando o código da dona: `ctx.ui.add('<slot>', { id, order, render })`. Slots: `storefront` e `organizerHome` (F01), `management` e `publicEvent` (F02).
3. **Migrações** são arquivos novos `src/app/migrations/F0X-NNN-descricao.sql`. Nunca edite uma migração já mergeada na `main`.
4. **Dinheiro em centavos** (inteiro); exibição com `formatBRL` (`R$ 350,00`). **Datas** com `src/app/lib/dates.js` (fuso fixo −03:00).
5. **Concorrência**: qualquer operação que dependa da lotação de um evento roda em `ctx.db.tx` e trava a linha do evento com `ctx.events.lockForUpdate(client, eventId)` antes de contar. Toda mudança de status de ingresso é um `UPDATE … WHERE status = '<status esperado>'` (nunca sobrescreve um status que mudou no meio do caminho).
6. **Corpo JSON** não é lido globalmente: rotas JSON chamam `express.json()` na própria rota, depois da autenticação.
7. **HTML** só com `html```/`sendPage` (escape automático). Recurso de outro organizador responde 404 genérico, sem nenhum dado (R13).
8. **Testes**: toda feature entrega testes em `test/` que exercitam HTTP de verdade (`startTestApp` + `createBrowser`) e passam nos gates. Atrasos do gateway nos testes usam `GATEWAY_DELAY_SCALE` (o padrão, `1`, é o modo do avaliador e não muda).
9. **Commits** pequenos, em português, no formato `tipo(F0X): descrição`, sem linhas de coautoria. Nada de segredo real no repositório; o modo padrão não usa nenhuma chave de pagamento.

## Fluxo de trabalho por feature

1. **Pré-condição** (regra de ouro do handoff): tudo o que a feature consome está na `main` com relatório aprovado. Confira o `project-state.json`.
2. **Branch** `feat/F0X-<nome>` a partir da `main`. Em wave paralela, cada feature numa worktree própria (`git worktree add ../catraca-F0X feat/F0X-<nome>`), ao mesmo tempo.
3. **Primeiro commit**: spec, plano e contrato da feature (`docs/features/F0X-<nome>/`).
4. **Implementação** seguindo o plano, commits pequenos; `./scripts/gates.sh` verde.
5. **Avaliação independente**: um agente com contexto separado (outra sessão ou subagente novo, de contexto vazio) segue [docs/process/evaluation.md](docs/process/evaluation.md), exercita o contrato no commit avaliado e grava um relatório **novo** em `docs/features/F0X-<nome>/reports/`, num commit só dele. Relatório commitado nunca é editado.
6. **Correção**: item reprovado volta ao implementador; depois, nova avaliação e novo relatório, até o mais recente aprovar tudo.
7. **Estado**: atualize `project-state.json` (status e `latestReport`) e abra/mergeie o PR na `main` (merge commit, sem squash). Em wave paralela, conflito de merge é resolvido no PR.

## Papel do avaliador (resumo)

Quem implementou não avalia. O avaliador não lê a conversa do implementador, só o repositório: AGENTS.md, PRD, contrato e o código no commit avaliado. Ele roda os comandos do contrato, registra a saída como evidência e dá veredito por item (`APROVADO`/`REPROVADO`). Detalhes em [docs/process/evaluation.md](docs/process/evaluation.md).
