#!/usr/bin/env bash
set -euo pipefail

target=${1:?target required}
source_sha=${2:?source SHA required}
case "$(uname -m):$target" in
  x86_64:x86_64-unknown-linux-gnu|aarch64:aarch64-unknown-linux-gnu) ;;
  *) echo "Runner does not match release architecture" >&2; exit 1 ;;
esac
test "$(git rev-parse HEAD)" = "$source_sha"
version="$(node -p "require('./package.json').version")"
name="monoblog-v$version-$target"
root="$(pwd)"
temp="$(mktemp -d)"
trap 'rm -rf -- "$temp"' EXIT
stage="$temp/stage/$name"
mkdir -p "$stage/bin" "$stage/web" "$root/dist"

cargo build --workspace --release --locked --target "$target"
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
for bin in monoblog-api monoblog-export monoblog-publish; do
  install -m 755 "target/$target/release/$bin" "$stage/bin/$bin"
done
cp -a web/build web/dist-admin web/dist-ai web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml "$stage/web/"
# Install only production dependencies in the staged deployment, never at runtime.
pnpm --dir "$stage/web" install --prod --frozen-lockfile --config.enable-global-virtual-store=false
cp README.md OPERATIONS.md "$stage/"
printf '%s\n' "$source_sha" > "$stage/SOURCE_COMMIT"
tar -C "$temp/stage" -czf "$root/dist/$name.tar.gz" "$name"
(cd dist && sha256sum "$name.tar.gz" > "$name.tar.gz.sha256" && sha256sum -c "$name.tar.gz.sha256")

# Verify the product users will actually untar, including the relocated Node
# production dependency tree. Tests and scratch deployment are not archived.
mkdir "$temp/verify"
tar -C "$temp/verify" -xzf "$root/dist/$name.tar.gz"
extracted="$temp/verify/$name"
test "$(cat "$extracted/SOURCE_COMMIT")" = "$source_sha"
# Every archived symlink must resolve within the relocated archive, not the
# runner cache or the original staging tree. Broken symlinks are errors.
while IFS= read -r -d '' link; do
  resolved="$(realpath -e -- "$link")"
  case "$resolved" in
    "$extracted"|"$extracted"/*) ;;
    *) echo "Archive symlink escapes deployment: $link -> $resolved" >&2; exit 1 ;;
  esac
done < <(find "$extracted" -type l -print0)
cp -a scripts "$extracted/"
mkdir "$extracted/target"
ln -s ../bin "$extracted/target/debug"
(cd "$extracted" && node scripts/smoke-test.mjs --skip-code-build)
