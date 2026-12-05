# Processo de avaliação independente

Cada feature é aprovada por um avaliador que **não** foi quem a implementou. O motivo é o viés de autoavaliação: na primeira tentativa da Catraca, cada agente jurava que a sua parte estava pronta.

## Como o isolamento é garantido

- O avaliador é um agente com **contexto vazio**: um subagente novo do Claude Code (ferramenta `Agent`, tipo `general-purpose`, sem herdar a conversa do implementador) ou outra sessão. O implementador também é um subagente separado (ou a sessão principal, no caso da F01); os dois nunca compartilham contexto.
- O avaliador recebe só: o caminho do repositório, a feature, o commit a avaliar e este processo. Tudo o mais ele lê do repositório (AGENTS.md, PRD, contrato, código).
- O avaliador trabalha num **clone limpo** do commit avaliado (não na worktree do implementador), sobe o ambiente com `./scripts/up.sh` e derruba ao final.
- O avaliador não corrige código. Se algo reprova, o relatório diz o quê e com qual evidência, e o item volta ao implementador.

## Passo a passo do avaliador

1. Clone o repositório numa pasta temporária e faça checkout do commit indicado: `git clone <repo> /tmp/aval-F0X && cd /tmp/aval-F0X && git checkout <commit>`.
2. Leia `AGENTS.md`, a seção da feature no `docs/PRD.md` e `docs/features/F0X-*/contract.md`.
3. Se for avaliar ao mesmo tempo que outro avaliador, use `COMPOSE_PROJECT_NAME` e `CATRACA_PORT` próprios.
4. Para **cada item** do contrato, execute a verificação descrita e guarde a evidência (saída de comando, resposta HTTP com status e corpo, trecho de HTML). Não pule itens; não aceite a palavra de ninguém, só a evidência.
5. Rode `./scripts/gates.sh` e registre o resumo (`# pass`, `# fail`).
6. Escreva o relatório **novo** em `docs/features/F0X-*/reports/AAAA-MM-DD-HHMM-avaliacao.md` seguindo [o modelo](../templates/evaluation-report.md), com veredito por item e veredito geral.
7. Commite **só o relatório**, num commit próprio, na branch da feature (no repositório principal, não no clone temporário): `git add <relatorio> && git commit -m "eval(F0X): relatorio de avaliacao <data>"`. Depois disso o arquivo nunca mais é editado; uma reavaliação gera outro arquivo.
8. Derrube o ambiente (`./scripts/down.sh --purge` no clone) e apague o clone.

## Ciclo implementar → avaliar → corrigir

- Relatório com algum `REPROVADO`: o estado da feature vira `needs_fix`; o implementador corrige em novos commits; um **novo** avaliador (contexto vazio de novo) avalia o novo commit e grava um **novo** relatório.
- A feature só fica `done` no `project-state.json` quando o relatório mais recente aprova todos os itens e o PR está na `main`.
- Regressões entre features (uma feature posterior muda o comportamento de outra) são pegas pelo Fluxo do avaliador rodado na `main` ao final (`node scripts/evaluator-flow.mjs` e relatório em `docs/reports/`).
