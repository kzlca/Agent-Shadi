# Development and publishing notes

This document describes how to publish the prepared Agent Shadi 1.9.0-beta.1 source after the release audit, tests, and sensitive-data checks pass. Do not publish from a detached HEAD or with unreviewed working-tree changes.

## Clone and run

```bash
git clone https://github.com/kzlca/Agent-Shadi.git
cd Agent-Shadi
chmod +x run.sh
./run.sh
```

Windows users can double-click `run_windows.bat`. macOS users can run `./run_macos.command`. Once the service starts, open http://127.0.0.1:8765.

## Contribute changes

Before committing, inspect the staged file list:

```bash
git status --short
git diff --cached --stat
python -m pytest -q
```

Never publish local `data/`, `config.json`, browser profiles, exports, logs, `.env` files, or local SQLite databases.

## Licensing

The current source distribution uses the PolyForm Noncommercial License 1.0.0. It is source-available, not OSI-approved open source. Commercial use requires separate written permission. See [LICENSE](LICENSE) and [COMMERCIAL-LICENSING.md](COMMERCIAL-LICENSING.md).

Copies distributed outside this repository or under different terms may be governed by the license that accompanied those copies. For the source in this repository, the controlling license is the PolyForm Noncommercial License 1.0.0 in [LICENSE](LICENSE). Do not assume a later license change retroactively alters permissions granted with a previous distribution; review the license supplied with the specific copy.
