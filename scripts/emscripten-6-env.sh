#!/usr/bin/env bash
if [[ "${BASH_SOURCE[0]}" == "$0" || $# != 2 || -z "$1" || -z "$2" ]]; then
  echo "usage: source scripts/emscripten-6-env.sh <package> <tree dir>" >&2
  exit 2
fi
em6_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
em6_exports="$(bash "$em6_root/scripts/emscripten-tree.sh" "$2")" || exit 1
eval "$em6_exports"
for em6_patch in "$em6_root/packages/wasm-emscripten/package-patches/0014-libfs-symloop.patch" "$em6_root"/scripts/emscripten-6-patches/*.patch; do
  patch -d "$EMSCRIPTEN_TREE" -p1 --batch --no-backup-if-mismatch -s <"$em6_patch" || {
    echo "$1-toolchain: FAIL $(basename "$em6_patch") does not apply to $EMSCRIPTEN_TREE" >&2
    exit 1
  }
done
if find "$EMSCRIPTEN_TREE" -name '*.rej' -o -name '*.orig' | grep -q .; then
  echo "$1-toolchain: FAIL patch leftovers in $EMSCRIPTEN_TREE" >&2
  exit 1
fi
export EM_CONFIG="$EMSCRIPTEN_TREE_CONFIG"
unset EM_CACHE
export HOMESCOOP_EMSCRIPTEN_6=1
export ac_cv_host=wasm32-unknown-emscripten
export PATH="$EMSCRIPTEN_TREE:$PATH"
for em6_tool in emcc em++ emar emconfigure emmake emcmake; do
  [[ "$(command -v "$em6_tool")" == "$EMSCRIPTEN_TREE/$em6_tool" ]] || {
    echo "$1-toolchain: FAIL $em6_tool is $(command -v "$em6_tool"), not $EMSCRIPTEN_TREE/$em6_tool" >&2
    exit 1
  }
done
em6_version="$(emcc -dumpversion)"
[[ "$em6_version" == 6.0.9* ]] || {
  echo "$1-toolchain: FAIL emcc -dumpversion is $em6_version, not 6.0.9" >&2
  exit 1
}
echo "$1-toolchain: PASS emscripten $em6_version on $("$EMSDK_RELEASE_LLVM/clang" --version | head -1)"
unset em6_root em6_exports em6_patch em6_tool em6_version
