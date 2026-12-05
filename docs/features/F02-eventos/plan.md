# Plano F02 — Eventos e vitrine

Branch: `feat/F02-eventos` (worktree própria, em paralelo com a F03).

1. Migração `F02-001-eventos.sql`.
2. `src/app/features/events/service.js`: `toEvent`, `validate`, `create`, `update` (com trava e contador de ocupação), `publish`, consultas, `lockForUpdate`, `setOccupancyCounter`, `STATUS_LABELS`.
3. `src/app/features/events/views.js`: formulário de evento, página de gestão, lista do organizador, lista da vitrine, página pública.
4. `src/app/features/events/index.js`: publica `ctx.events` (com `requireOwnedEvent`, `renderManagementPage`, `renderPublicEventPage`), registra as rotas e as seções dos slots `organizerHome` e `storefront`; entra em `src/app/features/index.js` logo depois das features da F01.
5. `test/events.test.js` com os cenários da spec.
6. `./scripts/gates.sh` verde; teste manual rápido com `./scripts/up.sh` (criar, publicar, ver na vitrine).
7. Atualizar `project-state.json` (F02 `in_evaluation`), abrir o PR.
