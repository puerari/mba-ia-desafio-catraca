# Plano F07 — Cancelamento

Branch: `feat/F07-cancelamento` (wave W5, sequencial; começa com F01 a F06 na `main`).

1. `src/app/features/cancellation/index.js`: `ctx.cancellation.cancel` (trava, validação de estado, transições na mesma transação), seção `cancel` no slot `management`, rota `POST /organizador/eventos/:id/cancelar`; registro em `src/app/features/index.js`.
2. `test/cancellation.test.js` com os cenários da spec, incluindo a resposta tardia do gateway e a corrida com compras.
3. `test/integration.test.js` (CI-01).
4. `./scripts/gates.sh` verde; verificação manual dos passos 12–14 do Fluxo do avaliador (cartões 0003 e 0001, cancelamento antes de 30 s, conferência aos 45 s).
5. Atualizar `project-state.json` (F07 `in_evaluation`), abrir o PR.
