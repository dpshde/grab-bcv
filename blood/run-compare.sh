#!/usr/bin/env bash
set -euo pipefail

BLOOD_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$BLOOD_DIR/.." && pwd)"
BLOOD="${BLOOD_BIN:-$HOME/.blood/bin/blood}"

if [[ ! -x "$BLOOD" ]]; then
  echo "Error: Blood compiler not found at $BLOOD (set BLOOD_BIN)." >&2
  exit 1
fi

BLOOD_VER="$("$BLOOD" --version 2>/dev/null || echo "unknown")"

echo "==============================================================================="
echo " GRAB-BCV — Blood ($BLOOD_VER) vs TypeScript Zero-Drift Gate & Shootout"
echo "==============================================================================="

echo ""
echo "[1/5] Version & table lockstep + Blood check, lint, unit tests & VM property fuzz..."
(cd "$ROOT" && \
  node blood/scripts/gen-tables.mjs --check && \
  "$BLOOD" check && \
  "$BLOOD" lint && \
  "$BLOOD" test && \
  "$BLOOD" test -k 'prop:' --fuzz 200 --engine vm)

echo ""
echo "[2/5] Compiling Native ARM64 CLIs, C staticlib + header, and 0-import WASM..."
mkdir -p "$BLOOD_DIR/build"
(cd "$ROOT" && \
  "$BLOOD" build grab_bcv_cabi.main --release --opt 3 --lto full -o blood/build/grab_bcv && \
  "$BLOOD" build grab_bcv_cabi.main --release --opt z --lto full -o blood/build/grab_bcv_optz && \
  "$BLOOD" build grab_bcv_cabi --release --opt 3 --emit staticlib --emit-header blood/build/grab_bcv.h -o blood/build/libgrab_bcv.a && \
  "$BLOOD" build grab_bcv_cabi --release --opt 3 --lto thin --target wasm32-unknown-unknown --emit cdylib -o blood/build/grab_bcv.wasm && \
  "$BLOOD" build grab_bcv_cabi --release --opt z --lto thin --target wasm32-unknown-unknown --emit cdylib -o blood/build/grab_bcv_optz.wasm)

if command -v wasm-opt >/dev/null 2>&1; then
  wasm-opt -Oz --all-features "$BLOOD_DIR/build/grab_bcv_optz.wasm" -o "$BLOOD_DIR/build/grab_bcv_optz_oz.wasm"
fi

echo ""
echo "[3/5] Running exhaustive TypeScript vs Blood parity harness (~109,000 assertions)..."
(cd "$ROOT" && node blood/harness/verify-parity.mjs --exhaustive)

echo ""
echo "[4/5] Running Blood statistical microbenchmarks (blood bench)..."
(cd "$ROOT" && "$BLOOD" bench)

echo ""
echo "[5/5] Running ABBA-interleaved TypeScript vs Blood WASM & Native benchmarks..."
(cd "$ROOT" && node blood/harness/bench-compare.mjs)
if command -v bun >/dev/null 2>&1; then
  (cd "$ROOT" && bun blood/harness/bench-compare.mjs)
fi
