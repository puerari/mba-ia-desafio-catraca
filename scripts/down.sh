#!/usr/bin/env bash
# Derruba tudo o que scripts/up.sh iniciou (containers e rede do projeto).
# O volume do banco é mantido, para a próxima subida reaproveitar os dados;
# use --purge para apagá-lo também.
set -euo pipefail
cd "$(dirname "$0")/.."

args=(down --remove-orphans)
if [[ "${1:-}" == "--purge" ]]; then
  args+=(--volumes)
fi
docker compose "${args[@]}"
echo "Catraca derrubada."
