# Plano F04 — Compra e ingressos

Branch: `feat/F04-compra` (wave W3, sequencial; começa depois de F02 e F03 na `main`).

1. Migração `F04-001-ingressos.sql`.
2. `src/app/features/tickets/service.js`: `purchase` (validação → trava → contagem → inserção → cobrança pós-commit), `applyGatewayResult`, `availability`, `countOccupied`, `countsByStatus`, consultas, `STATUS_LABELS`.
3. `src/app/features/tickets/index.js`: publica `ctx.tickets`, registra o contador de ocupação na F02 e o handler no gateway da F03, a seção `purchase` do slot `publicEvent`, `POST /eventos/:id/comprar` e `GET /meus-ingressos`; entra em `src/app/features/index.js` depois de `events` e `gateway`.
4. Testes funcionais (`test/tickets.test.js`) com o gateway de teste da F03.
5. Testes de concorrência (`test/purchase-concurrency.test.js`): serviço e HTTP, várias rodadas.
6. `./scripts/gates.sh` verde; verificação manual com `./scripts/up.sh` (compra 0001 confirma em ≤ 5 s; 0002 recusa).
7. Atualizar `project-state.json` (F04 `in_evaluation`), abrir o PR.
