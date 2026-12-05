# Spec F01 — Fundação: harness, contas e sessões

Critérios do PRD: CA-F01-01 a CA-F01-07. Regras: R13 (parte de acesso à área de organizador).

## Decisões técnicas

### Stack

| Peça | Escolha | Por quê |
|---|---|---|
| Runtime | Node.js 24 (imagem `node:24-alpine`), ESM puro em JavaScript | A máquina do avaliador tem Node LTS; sem etapa de build, os agentes editam e rodam direto. |
| HTTP | Express 5 | Rotas `async` encaminham erro rejeitado ao middleware de erro sem `try/catch`. |
| Banco | PostgreSQL 17 (`postgres:17-alpine`) | Transação e trava de linha (`SELECT … FOR UPDATE`) resolvem a lotação sob concorrência (R07) sem servidor extra. |
| Driver | `pg` 8 (Pool) | Transação manual com o mesmo client (`BEGIN/COMMIT/ROLLBACK`). |
| Interface | HTML renderizado no servidor, sem framework de front | O brief não avalia design; formulários e recarregar a página bastam. |
| Testes | `node:test` + `fetch` contra a aplicação numa porta efêmera e um Postgres de teste | Nenhuma dependência de teste extra; os testes exercitam HTTP de verdade. |
| Lint | ESLint 9 (`@eslint/js` recomendado + `globals.node`) | Gate barato que pega variável não usada e erro de digitação. |

### Layout do repositório

```text
docker-compose.yml          db + app (+ gateway, na F03)
docker-compose.gates.yml    Postgres efêmero + container de testes
Dockerfile                  estágios dev (com devDependencies) e prod
scripts/up.sh down.sh gates.sh seed.sh check-docs.mjs
src/config.js               leitura de variáveis de ambiente com padrões
src/app/server.js           migra, roda a seed, sobe o HTTP, encerra com SIGTERM
src/app/app.js              createApp(ctx): middlewares, features, 404 e erros
src/app/context.js          createContext(config): { config, db, log }
src/app/db.js               createDb(url): { pool, query, tx, close }
src/app/migrate.js          aplica src/app/migrations/*.sql em ordem, uma vez
src/app/seed.js             seed idempotente (também roda como script)
src/app/http/html.js        html`` com escape, raw(), sendPage(), layout
src/app/http/auth.js        sessão por cookie, loadUser, require*
src/app/http/errors.js      HttpError, página 404/403, handler de erro
src/app/lib/                ids, money, dates, validation, password
src/app/features/index.js   lista ordenada das features
src/app/features/accounts/  cadastro, login, logout, /organizador (base)
src/app/features/storefront-base/  vitrine vazia em "/" (a F02 substitui)
test/helpers/               startTestApp, resetDatabase, createBrowser
```

### Registro de features

Cada feature é um módulo `src/app/features/<nome>/index.js` que exporta `default { id, name, register({ app, ctx }) }`. `src/app/features/index.js` exporta o array na ordem das waves (F01, F02, F03, …). `createApp` chama `register` de cada uma em ordem, depois instala o 404 e o handler de erro. Uma feature publica seus serviços em `ctx` (ex.: `ctx.events`) para as seguintes consumirem.

### Banco e migrações

- `DATABASE_URL` aponta para o Postgres. `ctx.db.query(text, params)` usa o pool; `ctx.db.tx(fn)` pega um client, faz `BEGIN`, chama `fn(client)`, `COMMIT` ou `ROLLBACK` e sempre `release()`.
- Migrações são arquivos `src/app/migrations/F0X-NNN-descricao.sql`, aplicados em ordem alfabética, cada um numa transação, registrados em `schema_migrations(name, applied_at)`. Um `pg_advisory_lock` evita duas instâncias migrando juntas. Prefixar pelo ID da feature evita colisão entre branches paralelas.
- IDs são strings com prefixo (`usr_…`, `evt_…`, `tkt_…`) e 12 caracteres base36 aleatórios (`newId(prefix)`).

### Contas e sessões

- Tabela `users(id, name, email UNIQUE (minúsculo), password_hash, role CHECK IN ('participant','organizer'), created_at)`.
- Senha com `crypto.scrypt` (sal aleatório de 16 bytes, chave de 64 bytes), formato `scrypt$<sal hex>$<hash hex>`; comparação com `timingSafeEqual`.
- Sessão: token aleatório de 32 bytes no cookie `catraca_sid` (`HttpOnly`, `SameSite=Lax`, `Path=/`); a base guarda só o SHA-256 do token em `sessions(token_hash, user_id, expires_at)`, validade de 7 dias.
- `loadUser` roda em toda requisição e preenche `req.user` e `res.locals.user`.
- `requireLogin`: sem sessão → `303` para `/entrar?next=<url>`. `requireOrganizer`: sem sessão → login; logado sem papel de organizador → **403** com a página "Acesso restrito a organizadores" (sem nenhum dado de organizador). `requireParticipant`: análogo, 403 "Compra disponível apenas para participantes".
- Rotas: `GET/POST /cadastro`, `GET/POST /entrar`, `POST /sair`, `GET /organizador` (base: "Área do organizador"; a F02 acrescenta a lista de eventos).
- Cadastro valida nome não vazio, e-mail com formato válido e senha com pelo menos 6 caracteres; e-mail repetido → "E-mail já cadastrado".

### Seed

`src/app/seed.js` faz `INSERT … ON CONFLICT (email) DO NOTHING` para:

| Conta | E-mail | Senha | Papel |
|---|---|---|---|
| Organizador A — Ana Organizadora | `organizador.a@catraca.dev` | `catraca123` | organizer |
| Organizador B — Bruno Organizador | `organizador.b@catraca.dev` | `catraca123` | organizer |
| Participante — Paula Participante | `participante@catraca.dev` | `catraca123` | participant |

`server.js` roda migrações e seed antes de abrir a porta, então "saudável" implica "seed carregada". `./scripts/seed.sh` roda a seed de novo dentro do container (`docker compose exec app node src/app/seed.js`).

### Harness

- `./scripts/up.sh` → `docker compose up -d --build --wait` (espera os healthchecks) e imprime os endereços. Porta publicada: `${CATRACA_PORT:-3000}`; nome do projeto compose `catraca` (sobrescrevível por `COMPOSE_PROJECT_NAME` para rodar duas cópias lado a lado).
- `./scripts/down.sh` → `docker compose down --remove-orphans` (mantém o volume do banco; `--purge` também apaga o volume).
- `./scripts/gates.sh` → sobe `docker-compose.gates.yml` com nome de projeto único (`catraca-gates-<pid>`), sem porta publicada, roda `npm run gates:inside` (lint, `scripts/check-docs.mjs`, `node --test`) e derruba tudo com `trap`, inclusive em falha.
- `package.json` expõe `npm run up|down|gates|seed`, que só chamam os scripts (não exigem `npm install` no host).
- `scripts/check-docs.mjs` (gate de artefatos): o PRD cita R01 a R13; cada feature do `project-state.json` tem pasta com `spec.md`, `plan.md` e `contract.md`; todo `latestReport` informado existe; feature `done` tem `latestReport`.
- Healthcheck do app: `GET /health` → `200 {"status":"ok"}` (consulta `SELECT 1`).

### HTML

- `html` é uma tagged template que escapa toda interpolação, junta arrays e aceita `raw(str)` para trechos confiáveis (outro `html`).
- `sendPage(res, { title, body, status })` aplica o layout: cabeçalho com "Catraca", links (Vitrine; Meus ingressos para participante; Área do organizador para organizador; Entrar/Criar conta ou o nome do usuário e o botão Sair).
- Mensagens de feedback são renderizadas na própria resposta (sem flash em sessão), em `<p class="msg" role="status">`.

### Testes (helpers que as features seguintes usam)

- `test/helpers/env.js`: `resetDatabase()` derruba e recria o schema `public` e roda as migrações; `startTestApp({ config })` cria o contexto, chama `createApp`, escuta na porta 0 e devolve `{ baseUrl, ctx, close }`.
- `test/helpers/browser.js`: `createBrowser(baseUrl)` com cookie jar: `get(path)`, `postForm(path, fields)`, `login(email, senha)`, `logout()`; respostas trazem `status`, `headers`, `text`, `location`.
- Os testes rodam em série (`--test-concurrency=1`), porque compartilham o banco de teste.

## Fora desta feature

Eventos, vitrine com conteúdo, compra, gateway (F02 em diante).
