# Plano F01 — Fundação

Branch: `feat/F01-fundacao`. Cada etapa termina com o que roda verde.

1. **Projeto Node**: `package.json` (ESM, scripts), dependências fixadas (`express`, `pg`; dev: `eslint`, `@eslint/js`, `globals`), `eslint.config.js`, `.gitignore`, `.dockerignore`, `.gitattributes`.
2. **Infra de execução**: `Dockerfile` (estágios `dev` e `prod`), `docker-compose.yml` (db + app com healthchecks), `docker-compose.gates.yml`.
3. **Base da aplicação**: `src/config.js`, `src/app/db.js`, `src/app/migrate.js`, `src/app/context.js`, `src/app/app.js`, `src/app/server.js`, `/health`, `http/html.js`, `http/errors.js`, `lib/*`.
4. **Contas**: migração `F01-001-contas.sql` (users, sessions), `lib/password.js`, `http/auth.js`, feature `accounts` (cadastro, entrar, sair, `/organizador` base), feature `storefront-base` (vitrine vazia).
5. **Seed** idempotente e `scripts/seed.sh`.
6. **Harness**: `scripts/up.sh`, `down.sh`, `gates.sh`, `check-docs.mjs`, `project-state.json`.
7. **Testes**: helpers (`env.js`, `browser.js`) e testes de contas, acesso, seed e utilitários.
8. **Agentes**: `AGENTS.md` (comandos, regras, mapa de artefatos, fluxo de trabalho por feature) e `CLAUDE.md` apontando para ele.
9. **Verificação**: `./scripts/gates.sh` verde; `up` → `down` → `up` com a seed; PR para a `main`; avaliação independente.
