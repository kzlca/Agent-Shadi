#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

# Always run the lightweight bootstrap check. It installs or repairs packages
# only when the environment is new, incomplete, or requirements.txt changed.
./setup.sh
PYTHON_BIN=".venv/bin/python"

# Do not force a Playwright browser download. In some regions its CDN returns
# HTTP 403; Agent Shadi can use a system Chromium/Chrome executable instead.
BROWSER_INFO="$("$PYTHON_BIN" - <<'PY'
from pathlib import Path
from app.collectors.browser_runtime import find_system_chromium
from playwright.sync_api import sync_playwright
system = find_system_chromium()
if system:
    print(f"SYSTEM:{system}")
else:
    with sync_playwright() as p:
        bundled = Path(p.chromium.executable_path)
        print(f"BUNDLED:{bundled}" if bundled.is_file() else "MISSING:")
PY
)"
case "$BROWSER_INFO" in
  SYSTEM:*)
    export STRUCTURA_CHROMIUM_EXECUTABLE="${BROWSER_INFO#SYSTEM:}"
    echo "Using system browser: $STRUCTURA_CHROMIUM_EXECUTABLE"
    ;;
  BUNDLED:*)
    echo "Using existing Playwright browser: ${BROWSER_INFO#BUNDLED:}"
    ;;
  MISSING:*)
    echo
    echo "NOTICE: No Chromium/Chrome browser was found. The application will still start;"
    echo "Telegram/Rubika collection will become available after installing Chromium/Chrome."
    echo
    ;;
esac

mkdir -p data
chmod 700 data 2>/dev/null || true
echo
echo "Agent Shadi is starting. Keep this terminal open."
echo "Open http://127.0.0.1:8765 in your browser."
echo "Stop the server with Ctrl+C."
exec "$PYTHON_BIN" -m uvicorn app.server:app --host 127.0.0.1 --port 8765
