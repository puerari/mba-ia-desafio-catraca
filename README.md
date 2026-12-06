# Catraca — do brief ao produto em modo agente

MVP de venda de ingressos para eventos pequenos, construído por agentes a partir do brief da fundadora.

Em construção (o README final é escrito ao término da W5). O PRD está em [docs/PRD.md](docs/PRD.md) e a porta de entrada dos agentes é o [AGENTS.md](AGENTS.md).

## Como rodar

Pré-requisitos: Docker (Compose v2), Git, bash e Node.js LTS. No Windows, use o WSL.

```bash
./scripts/up.sh      # sobe tudo, com a seed carregada
./scripts/down.sh    # derruba tudo o que a subida iniciou
./scripts/gates.sh   # lint, verificação dos artefatos e testes automatizados
```

## Credenciais

| Conta | E-mail | Senha |
|---|---|---|
| Organizador A | `organizador.a@catraca.dev` | `catraca123` |
| Organizador B | `organizador.b@catraca.dev` | `catraca123` |
| Participante | `participante@catraca.dev` | `catraca123` |

API de parceiros (`/api/partner/...`): cabeçalho `X-Api-Key: catraca-parceiro-2026`. É o padrão da variável `PARTNER_API_KEY`, que pode ser trocada no ambiente (`PARTNER_API_KEY=outra ./scripts/up.sh`).
