#!/usr/bin/env bash
# ─── Boundary.IQ Launcher ────────────────────────────────────────────────────
# Usage:  bash start.sh
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$DIR/scripts/start.sh" "$@"
