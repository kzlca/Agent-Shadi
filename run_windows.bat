@echo off
chcp 65001 >nul
cd /d %~dp0
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
if exist ".venv\Scripts\python.exe" (
  set "PYTHON_EXE=.venv\Scripts\python.exe"
) else (
  set "PYTHON_EXE=py -3"
)
%PYTHON_EXE% -c "import fastapi, uvicorn, httpx, pandas, playwright" 2>nul
if errorlevel 1 (
  echo Agent Shadi dependencies are missing. Run setup_windows.bat once, then launch again.
  pause
  exit /b 1
)
%PYTHON_EXE% -c "from pathlib import Path; from app.collectors.browser_runtime import find_system_chromium; from playwright.sync_api import sync_playwright; b=find_system_chromium(); p=sync_playwright().start(); q=Path(p.chromium.executable_path); print('Using system browser: '+b if b else ('Using Playwright browser: '+str(q) if q.is_file() else 'NOTICE: No browser found. Install Google Chrome or Microsoft Edge, then restart Agent Shadi.')); p.stop()"
if not exist data mkdir data
echo.
echo Agent Shadi starting. Keep this window open.
echo Open http://127.0.0.1:8765 in your browser.
%PYTHON_EXE% -m uvicorn app.server:app --host 127.0.0.1 --port 8765
pause
