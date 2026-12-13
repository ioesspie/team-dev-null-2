#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_OUT="$ROOT/dashboard/public/downloads"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "==> 1. Building Rust release binary..."
(cd "$ROOT/backend" && cargo build --release)
BIN="$ROOT/backend/target/release/hackstage-backend"

echo "==> 2. Building CAD Builder & Simulator (frontend) for desktop root (/)..."
(
  cd "$ROOT/frontend"
  VITE_DESKTOP_APP=true \
  npx vite build --base=/ --outDir "$WORK/builder_dist"
)

echo "==> 3. Building Standalone Live Ops & AI Studio (live/) for /live/..."
(
  cd "$ROOT/live"
  VITE_LIVE_API_BASE_URL=http://localhost:8000 \
  npx vite build --base=/live/ --outDir "$WORK/live_dist"
)

copy_statistics_common() {
  local dest="$1"
  mkdir -p "$dest"
  cp "$ROOT/statistics/requirements.txt" "$dest/"
  if [ -f "$ROOT/statistics/.env.example" ]; then
    cp "$ROOT/statistics/.env.example" "$dest/"
  fi
  for sub in backend bridge_stats contracts mock_cache runtime_data kaggle_dropin; do
    if [ -d "$ROOT/statistics/$sub" ]; then
      cp -R "$ROOT/statistics/$sub" "$dest/$sub"
    fi
  done
  find "$dest" -name "__pycache__" -type d -exec rm -rf {} + 2>/dev/null || true
}

mkdir -p "$DIST_OUT"
rm -f "$DIST_OUT/Tidewatch-macOS.zip" "$DIST_OUT/Tidewatch-Windows.zip" "$DIST_OUT/Tidewatch-Ubuntu-Linux.tar.gz"

# ------------------------------------------------------------------------------
# 1. macOS Native Bundle (Real Mach-O binary + AppIcon.icns + web + statistics)
# ------------------------------------------------------------------------------
echo "==> 4. Packaging Tidewatch-macOS.zip..."
MAC_DIR="$WORK/Tidewatch-macOS"
APP_DIR="$MAC_DIR/Tidewatch.app/Contents"
mkdir -p "$APP_DIR/MacOS" "$APP_DIR/Resources/web/builder" "$APP_DIR/Resources/web/live"
cp -R "$WORK/builder_dist/." "$APP_DIR/Resources/web/builder/"
cp -R "$WORK/live_dist/." "$APP_DIR/Resources/web/live/"
copy_statistics_common "$APP_DIR/Resources/statistics"

# Generate native macOS AppIcon.icns from the Tidewatch logo
if [ -f "$ROOT/dashboard/public/favicon.svg" ] && command -v qlmanage >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICON_WORK="$WORK/icon_build"
  ICONSET="$ICON_WORK/AppIcon.iconset"
  mkdir -p "$ICONSET"
  qlmanage -t -s 1024 -o "$ICON_WORK" "$ROOT/dashboard/public/favicon.svg" >/dev/null 2>&1 || true
  BASE_PNG="$ICON_WORK/favicon.svg.png"
  if [ -f "$BASE_PNG" ]; then
    for sz in 16 32 128 256 512; do
      sips -z "$sz" "$sz" "$BASE_PNG" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
      dbl=$((sz * 2))
      sips -z "$dbl" "$dbl" "$BASE_PNG" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
    done
    iconutil -c icns "$ICONSET" -o "$APP_DIR/Resources/AppIcon.icns"
  fi
fi

# Put the real native Mach-O binary directly as CFBundleExecutable (auto-opens browser & spawns Python AI)
cp "$BIN" "$APP_DIR/MacOS/Tidewatch"
chmod +x "$APP_DIR/MacOS/Tidewatch"

cat <<'EOF' > "$APP_DIR/Info.plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>Tidewatch</string>
  <key>CFBundleDisplayName</key>
  <string>Tidewatch</string>
  <key>CFBundleIdentifier</key>
  <string>com.teamdevnull.tidewatch</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleExecutable</key>
  <string>Tidewatch</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>LSUIElement</key>
  <false/>
</dict>
</plist>
EOF

# Ad-hoc sign so Finder displays the icon and launches Tidewatch.app cleanly
if command -v codesign >/dev/null 2>&1; then
  codesign --force --deep --sign - "$MAC_DIR/Tidewatch.app" >/dev/null 2>&1 || true
fi

cat <<'EOF' > "$MAC_DIR/Start-Tidewatch.command"
#!/usr/bin/env bash
cd "$(dirname "$0")"
echo "Starting Tidewatch Studio (Builder + Rust Simulator + Live Ops + Safety AI)..."
exec "./Tidewatch.app/Contents/MacOS/Tidewatch" --open
EOF
chmod +x "$MAC_DIR/Start-Tidewatch.command"

cat <<'EOF' > "$MAC_DIR/README.txt"
TIDEWATCH STUDIO (macOS)
========================
Includes: CAD Builder, Rust Crowd Simulator, Live Ops, and Safety/Vision AI (auto-setup .venv on first launch).

1. Double-click "Tidewatch.app" (or "Start-Tidewatch.command").
   (If macOS Gatekeeper warns on first launch:
    System Settings -> Privacy & Security -> click "Open Anyway",
    or run: xattr -dr com.apple.quarantine .)
2. Your browser will open automatically at http://localhost:3001/
3. Click "Live Ops" in the top bar anytime to switch to Live View with your current layout.
EOF

(cd "$WORK" && zip -qry --symlinks "$DIST_OUT/Tidewatch-macOS.zip" "Tidewatch-macOS")

# ------------------------------------------------------------------------------
# 2. Windows Bundle (Rust backend + web + full Python statistics + auto-venv)
# ------------------------------------------------------------------------------
echo "==> 5. Packaging Tidewatch-Windows.zip..."
WIN_DIR="$WORK/Tidewatch-Windows"
mkdir -p "$WIN_DIR/web/builder" "$WIN_DIR/web/live" "$WIN_DIR/backend/src"
cp -R "$WORK/builder_dist/." "$WIN_DIR/web/builder/"
cp -R "$WORK/live_dist/." "$WIN_DIR/web/live/"
cp "$ROOT/backend/Cargo.toml" "$ROOT/backend/Cargo.lock" "$WIN_DIR/backend/"
cp -R "$ROOT/backend/src/." "$WIN_DIR/backend/src/"
copy_statistics_common "$WIN_DIR/statistics"

cat <<'EOF' > "$WIN_DIR/Start-Tidewatch.bat"
@echo off
setlocal
cd /d "%~dp0"

REM --- 1. Prepare Python statistics & vision venv (first run only) ---
if exist "statistics\.venv\Scripts\python.exe" goto :start_stats
where python >nul 2>nul
if errorlevel 1 (
  echo [Tidewatch] Python not found. Attempting install via winget...
  winget install --id Python.Python.3.12 -e --source winget --accept-package-agreements --accept-source-agreements
  set "PATH=%LOCALAPPDATA%\Programs\Python\Python312;%LOCALAPPDATA%\Programs\Python\Python312\Scripts;%PATH%"
)
where python >nul 2>nul
if errorlevel 1 (
  echo [Tidewatch] Python unavailable - skipping optional Safety AI server.
  goto :check_rust
)
echo [Tidewatch] Creating Python virtual environment (first run only)...
python -m venv "statistics\.venv"
"statistics\.venv\Scripts\python.exe" -m pip install -q -r "statistics\requirements.txt"

:start_stats
if exist "statistics\.venv\Scripts\python.exe" (
  echo [Tidewatch] Starting Safety & Vision AI server on http://localhost:8000 ...
  start "Tidewatch Safety AI" /MIN cmd /c "cd /d "%~dp0statistics" && .venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000"
)

:check_rust
if exist "tidewatch.exe" goto :run

echo [Tidewatch] Checking Rust toolchain...
where cargo >nul 2>nul
if errorlevel 1 (
  echo [Tidewatch] Rust not found. Attempting install via winget...
  winget install --id Rustlang.Rustup -e --source winget --accept-package-agreements --accept-source-agreements
  set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
)

where cargo >nul 2>nul
if errorlevel 1 (
  echo [Tidewatch] Please install Rust from https://rustup.rs and re-run Start-Tidewatch.bat
  pause
  exit /b 1
)

echo [Tidewatch] Building native tidewatch.exe (first run only)...
pushd backend
cargo build --release
if errorlevel 1 (
  popd
  pause
  exit /b 1
)
popd
copy /Y "backend\target\release\hackstage-backend.exe" "tidewatch.exe" >nul

:run
echo [Tidewatch] Launching Tidewatch Studio — opening http://localhost:3001/ automatically...
tidewatch.exe --open
EOF

cat <<'EOF' > "$WIN_DIR/README.txt"
TIDEWATCH STUDIO (Windows)
==========================
Includes: CAD Builder, Rust Crowd Simulator, Live Ops, and Safety/Vision AI backend.

1. Extract this ZIP folder anywhere.
2. Double-click "Start-Tidewatch.bat" (or run tidewatch.exe directly after first build).
   On first run it builds native tidewatch.exe and sets up statistics\.venv automatically,
   then opens http://localhost:3001/ directly in your browser.
3. Click "Live Ops" in the top bar anytime to switch to Live View with your current layout.
EOF

(cd "$WORK" && zip -qry "$DIST_OUT/Tidewatch-Windows.zip" "Tidewatch-Windows")

# ------------------------------------------------------------------------------
# 3. Ubuntu / Linux Bundle (Rust backend + web + full Python statistics + auto-venv)
# ------------------------------------------------------------------------------
echo "==> 6. Packaging Tidewatch-Ubuntu-Linux.tar.gz..."
LIN_DIR="$WORK/Tidewatch-Ubuntu-Linux"
mkdir -p "$LIN_DIR/web/builder" "$LIN_DIR/web/live" "$LIN_DIR/backend/src"
cp -R "$WORK/builder_dist/." "$LIN_DIR/web/builder/"
cp -R "$WORK/live_dist/." "$LIN_DIR/web/live/"
cp "$ROOT/backend/Cargo.toml" "$ROOT/backend/Cargo.lock" "$LIN_DIR/backend/"
cp -R "$ROOT/backend/src/." "$LIN_DIR/backend/src/"
copy_statistics_common "$LIN_DIR/statistics"

cat <<'EOF' > "$LIN_DIR/start-tidewatch.sh"
#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

STATS_PID=""
cleanup() {
  if [[ -n "$STATS_PID" ]] && kill -0 "$STATS_PID" 2>/dev/null; then
    kill "$STATS_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# 1. Setup & launch Python Safety/Vision AI server on :8000
if [[ ! -x "statistics/.venv/bin/python" ]] && command -v python3 >/dev/null 2>&1; then
  echo "[Tidewatch] Creating Python virtual environment (first run only)..."
  python3 -m venv "statistics/.venv"
  "statistics/.venv/bin/python" -m pip install -q -r "statistics/requirements.txt" || true
fi

if [[ -x "statistics/.venv/bin/python" ]]; then
  echo "[Tidewatch] Starting Safety & Vision AI server on http://localhost:8000 ..."
  (
    cd statistics
    exec .venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
  ) >/tmp/tidewatch-stats.log 2>&1 &
  STATS_PID=$!
  sleep 1
fi

# 2. Build native Rust server on first run
if [ ! -x "./tidewatch" ]; then
  if ! command -v cargo >/dev/null 2>&1; then
    echo "[Tidewatch] Installing Rust toolchain via rustup..."
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
    # shellcheck disable=SC1091
    source "$HOME/.cargo/env"
  fi
  echo "[Tidewatch] Building native tidewatch binary (first run only)..."
  (cd backend && cargo build --release)
  cp "backend/target/release/hackstage-backend" "./tidewatch"
  chmod +x "./tidewatch"
fi

echo "[Tidewatch] Launching Tidewatch Studio — opening http://localhost:3001/ automatically..."
./tidewatch --open
EOF
chmod +x "$LIN_DIR/start-tidewatch.sh"

cat <<'EOF' > "$LIN_DIR/README.txt"
TIDEWATCH STUDIO (Ubuntu / Linux)
=================================
Includes: CAD Builder, Rust Crowd Simulator, Live Ops, and Safety/Vision AI backend.

1. Extract: tar -xzf Tidewatch-Ubuntu-Linux.tar.gz && cd Tidewatch-Ubuntu-Linux
2. Run:     ./start-tidewatch.sh
   On first run it compiles ./tidewatch and sets up statistics/.venv automatically,
   then opens http://localhost:3001/ directly in your browser.
3. Click "Live Ops" in the top bar anytime to switch to Live View with your current layout.
EOF

(cd "$WORK" && tar -czf "$DIST_OUT/Tidewatch-Ubuntu-Linux.tar.gz" "Tidewatch-Ubuntu-Linux")

echo "==> Done! Generated full-stack studio packages:"
ls -lh "$DIST_OUT"
