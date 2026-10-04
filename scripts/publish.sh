#!/usr/bin/env bash
# monoblog 发布流水线（计划书 7.4 发布清单）：
#   1. monoblog-export 导出内容 JSON（--db 优先用 MONOBLOG_DB）
#   2. web 前台构建（npm run build）
#   3. 同步 web/dist 到 S3（SYNC_CMD 优先，否则 S3_BUCKET，未配则 SKIP）
#   4. PURGE_CMD（可选，CDN 刷新钩子，未设跳过）
# 最后输出 PAGES=n（dist 下 html 文件数）与 WARNINGS=n（构建日志 warning 计数），
# 供 /api/admin/build 解析并写入构建记录。
#
# 环境变量：
#   MONOBLOG_DB   传给 monoblog-export --db（不设则用 export 自己的默认逻辑）
#   SYNC_CMD      自定义同步命令（优先于 aws s3 sync）
#   S3_BUCKET     aws s3 sync 的目标桶（site/ 前缀）
#   PURGE_CMD     CDN 刷新命令（可选）

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

BUILD_LOG="$(mktemp)"
trap 'rm -f "$BUILD_LOG"' EXIT

# 定位 monoblog-export：优先仓库内 target/debug|release，其次 PATH。
EXPORT_BIN="$(command -v monoblog-export || true)"
for cand in "$ROOT/target/debug/monoblog-export" "$ROOT/target/release/monoblog-export"; do
  if [ -z "$EXPORT_BIN" ] && [ -x "$cand" ]; then EXPORT_BIN="$cand"; fi
done
if [ -z "$EXPORT_BIN" ]; then
  echo "ERROR: monoblog-export not found (run cargo build first, or put it on PATH)" | tee -a "$BUILD_LOG"
  exit 1
fi

# npm run build 内部会调 cargo run；API 触发时 PATH 可能没有 cargo，补上常见位置。
if ! command -v cargo >/dev/null 2>&1 && [ -x "$HOME/.cargo/bin/cargo" ]; then
  export PATH="$HOME/.cargo/bin:$PATH"
fi

echo "==> step 1: export content"
if [ -n "${MONOBLOG_DB:-}" ]; then
  echo "using MONOBLOG_DB=$MONOBLOG_DB"
  "$EXPORT_BIN" --db "$MONOBLOG_DB" --out web/src/content/content.json 2>&1 | tee -a "$BUILD_LOG"
else
  "$EXPORT_BIN" --out web/src/content/content.json 2>&1 | tee -a "$BUILD_LOG"
fi

echo "==> step 2: build web"
if [ ! -d web ]; then
  echo "ERROR: web/ directory not found" | tee -a "$BUILD_LOG"
  exit 1
fi
(
  cd web
  if [ ! -d node_modules ]; then
    echo "node_modules missing, running npm install..." | tee -a "$BUILD_LOG"
    npm install 2>&1 | tee -a "$BUILD_LOG"
  fi
  npm run build 2>&1 | tee -a "$BUILD_LOG"
)

echo "==> step 3: sync to S3"
if [ -n "${SYNC_CMD:-}" ]; then
  echo "using SYNC_CMD" | tee -a "$BUILD_LOG"
  bash -c "$SYNC_CMD" 2>&1 | tee -a "$BUILD_LOG"
elif [ -n "${S3_BUCKET:-}" ]; then
  aws s3 sync web/dist "s3://$S3_BUCKET/site/" --delete 2>&1 | tee -a "$BUILD_LOG"
else
  echo "SKIP: neither SYNC_CMD nor S3_BUCKET is set; static files stay in web/dist" | tee -a "$BUILD_LOG"
fi

echo "==> step 4: purge CDN (optional)"
if [ -n "${PURGE_CMD:-}" ]; then
  bash -c "$PURGE_CMD" 2>&1 | tee -a "$BUILD_LOG"
else
  echo "SKIP: PURGE_CMD not set" | tee -a "$BUILD_LOG"
fi

PAGES="$(find web/dist -name '*.html' 2>/dev/null | wc -l | tr -d ' ')"
WARNINGS="$(grep -ci 'warning' "$BUILD_LOG" || true)"
echo "PAGES=$PAGES"
echo "WARNINGS=$WARNINGS"
echo "publish done."
