@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
set "PYTHON_CMD="
set "BOOTSTRAP_ARGS="
set "NO_PAUSE=0"
if /i "%~1"=="--force" set "BOOTSTRAP_ARGS=--force"
if /i "%~2"=="--force" set "BOOTSTRAP_ARGS=--force"
if /i "%~1"=="--no-pause" set "NO_PAUSE=1"
if /i "%~2"=="--no-pause" set "NO_PAUSE=1"

REM Prefer the Python Launcher, then fall back to python on PATH.
py -3 -c "import sys; raise SystemExit(0 if sys.version_info >= (3,10) else 1)" >nul 2>&1
if not errorlevel 1 set "PYTHON_CMD=py -3"

if not defined PYTHON_CMD (
  python -c "import sys; raise SystemExit(0 if sys.version_info >= (3,10) else 1)" >nul 2>&1
  if not errorlevel 1 set "PYTHON_CMD=python"
)

if not defined PYTHON_CMD goto :python_missing

echo.
echo ==================================================
echo             AGENT SHADI - SETUP
echo ==================================================
echo.
%PYTHON_CMD% "%~dp0scripts\bootstrap.py" %BOOTSTRAP_ARGS%
if errorlevel 1 goto :setup_failed

echo.
echo Agent Shadi setup is ready.
if "%NO_PAUSE%"=="0" pause
exit /b 0

:python_missing
echo.
echo ERROR: Python 3.10 or newer was not found.
echo Install Python from https://www.python.org/downloads/windows/
echo Enable "Add Python to PATH" during installation, then retry.
goto :setup_failed

:setup_failed
echo.
echo Agent Shadi setup failed. Read the error above before trying again.
if "%NO_PAUSE%"=="0" pause
exit /b 1
