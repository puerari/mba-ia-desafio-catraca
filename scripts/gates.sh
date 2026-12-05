#!/usr/bin/env bash
# Gates do projeto: lint, verificação dos artefatos (scripts/check-docs.mjs) e testes
# automatizados, num ambiente Docker efêmero (Postgres em tmpfs, sem porta publicada).
# Cada execução usa um nome de projeto próprio, então dá para rodar em paralelo
# (por exemplo, em duas worktrees) e com o produto no ar.
set -euo pipefail
cd "$(dirname "$0")/.."

project="catraca-gates-$$"
compose=(docker compose -p "$project" -f docker-compose.gates.yml)

cleanup() {
  "${compose[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

"${compose[@]}" build --quiet tests
"${compose[@]}" up -d --wait db
"${compose[@]}" run --rm --no-deps tests
echo "Gates: OK"
