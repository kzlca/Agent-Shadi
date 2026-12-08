#!/bin/bash
cd "$(dirname "$0")"
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8
chmod +x ./run.sh ./setup.sh
exec ./run.sh
