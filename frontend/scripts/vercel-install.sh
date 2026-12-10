#!/usr/bin/env bash
# Install step for Vercel (Root Directory: frontend). Vercel has no `just` or
# Aiken, and blueprint/plutus.json is a build artifact that isn't committed,
# so this does what `just build-on-chain` and `just build-off-chain` would:
#   1. install the pinned Aiken, if it's missing
#   2. compile the validators into ../blueprint/plutus.json
#   3. build the SDK package (../off-chain/dist, blueprint bundled in)
#   4. install the site's dependencies
# The build step (`npm run build`) then bundles the site.
set -euo pipefail

AIKEN_VERSION="v1.1.24"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

if ! command -v aiken >/dev/null 2>&1 || ! aiken --version | grep -q "${AIKEN_VERSION#v}"; then
  echo "▶ installing Aiken $AIKEN_VERSION"
  dir="$HOME/.aiken-ci/$AIKEN_VERSION"
  mkdir -p "$dir"
  curl -fsSL "https://github.com/aiken-lang/aiken/releases/download/$AIKEN_VERSION/aiken-x86_64-unknown-linux-musl.tar.gz" \
    | tar -xz -C "$dir"
  export PATH="$(dirname "$(find "$dir" -name aiken -type f | head -1)"):$PATH"
fi
aiken --version

echo "▶ on-chain: compiling the validators"
(cd "$ROOT/on-chain" && aiken build && cp -f plutus.json "$ROOT/blueprint/plutus.json")

echo "▶ off-chain: building the SDK"
(cd "$ROOT/off-chain" && npm ci --no-audit --no-fund --loglevel=error && npm run build)

echo "▶ frontend: installing"
(cd "$HERE" && npm ci --no-audit --no-fund --loglevel=error)
