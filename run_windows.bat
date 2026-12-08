@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"

REM This also repairs a partially installed environment and checks requirements changes.
call "%~dp0setup_windows.bat" --no-pause
if errorlevel 1 goto :setup_failed

set "PYTHON_EXE=%~dp0.venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" goto :setup_failed

REM Prefer an installed system browser; a Playwright-managed browser is also accepted.
"%PYTHON_EXE%" -c "from pathlib import Path; from app.collectors.browser_runtime import find_system_chromium; from playwright.sync_api import sync_playwright; b=find_system_chromium(); p=sync_playwright().start(); q=Path(p.chromium.executable_path); print('Using system browser: '+b if b else ('Using Playwright browser: '+str(q) if q.is_file() else 'NOTICE: No browser found. Install Google Chrome or Microsoft Edge, then restart Agent Shadi.')); p.stop()"
if errorlevel 1 echo WARNING: Browser detection did not complete. The core application may still start.

if not exist data mkdir data
echo.
echo Agent Shadi is starting. Keep this window open.
echo Open http://127.0.0.1:8765 in your browser.
"%PYTHON_EXE%" -m uvicorn app.server:app --host 127.0.0.1 --port 8765
set "APP_EXIT_CODE=%ERRORLEVEL%"
echo.
echo Agent Shadi has stopped.
pause
exit /b %APP_EXIT_CODE%

:setup_failed
echo.
echo Agent Shadi could not complete its setup. Review the errors above.
pause
exit /b 1
