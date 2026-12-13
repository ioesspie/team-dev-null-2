#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATS_PID=""

cleanup() {
  if [[ -n "$STATS_PID" ]] && kill -0 "$STATS_PID" 2>/dev/null; then
    echo ""
    echo "[tidewatch] Stopping statistics server (PID $STATS_PID)..."
    kill "$STATS_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "[tidewatch] 1/4 Building Builder (frontend/)..."
(cd "$ROOT_DIR/frontend" && npm run build)

echo "[tidewatch] 2/4 Building Live Ops (live/)..."
(cd "$ROOT_DIR/live" && npm run build)

echo "[tidewatch] 3/4 Staging web/builder and web/live for Rust server..."
rm -rf "$ROOT_DIR/backend/web/builder" "$ROOT_DIR/backend/web/live"
mkdir -p "$ROOT_DIR/backend/web/builder" "$ROOT_DIR/backend/web/live"
cp -R "$ROOT_DIR/frontend/dist/." "$ROOT_DIR/backend/web/builder/"
cp -R "$ROOT_DIR/live/dist/." "$ROOT_DIR/backend/web/live/"

echo "[tidewatch] 4/4 Starting Statistics + ONNX API (:8000) and Unified Rust Server (:3001)..."
for port in 3001 8000; do
  PIDS="$(lsof -tiTCP:$port -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -n "$PIDS" ]]; then
    echo "[tidewatch] Freeing port $port (stopping PID: $PIDS)..."
    kill $PIDS 2>/dev/null || true
    sleep 0.4
  fi
done
(
  cd "$ROOT_DIR/statistics"
  exec .venv/bin/uvicorn backend.main:app --host 0.0.0.0 --port 8000
) &
STATS_PID=$!

sleep 1.5
echo "[tidewatch] Builder:  http://localhost:3001/"
echo "[tidewatch] Live Ops: http://localhost:3001/live/"
echo "[tidewatch] Stats AI: http://localhost:8000/api/health"

cd "$ROOT_DIR/backend"
cargo run --release -- --open
