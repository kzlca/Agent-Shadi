#!/usr/bin/env python3
"""Create or repair Agent Shadi's local Python environment on any platform.

This script is called by setup.sh (Linux/macOS) and setup_windows.bat
(Windows). It deliberately uses only the Python standard library before the
project virtual environment is ready.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Sequence

ROOT = Path(__file__).resolve().parents[1]
VENV_DIR = ROOT / ".venv"
REQUIREMENTS = ROOT / "requirements.txt"
MARKER = VENV_DIR / ".agent-shadi-requirements.sha256"

# Verify direct runtime imports after installation. The requirements file hash
# separately ensures newly-added dependencies trigger a fresh pip install.
REQUIRED_IMPORTS = (
    "fastapi",
    "uvicorn",
    "httpx",
    "multipart",
    "pandas",
    "openpyxl",
    "xlrd",
    "rapidfuzz",
    "sklearn",
    "playwright",
    "jdatetime",
    "emoji",
    "bs4",
    "tzdata",
    "wcwidth",
)


def venv_python(venv_dir: Path = VENV_DIR, platform: str | None = None) -> Path:
    """Return the virtualenv interpreter path for the requested platform."""
    platform = platform or sys.platform
    if platform == "win32":
        return venv_dir / "Scripts" / "python.exe"
    return venv_dir / "bin" / "python"


def requirements_digest(path: Path = REQUIREMENTS) -> str:
    """Hash requirements so changes trigger an environment refresh."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(command: Sequence[str], *, check: bool = True) -> subprocess.CompletedProcess[str]:
    """Run a setup command with UTF-8 console settings and clear errors."""
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    env["PIP_DISABLE_PIP_VERSION_CHECK"] = "1"
    return subprocess.run(
        [str(part) for part in command],
        cwd=ROOT,
        env=env,
        text=True,
        check=check,
    )


def interpreter_works(python: Path) -> bool:
    if not python.is_file():
        return False
    result = run(
        [python, "-c", "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)"],
        check=False,
    )
    return result.returncode == 0


def imports_are_available(python: Path) -> bool:
    modules = ",".join(REQUIRED_IMPORTS)
    code = (
        "import importlib.util, sys; "
        f"names={modules!r}.split(','); "
        "missing=[name for name in names if importlib.util.find_spec(name) is None]; "
        "print('Missing Python modules: ' + ', '.join(missing)) if missing else None; "
        "raise SystemExit(bool(missing))"
    )
    result = run([python, "-c", code], check=False)
    if result.returncode != 0:
        return False
    # This catches inconsistent or partially installed package dependencies.
    return run([python, "-m", "pip", "check"], check=False).returncode == 0


def ensure_environment(*, force: bool = False) -> Path:
    """Create or repair .venv and install requirements when needed."""
    if sys.version_info < (3, 10):
        raise RuntimeError(
            f"Python 3.10 or newer is required; the selected interpreter is {sys.version.split()[0]}."
        )
    if not REQUIREMENTS.is_file():
        raise FileNotFoundError(f"Could not find {REQUIREMENTS.name} in {ROOT}")

    python = venv_python()
    if VENV_DIR.exists() and (not python.exists() or not interpreter_works(python)):
        print("The existing .venv is incomplete or unusable; rebuilding it...")
        try:
            shutil.rmtree(VENV_DIR)
        except OSError as exc:
            raise RuntimeError(
                f"Could not replace the broken virtual environment at {VENV_DIR}: {exc}"
            ) from exc

    if not python.exists():
        print("Creating the local .venv environment...")
        run([sys.executable, "-m", "venv", VENV_DIR])
        python = venv_python()

    if not interpreter_works(python):
        raise RuntimeError(f"The virtual environment interpreter is not working: {python}")

    # Some minimal Python distributions create a venv without pip.
    pip_check = run([python, "-m", "pip", "--version"], check=False)
    if pip_check.returncode != 0:
        print("Installing pip into .venv...")
        run([python, "-m", "ensurepip", "--upgrade"])

    digest = requirements_digest()
    try:
        marker_matches = MARKER.is_file() and MARKER.read_text(encoding="ascii").strip() == digest
    except (OSError, UnicodeError):
        marker_matches = False
    environment_is_healthy = imports_are_available(python)

    if force or not marker_matches or not environment_is_healthy:
        print("Installing or repairing Agent Shadi dependencies from requirements.txt...")
        run([python, "-m", "pip", "install", "--disable-pip-version-check", "-r", REQUIREMENTS])
        if not imports_are_available(python):
            raise RuntimeError(
                "Dependency installation finished, but one or more required imports are still missing. "
                "Check the pip output above and your Python version."
            )
        MARKER.write_text(digest + "\n", encoding="ascii")
    else:
        print("Agent Shadi dependencies are already installed and up to date.")

    return python


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Set up or repair Agent Shadi's Python environment.")
    parser.add_argument(
        "--force",
        action="store_true",
        help="reinstall dependencies even when the environment appears up to date",
    )
    args = parser.parse_args(argv)

    try:
        python = ensure_environment(force=args.force)
    except (OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        print(f"\nSETUP FAILED: {exc}", file=sys.stderr)
        return 1

    print(f"\nSetup completed successfully. Environment: {python}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
