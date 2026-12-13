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

echo "==> 3. Building Standalone Live Ops Workspace for /live/..."
(
  cd "$ROOT/dashboard"
  VITE_DATA_MODE=live \
  VITE_API_BASE_URL=http://localhost:3001 \
  npx vite build --base=/live/ --outDir "$WORK/live_dist"
)
# Strip website-only assets (downloads, ONNX vision weights/wasm, samples) from desktop Live Ops
rm -rf "$WORK/live_dist/downloads" "$WORK/live_dist/models" "$WORK/live_dist/ort" "$WORK/live_dist/samples" "$WORK/live_dist/assets/"*ort*

mkdir -p "$DIST_OUT"
rm -f "$DIST_OUT/Tidewatch-macOS.zip" "$DIST_OUT/Tidewatch-Windows.zip" "$DIST_OUT/Tidewatch-Ubuntu-Linux.tar.gz"

# ------------------------------------------------------------------------------
# 1. macOS Native Bundle (Real Mach-O binary inside Tidewatch.app + .command)
# ------------------------------------------------------------------------------
echo "==> 4. Packaging Tidewatch-macOS.zip..."
MAC_DIR="$WORK/Tidewatch-macOS"
APP_DIR="$MAC_DIR/Tidewatch.app/Contents"
mkdir -p "$APP_DIR/MacOS" "$APP_DIR/Resources/web/builder" "$APP_DIR/Resources/web/live"
cp -R "$WORK/builder_dist/." "$APP_DIR/Resources/web/builder/"
cp -R "$WORK/live_dist/." "$APP_DIR/Resources/web/live/"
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
  <key>LSUIElement</key>
  <false/>
</dict>
</plist>
EOF

cat <<'EOF' > "$MAC_DIR/Start-Tidewatch.command"
#!/usr/bin/env bash
cd "$(dirname "$0")"
echo "Starting Tidewatch Studio (Builder + Rust Simulator + Live Ops)..."
exec "./Tidewatch.app/Contents/MacOS/Tidewatch" --open
EOF
chmod +x "$MAC_DIR/Start-Tidewatch.command"

cat <<'EOF' > "$MAC_DIR/README.txt"
TIDEWATCH STUDIO (macOS)
========================
Includes: CAD Builder, Rust Crowd Simulator, and Live Ops (layout JSON synced).

1. Double-click "Tidewatch.app" (or "Start-Tidewatch.command").
   (If macOS Gatekeeper warns on first launch:
    System Settings -> Privacy & Security -> click "Open Anyway",
    or run: xattr -dr com.apple.quarantine .)
2. The CAD Builder opens at http://localhost:3001/
3. Click "Live Ops" in the top bar anytime to switch to Live View with your current layout.
EOF

(cd "$WORK" && zip -qry "$DIST_OUT/Tidewatch-macOS.zip" "Tidewatch-macOS")

# ------------------------------------------------------------------------------
# 2. Windows Bundle
# ------------------------------------------------------------------------------
echo "==> 5. Packaging Tidewatch-Windows.zip..."
WIN_DIR="$WORK/Tidewatch-Windows"
mkdir -p "$WIN_DIR/web/builder" "$WIN_DIR/web/live" "$WIN_DIR/backend/src"
cp -R "$WORK/builder_dist/." "$WIN_DIR/web/builder/"
cp -R "$WORK/live_dist/." "$WIN_DIR/web/live/"
cp "$ROOT/backend/Cargo.toml" "$ROOT/backend/Cargo.lock" "$WIN_DIR/backend/"
cp -R "$ROOT/backend/src/." "$WIN_DIR/backend/src/"

cat <<'EOF' > "$WIN_DIR/Start-Tidewatch.bat"
@echo off
setlocal
cd /d "%~dp0"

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
echo [Tidewatch] Launching Tidewatch Studio at http://localhost:3001/ ...
tidewatch.exe --open
pause
EOF

cat <<'EOF' > "$WIN_DIR/README.txt"
TIDEWATCH STUDIO (Windows)
==========================
Includes: CAD Builder, Rust Crowd Simulator, and Live Ops (layout JSON synced).

1. Extract this ZIP folder anywhere.
2. Double-click "Start-Tidewatch.bat".
   On first run it builds native tidewatch.exe (installs Rust via winget if needed),
   then opens the CAD Builder at http://localhost:3001/.
3. Click "Live Ops" in the top bar anytime to switch to Live View with your current layout.
EOF

(cd "$WORK" && zip -qry "$DIST_OUT/Tidewatch-Windows.zip" "Tidewatch-Windows")

# ------------------------------------------------------------------------------
# 3. Ubuntu / Linux Bundle
# ------------------------------------------------------------------------------
echo "==> 6. Packaging Tidewatch-Ubuntu-Linux.tar.gz..."
LIN_DIR="$WORK/Tidewatch-Ubuntu-Linux"
mkdir -p "$LIN_DIR/web/builder" "$LIN_DIR/web/live" "$LIN_DIR/backend/src"
cp -R "$WORK/builder_dist/." "$LIN_DIR/web/builder/"
cp -R "$WORK/live_dist/." "$LIN_DIR/web/live/"
cp "$ROOT/backend/Cargo.toml" "$ROOT/backend/Cargo.lock" "$LIN_DIR/backend/"
cp -R "$ROOT/backend/src/." "$LIN_DIR/backend/src/"

cat <<'EOF' > "$LIN_DIR/start-tidewatch.sh"
#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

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

echo "[Tidewatch] Launching Tidewatch Studio at http://localhost:3001/ ..."
exec ./tidewatch --open
EOF
chmod +x "$LIN_DIR/start-tidewatch.sh"

cat <<'EOF' > "$LIN_DIR/README.txt"
TIDEWATCH STUDIO (Ubuntu / Linux)
=================================
Includes: CAD Builder, Rust Crowd Simulator, and Live Ops (layout JSON synced).

1. Extract: tar -xzf Tidewatch-Ubuntu-Linux.tar.gz && cd Tidewatch-Ubuntu-Linux
2. Run:     ./start-tidewatch.sh
3. The CAD Builder opens at http://localhost:3001/.
   Click "Live Ops" in the top bar anytime to switch to Live View with your current layout.
EOF

(cd "$WORK" && tar -czf "$DIST_OUT/Tidewatch-Ubuntu-Linux.tar.gz" "Tidewatch-Ubuntu-Linux")

echo "==> Done! Generated lightweight studio packages:"
ls -lh "$DIST_OUT"
