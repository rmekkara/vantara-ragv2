#!/usr/bin/env bash
# One-command local start (macOS/Linux/Git Bash): mock API :8000, backend :8100, frontend :5173.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$ROOT/.env" ] || { cp "$ROOT/.env.example" "$ROOT/.env"; echo "Created .env - set MOCK_API_KEY / API_KEY"; }
set -a; . "$ROOT/.env"; set +a
PY="$ROOT/.venv/bin/python"; [ -x "$PY" ] || PY="$ROOT/.venv/Scripts/python.exe"; [ -x "$PY" ] || PY=python3
mkdir -p "$ROOT/logs"
(cd "$ROOT/provided/mock_api" && "$PY" -m uvicorn main:app --port 8000 >"$ROOT/logs/mock_api.log" 2>&1 &)
(cd "$ROOT/backend" && "$PY" -m uvicorn app.main:app --port 8100 >"$ROOT/logs/backend.log" 2>&1 &)
(cd "$ROOT/frontend" && npm run dev >"$ROOT/logs/frontend.log" 2>&1 &)
echo "mock API http://localhost:8000/docs | backend http://localhost:8100/docs | app http://localhost:5173"
