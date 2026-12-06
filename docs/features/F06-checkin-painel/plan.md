# Plano F06 — Check-in e painel

Branch: `feat/F06-checkin-painel` (wave W4, worktree própria, em paralelo com a F05).

1. `src/app/features/checkin-dashboard/index.js`: `ctx.checkin.check` (ordem de R10, trava do evento, `UPDATE` condicional), `ctx.dashboard.forEvent` (uma consulta agregada + `availability`).
2. Seções `dashboard` (ordem 10) e `checkin` (ordem 20) no slot `management`; rota `POST /organizador/eventos/:id/checkin` com `requireOwnedEvent`; registro em `src/app/features/index.js`.
3. `test/checkin-dashboard.test.js` com os cenários da spec.
4. `./scripts/gates.sh` verde; verificação manual na página de gestão.
5. Atualizar `project-state.json` (F06 `in_evaluation`), abrir o PR.
