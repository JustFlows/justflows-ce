#!/usr/bin/env bash
# Create distributable zip of the full Justflows repo.
# Output: ../justflows.zip

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(cd "$ROOT/.." && pwd)/justflows.zip"
NAME="$(basename "$ROOT")"

echo "==> Building production artifacts…"
cd "$ROOT"
# The SDK first: @justflows/blocks and the packages after it import its build.
pnpm --filter @justflows/sdk build
pnpm --filter @justflows/blocks build
pnpm --filter @justflows/core build
pnpm --filter @justflows/cache build
pnpm --filter @justflows/installer build
pnpm --filter @justflows/check build
pnpm --filter @justflows/plugin-api build
pnpm --filter @justflows/content build
pnpm --filter @justflows/jobs build
pnpm --filter @justflows/media build
# The admin imports the bridge's build (since the admin redesign).
pnpm --filter @justflows/admin-bridge build
pnpm --filter @justflows/server build
node "$ROOT/scripts/bundle-server.js"

echo "==> Preparing npm-compatible package manifests…"
node "$ROOT/scripts/prepare-hosting.js"

echo "==> Generating npm lockfile for shared hosting…"
# Hide a local pnpm tree so npm 12 arborist does not walk node_modules/.pnpm
# ("Cannot read properties of null (reading 'matches')"). On extract, hosting
# runs `npm run install:all`, which moves a pnpm tree aside before npm install.
#
# --prefer-offline/--no-audit/--no-fund keep this to ~2s: without them npm 12
# re-resolves the whole tree against the registry and runs an audit round-trip
# on every run, which can stall for minutes. Cache misses still hit the network.
PNPM_HIDDEN=""
restore_pnpm_node_modules() {
  if [ -n "$PNPM_HIDDEN" ] && [ -d "$PNPM_HIDDEN" ]; then
    rm -rf "$ROOT/node_modules"
    mv "$PNPM_HIDDEN" "$ROOT/node_modules"
    PNPM_HIDDEN=""
  fi
}
remove_core_manifest() {
  rm -f "$ROOT/core-integrity.json"
}
trap 'restore_pnpm_node_modules; remove_core_manifest; node "$ROOT/scripts/restore-hosting.js" 2>/dev/null || true' EXIT
if [ -d "$ROOT/node_modules/.pnpm" ]; then
  PNPM_HIDDEN="$ROOT/node_modules.pnpm-hidden"
  mv "$ROOT/node_modules" "$PNPM_HIDDEN"
fi
if ! npm install --omit=dev --ignore-scripts --package-lock-only \
  --prefer-offline --no-audit --no-fund; then
  echo "    (skipping lockfile — npm arborist failed; zip will still work)"
  rm -f "$ROOT/package-lock.json"
fi
# npm can list sharp's linux/mac/windows binaries as names only. Pin and
# re-lock any that have no package entry, or the server install skips them
# and the process cannot boot after restart.
node "$ROOT/scripts/lock-sharp-platforms.js"
restore_pnpm_node_modules

echo "==> Generating SBOM…"
if [ -f "$ROOT/package-lock.json" ]; then
  node "$ROOT/scripts/generate-sbom.mjs" "$ROOT/sbom.cdx.json"
  node "$ROOT/scripts/verify-sbom.mjs" "$ROOT/sbom.cdx.json"
else
  echo "ERROR: no package-lock.json, so this archive cannot carry an SBOM." >&2
  exit 1
fi

# The signed per-file manifest has to be inside the zip. An update copies it
# with the rest of the core and can then check those files. The same release
# key signs the zip. Themes, plugins, and CSS providers are not in the
# manifest: an update leaves those directories in place.
if [ -n "${JUSTFLOWS_CORE_RELEASE_KEY_FILE:-}" ] || [ -n "${JUSTFLOWS_CORE_RELEASE_KEY:-}" ]; then
  echo "==> Writing signed core file manifest…"
  node "$ROOT/scripts/verify-core-integrity.mjs" write-official --root "$ROOT"
else
  echo "==> No core file manifest: set JUSTFLOWS_CORE_RELEASE_KEY_FILE to include one."
fi

echo "==> Creating $OUT …"
echo "    (includes LICENSE, LICENSING.md, licenses/GPL-2.0.txt)"
rm -f "$OUT"

# The zip holds what git tracks plus the release build output, never the rest
# of the checkout: see scripts/zip-file-list.mjs for the rules.
if [ "${NESTED:-0}" = "1" ]; then
  echo "    (nested layout: $NAME/ wrapper — bootstrap for older Updates installs)"
  ZIP_BASE="$(dirname "$ROOT")"
  ZIP_PREFIX="$NAME/"
else
  ZIP_BASE="$ROOT"
  ZIP_PREFIX=""
fi
ZIP_LIST="$(mktemp)"
node "$ROOT/scripts/zip-file-list.mjs" --prefix "$ZIP_PREFIX" > "$ZIP_LIST"
(cd "$ZIP_BASE" && zip -q "$OUT" -@ < "$ZIP_LIST")
echo "    ($(grep -cv '/$' "$ZIP_LIST") files)"
rm -f "$ZIP_LIST"

if [ "${INCLUDE_NODE_MODULES:-0}" = "1" ]; then
  echo "    (including production node_modules for Plesk/cPanel)"
  while IFS= read -r dir; do
    (cd "$ZIP_BASE" && zip -qr "$OUT" "$ZIP_PREFIX$dir" -x "*/.cache/*" -x "*.log")
  done < <(node "$ROOT/scripts/zip-file-list.mjs" --node-modules)
fi

echo "==> Restoring dev package manifests…"
node "$ROOT/scripts/restore-hosting.js" 2>/dev/null || true

echo "==> Writing checksums…"
OUT_DIR="$(cd "$(dirname "$OUT")" && pwd)"
OUT_NAME="$(basename "$OUT")"
(
  cd "$OUT_DIR"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$OUT_NAME" > "$OUT_NAME.sha256"
  else
    sha256sum "$OUT_NAME" > "$OUT_NAME.sha256"
  fi
)
# Sites refuse a core update without a valid release signature, so a public
# release needs justflows.zip.sig next to the zip. See SECURITY.md.
if [ -n "${JUSTFLOWS_CORE_RELEASE_KEY_FILE:-}" ] || [ -n "${JUSTFLOWS_CORE_RELEASE_KEY:-}" ]; then
  echo "==> Signing release…"
  node "$ROOT/scripts/sign-core-release.mjs" "$OUT_DIR/$OUT_NAME"
else
  echo "==> Not signing: set JUSTFLOWS_CORE_RELEASE_KEY_FILE to sign a public release."
fi
# The SBOM is inside the zip; publish it beside the release too, so an operator
# can answer "does this contain the package in today's advisory?" without
# downloading and unpacking the archive first.
if [ -f "$ROOT/sbom.cdx.json" ]; then
  cp "$ROOT/sbom.cdx.json" "$OUT_DIR/$OUT_NAME.sbom.cdx.json"
  rm -f "$ROOT/sbom.cdx.json"
fi

SIZE=$(du -h "$OUT" | cut -f1)
echo ""
echo "✓ $OUT ($SIZE)"
echo "  $(cat "$OUT_DIR/$OUT_NAME.sha256")"
echo "  SBOM: $OUT_NAME.sbom.cdx.json"
echo ""
echo "On server (Plesk / cPanel):"
echo "  1. Extract zip into application root"
echo "  2. Plesk Node.js → Startup file: server.js → Restart App"
echo "  3. Open your domain in a browser (no terminal)"
