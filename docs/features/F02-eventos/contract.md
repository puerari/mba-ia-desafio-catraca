# Contrato F02 — Eventos do organizador e vitrine

## Pré-requisitos de ambiente

- Os da F01 (Docker, bash, curl, Node LTS; porta livre). Clone limpo do commit avaliado; `./scripts/up.sh`.
- `WEB=http://localhost:3000` (ou a porta escolhida em `CATRACA_PORT`).
- Sessões com curl (cookie jar):
  - `curl -s -c /tmp/a -o /dev/null -d 'email=organizador.a@catraca.dev&password=catraca123' $WEB/entrar` (organizador A)
  - o mesmo com `organizador.b@catraca.dev` em `/tmp/b` e `participante@catraca.dev` em `/tmp/p`.
- Datas: `FUT=$(date -d '+30 days' +%Y-%m-%dT21:00)` e `ONTEM=$(date -d 'yesterday' +%Y-%m-%dT21:00)` (no macOS: `date -v+30d …`).
- Criar evento: `curl -s -b /tmp/a -o /dev/null -w '%{http_code} %{redirect_url}\n' --data-urlencode "name=E1 Teste" --data-urlencode "startsAt=$FUT" --data-urlencode "venue=Bar do Zé" -d capacity=2 -d price=100,00 $WEB/organizador/eventos` → o `redirect_url` termina em `/organizador/eventos/<id>`.
- Mudar status direto no banco (só para simular cancelamento antes da F07): `docker compose exec -T db psql -U catraca -d catraca -c "update events set status='cancelled', cancelled_at=now() where id='<id>'"`.

## Itens verificáveis

| ID | Item | Como verificar | Esperado |
|---|---|---|---|
| C-F02-01 | Criação válida vira rascunho | criar evento como A (comando acima); `GET` da URL de gestão com `/tmp/a` | `303` para `/organizador/eventos/evt_…`; página com o nome, status `Rascunho`, início, local, lotação 2 e preço `R$ 100,00` |
| C-F02-02 | Validação de campos (R01) | POST de criação com `name=` vazio; `venue=` vazio; `capacity=0`; `capacity=2.5`; `price=0` | cada um → `422` com a mensagem da spec (`Informe o nome do evento.`, `Informe o local.`, `A lotação precisa ser um número inteiro maior ou igual a 1.` (duas vezes), `O preço precisa ser maior que zero.`) e nenhum evento criado |
| C-F02-03 | Data no passado recusada ao criar e ao editar (R01) | criar com `startsAt=$ONTEM`; editar um evento existente (`POST /organizador/eventos/<id>/editar` com todos os campos e `startsAt=$ONTEM`) | `422` com `A data de início precisa estar no futuro.` nos dois casos; o evento não muda |
| C-F02-04 | Rascunho fora da vitrine; publicado aparece (R02) | `curl -s $WEB/` e `curl -s -o /dev/null -w '%{http_code}' $WEB/eventos/<id>` antes e depois de `POST /organizador/eventos/<id>/publicar` (com `/tmp/a`) | antes: nome ausente da vitrine e página pública `404`; publicar → `303`; depois: nome presente na vitrine e página pública `200` |
| C-F02-05 | Página de gestão com URL própria e lista do organizador (R04) | `GET /organizador` e `GET /organizador/eventos/<id>` com `/tmp/a` | a lista mostra o evento com link para `/organizador/eventos/<id>`; a página de gestão tem o formulário de edição e (em rascunho) o botão Publicar |
| C-F02-06 | Isolamento entre organizadores (R13) | com `/tmp/b`: `GET /organizador`; `GET /organizador/eventos/<id de A>`; `POST …/editar` e `POST …/publicar` no evento de A | a lista de B não tem o evento de A; as três rotas → `404` e o HTML não contém o nome do evento nem a lotação/preço |
| C-F02-07 | Participante e visitante fora da área (CX-01, R13) | `GET /organizador/eventos/novo` com `/tmp/p` e sem cookie; `POST /organizador/eventos` com `/tmp/p` | participante → `403` com `Acesso restrito a organizadores` (nos dois); visitante → `303` para `/entrar?next=…` |
| C-F02-08 | Edição de preço e lotação (R03) | editar o evento (publicado) com `capacity=5` e `price=150,00` | `303` com `?msg=salvo`; a página mostra lotação 5 e `R$ 150,00` |
| C-F02-09 | Lotação abaixo das ocupadas recusada, aumento aceito (R03) | saída de `./scripts/gates.sh`: testes de `test/events.test.js` sobre o contador de ocupação (contador de teste = 3) | teste "lotação abaixo das vagas ocupadas" passa (lotação 2 → `422` com `A lotação não pode ficar menor que as vagas ocupadas (3).`; lotação 5 → aceito) |
| C-F02-10 | Evento cancelado: fora da vitrine, sem edição nem publicação (R02, R11) | marcar o evento como `cancelled` no banco; `GET /`; `GET /eventos/<id>`; `GET /organizador/eventos/<id>` (A); `POST …/editar`; `POST …/publicar` | vitrine sem o nome; página pública `404`; gestão `200` com `Evento cancelado. Não pode ser editado nem republicado.` e **sem** `<form` de edição; editar → `422` `Evento cancelado não pode ser editado.`; publicar → `422` `Evento cancelado não pode ser publicado.` |
| C-F02-11 | Gates | `./scripts/gates.sh; echo $?` | código 0; `test/events.test.js` presente e passando |

## Mapeamento critério → itens

| Critério (PRD) | Itens |
|---|---|
| CA-F02-01 | C-F02-01, C-F02-02 |
| CA-F02-02 | C-F02-03 |
| CA-F02-03 | C-F02-04 |
| CA-F02-04 | C-F02-05 |
| CA-F02-05 | C-F02-06 |
| CA-F02-06 | C-F02-08, C-F02-09 |
| CA-F02-07 | C-F02-10 |
| CX-01 (F02→F01) | C-F02-07, C-F02-01 (login da seed da F01 cria evento) |
