#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: musl-regcomp.sh build <out.o> | check <linked.wasm>" >&2
  exit 2
}

[[ $# == 2 && -n "$2" ]] || usage

case "$1" in
  build)
    patch_file="$(cd "$(dirname "$0")" && pwd)/musl-patches/regcomp.patch"
    emcc="$(command -v emcc)" || { echo "musl-regcomp: no emcc on PATH" >&2; exit 1; }
    lib="$(cd "$(dirname "$emcc")" && pwd)/system/lib"
    mkdir -p "$(dirname "$2")"
    out="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
    rm -f "$out"
    src="$(mktemp -d)"
    trap 'rm -rf "$src"' EXIT
    cp "$lib/libc/musl/src/regex/regcomp.c" "$lib/libc/musl/src/regex/tre.h" "$src/"
    cd "$src"
    if ! patch -p5 -F0 -N -f <"$patch_file" >&2; then
      echo "musl-regcomp: regcomp.patch does not apply to $lib/libc/musl/src/regex/regcomp.c" >&2
      exit 1
    fi
    cmp tre.h "$lib/libc/musl/src/regex/tre.h"
    emcc -Os -fno-inline-functions -fno-builtin -std=c99 -D_XOPEN_SOURCE=700 \
      -I"$lib/libc/musl/src/internal" -I"$lib/libc/musl/src/include" -I"$lib/libc/musl/include" \
      -I"$lib/libc" -I"$lib/pthread" -c regcomp.c -o "$out"
    echo "== musl-regcomp: $out"
    ;;
  check)
    node -e '
      const bytes = require("fs").readFileSync(process.argv[1]);
      const count = (hex) => {
        const want = Buffer.from(hex, "hex");
        let n = 0;
        for (let at = bytes.indexOf(want); at >= 0; at = bytes.indexOf(want, at + 1)) n++;
        return n;
      };
      const current = count("42808480808080c03e");
      const old = count("42808480808080e807");
      const line = `${process.argv[1]}: musl current regcomp ${current} time(s), want 1; Emscripten libc regcomp ${old} time(s), want 0`;
      if (current !== 1 || old !== 0) {
        console.error(`musl-regcomp: FAIL ${line}`);
        process.exit(1);
      }
      console.log(`musl-regcomp: PASS ${line}`);
    ' "$2"
    ;;
  *) usage ;;
esac
