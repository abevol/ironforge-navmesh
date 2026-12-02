#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -f web/data/ironforge_navmesh.json ]; then
  echo "[setup] dataset missing, building from public mmaps..."
  python3 scripts/build_dataset.py || python3 scripts/generate_procedural.py
fi
python3 serve.py
