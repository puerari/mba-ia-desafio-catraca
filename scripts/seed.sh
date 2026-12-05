#!/usr/bin/env bash
# Roda a seed de novo no ambiente que está no ar (idempotente: pode repetir).
# A subida (scripts/up.sh) já roda a seed sozinha; este script existe para provar a idempotência.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose exec -T app node src/app/seed.js
