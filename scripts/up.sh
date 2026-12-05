#!/usr/bin/env bash
# Sobe tudo (banco, aplicação e serviços auxiliares) a partir de um clone limpo,
# espera os healthchecks e só termina quando a aplicação responde com a seed carregada.
set -euo pipefail
cd "$(dirname "$0")/.."

command -v docker >/dev/null || { echo "docker não encontrado no PATH" >&2; exit 1; }

port="${CATRACA_PORT:-3000}"
if ! docker compose up -d --build --wait; then
  echo "Falha ao subir. Últimas linhas dos logs:" >&2
  docker compose logs --tail 80 >&2 || true
  exit 1
fi

echo
echo "Catraca no ar."
echo "  Produto (\$WEB):          http://localhost:${port}"
echo "  API de parceiros (\$API): http://localhost:${port}  (rotas em /api/partner/...)"
echo "  Credenciais e chave de parceiro: README.md, seção Credenciais"
