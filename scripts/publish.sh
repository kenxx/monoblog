#!/usr/bin/env bash
# 兼容旧调用入口；发布只执行预先编译的 Rust 发布器，不安装依赖或编译代码。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PUBLISHER="${PUBLISH_BIN:-}"
if [ -z "$PUBLISHER" ]; then
  for candidate in "$ROOT/target/release/monoblog-publish" "$ROOT/target/debug/monoblog-publish"; do
    if [ -x "$candidate" ]; then PUBLISHER="$candidate"; break; fi
  done
fi
if [ -z "$PUBLISHER" ]; then PUBLISHER="$(command -v monoblog-publish || true)"; fi
if [ -z "$PUBLISHER" ]; then
  echo "ERROR: monoblog-publish not found; compile/deploy it first or set PUBLISH_BIN" >&2
  exit 1
fi
export MONOBLOG_WEB_DIR="${MONOBLOG_WEB_DIR:-$ROOT/web}"
exec "$PUBLISHER" "$@"
