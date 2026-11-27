#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

export PATH="$HOME/.cargo/bin:$HOME/.local/share/ai/agy/agyb/.cargo/bin:$PATH"
export CFLAGS_wasm32_unknown_unknown="-isystem /usr/include/wasm32-wasi -D__wasi__"

echo "[1/3] Building imgopt-wasm (wasm32-unknown-unknown, release)..."
cargo build --release --target wasm32-unknown-unknown

echo "[2/3] Generating wasm-bindgen JS/TS bindings..."
wasm-bindgen target/wasm32-unknown-unknown/release/imgopt_wasm.wasm \
  --out-dir wasm \
  --target web \
  --typescript

echo "[3/3] Optimizing WASM binary with wasm-opt -Oz..."
if command -v wasm-opt >/dev/null 2>&1; then
  wasm-opt -Oz --all-features wasm/imgopt_wasm_bg.wasm -o wasm/imgopt_wasm_bg.wasm
else
  echo "Warning: wasm-opt not found, skipping post-optimization."
fi

ls -lh wasm/
