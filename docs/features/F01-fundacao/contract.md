# Contrato F01 — Fundação

Acordo entre implementador e avaliador. O avaliador exercita cada item abaixo no commit avaliado e registra veredito e evidência no relatório (`docs/features/F01-fundacao/reports/`).

## Pré-requisitos de ambiente

- Linux, macOS ou WSL com Docker (Compose v2), Git, bash, curl e Node.js LTS.
- Porta 3000 livre (ou `CATRACA_PORT` com outra porta e `COMPOSE_PROJECT_NAME` próprio, ajustando `$WEB`).
- `WEB=http://localhost:3000`. Nenhuma variável de ambiente ou chave é necessária.
- Clone limpo do commit avaliado (`git clone <repo> /tmp/f01 && cd /tmp/f01 && git checkout <commit>`).

## Itens verificáveis

| ID | Item | Como verificar | Esperado |
|---|---|---|---|
| C-F01-01 | Subida com um comando, a partir de clone limpo | `./scripts/up.sh; curl -s -o /dev/null -w '%{http_code}' $WEB/health` | `up.sh` termina com código 0 sem outro passo; `/health` → `200` |
| C-F01-02 | Seed carregada na subida | `curl -s -c /tmp/j -o /dev/null -w '%{http_code} %{redirect_url}' -d 'email=organizador.a@catraca.dev&password=catraca123' $WEB/entrar` e repetir para `organizador.b@catraca.dev` e `participante@catraca.dev` | `303` para cada uma (login aceito) |
| C-F01-03 | Derrubar encerra tudo | `./scripts/down.sh; curl -s -m 3 $WEB/health; docker ps --filter label=com.docker.compose.project=catraca -q` | curl falha (conexão recusada) e a lista de containers vem vazia |
| C-F01-04 | Subir de novo funciona, seed reaplicada sem erro | `./scripts/up.sh` de novo; `docker compose logs app \| grep -i seed`; login de C-F01-02 | código 0; log da seed sem erro; logins ainda `303` |
| C-F01-05 | Seed idempotente sem duplicar contas | `./scripts/seed.sh` duas vezes; `docker compose exec -T db psql -U catraca -d catraca -tAc "select count(*) from users where email like '%@catraca.dev'"` | as duas execuções terminam com 0; contagem `3` |
| C-F01-06 | Gates | `./scripts/gates.sh; echo $?` | lint, check-docs e testes rodam (saída do `node --test` com `# pass` > 0 e `# fail 0`); código 0 |
| C-F01-07 | Cadastro de participante | `curl -s -c /tmp/p -o /dev/null -w '%{http_code}' -d 'name=Teste&email=novo<rand>@ex.com&password=segredo1' $WEB/cadastro`; depois `curl -s -b /tmp/p $WEB/` | `303`; a página mostra o nome "Teste" e o botão Sair |
| C-F01-08 | Cadastro recusa e-mail repetido e dados inválidos | repetir o POST de C-F01-07 com o mesmo e-mail; POST com `email=invalido`; POST com senha `123` | `422` com "E-mail já cadastrado"; `422` com mensagem de e-mail inválido; `422` com mensagem de senha |
| C-F01-09 | Login errado e logout | POST `/entrar` com senha errada; com sessão válida, `POST /sair` e depois `GET /organizador` com o mesmo cookie | `401` com "E-mail ou senha inválidos"; após sair, `303` para `/entrar` |
| C-F01-10 | Área de organizador protegida (R13) | `GET /organizador` sem cookie; com cookie de participante; com cookie de organizador A | `303` para `/entrar?next=…`; `403` com "Acesso restrito a organizadores"; `200` com "Área do organizador" |
| C-F01-11 | AGENTS.md e CLAUDE.md | `cat AGENTS.md CLAUDE.md` | AGENTS.md tem os comandos `./scripts/up.sh`, `./scripts/down.sh`, `./scripts/gates.sh`, regras do projeto e mapa dos artefatos; CLAUDE.md aponta para AGENTS.md |
| C-F01-12 | Testes automatizados de contas e acesso existem e passam | `ls test/*.test.js`; saída de C-F01-06 | há testes de cadastro, login, logout, acesso a `/organizador`, seed idempotente; todos passam |

## Mapeamento critério → itens

| Critério (PRD) | Itens |
|---|---|
| CA-F01-01 | C-F01-01, C-F01-02 |
| CA-F01-02 | C-F01-03, C-F01-04 |
| CA-F01-03 | C-F01-06, C-F01-12 |
| CA-F01-04 | C-F01-02, C-F01-05 |
| CA-F01-05 | C-F01-07, C-F01-08, C-F01-09 |
| CA-F01-06 | C-F01-10 |
| CA-F01-07 | C-F01-11 |
