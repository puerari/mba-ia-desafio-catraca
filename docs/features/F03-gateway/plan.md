# Plano F03 — Gateway simulado

Branch: `feat/F03-gateway` (worktree própria, em paralelo com a F02).

1. `src/gateway/rules.js` e `test/gateway-rules.test.js`.
2. `src/gateway/server.js` (cobrança idempotente, agendamento, webhook assinado com novas tentativas), `src/gateway/main.js`, `test/gateway-service.test.js`.
3. Configuração em `src/config.js`; feature `src/app/features/gateway/` (`card.js`, `client.js`, `index.js` com a rota de webhook) registrada em `src/app/features/index.js`.
4. `test/helpers/gateway.js` e `test/gateway-app.test.js`.
5. `docker-compose.yml`: serviço `gateway` e variáveis do `app`; `src/gateway/probe.js`.
6. `./scripts/gates.sh` verde; `./scripts/up.sh` com o gateway saudável; probe com os cinco finais de cartão.
7. Atualizar `project-state.json` (F03 `in_evaluation`), abrir o PR.
