# Plano F05 — API de parceiros

Branch: `feat/F05-api-parceiros` (wave W4, worktree própria, em paralelo com a F06).

1. `partnerApiKey` em `src/config.js`; variável `PARTNER_API_KEY` no `docker-compose.yml` (com o padrão documentado).
2. `src/app/features/partner-api/index.js`: auth por chave, as três rotas, JSON lido depois da chave, mapeamento de erros; registro em `src/app/features/index.js`.
3. `test/partner-api.test.js` (contrato, ordem dos erros, cross-feature, concorrência em várias rodadas).
4. `./scripts/gates.sh` verde; verificação manual com os `curl` do contrato (inclusive a rajada de 30 com `xargs -P 30`).
5. README/AGENTS: chave de parceiro na seção de credenciais.
6. Atualizar `project-state.json` (F05 `in_evaluation`), abrir o PR.
