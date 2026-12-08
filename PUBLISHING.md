# Development and publishing notes

This document describes how to publish the prepared Agent Shadi 2.0.0-beta.1 source after the release audit, tests, visual acceptance, remote transport checks, and sensitive-data checks pass. This major pre-release introduces a new standalone browser Review Studio and a new single-request Remote Compute contract. Do not publish from a detached HEAD or with unreviewed working-tree changes.

## Clone and run

```bash
git clone https://github.com/kzlca/Agent-Shadi.git
cd Agent-Shadi
chmod +x run.sh
./run.sh
```

Windows users can double-click `run_windows.bat`. macOS users can run `./run_macos.command`. All platform launchers call the shared bootstrap and repair `.venv` when needed. The setup can also be run without starting the server: `./setup.sh` on Linux/macOS or `setup_windows.bat` on Windows. Once the service starts, open http://127.0.0.1:8765. The launcher window is the service log, not a terminal review client. The Review Studio entry opens `/review-studio` in a separate browser window; allow local pop-ups.

## Contribute changes

Before committing, inspect the staged file list:

```bash
git status --short
git diff --cached --stat
python -m pytest -q
```

Before publishing, confirm the platform bootstrap workflow passes on Windows, Linux, and macOS, then complete the following application acceptance checks on supported targets:
- Open Review Studio as a separate full-viewport window on Linux and Windows; test long messages without nested scroll traps, mixed Persian/Arabic RTL and English LTR, field edits, source provenance, queue filters, prefetch, Undo, and keyboard shortcuts while inputs are focused.
- Test Live Auto-extract on initial load and after approve/reject auto-advance, then test manual retry and manually controlled advance.
- Connect a client to a separately hosted Worker over the intended tunnel. Confirm one `POST /jobs/complete` per live-reviewed message, no per-message Worker `/session`, status GET, SSE, or progress poll, and a complete result after processing. Measure the actual tunnel provider usage and confirm long-response timeout behavior.
- Test a host/client version mismatch and confirm the unsupported endpoint produces a recoverable update message.
- Confirm `app/automation/collector_runner.py` retains the Windows UTF-8 stdout/stderr and child-process environment behavior.

Never publish local `data/`, `config.json`, browser profiles, exports, logs, `.env` files, or local SQLite databases.

## Licensing

The current source distribution uses the PolyForm Noncommercial License 1.0.0. It is source-available, not OSI-approved open source. Commercial use requires separate written permission. See [LICENSE](LICENSE) and [COMMERCIAL-LICENSING.md](COMMERCIAL-LICENSING.md).

Copies distributed outside this repository or under different terms may be governed by the license that accompanied those copies. For the source in this repository, the controlling license is the PolyForm Noncommercial License 1.0.0 in [LICENSE](LICENSE). Do not assume a later license change retroactively alters permissions granted with a previous distribution; review the license supplied with the specific copy.
