#!/usr/bin/env bash
# Boxedwine's headless worker engine: the pinned Boxedwine commit with the
# host-exec patch, built by `make headless` with emsdk 5.0.7. Stages
# engine/boxedwine.{js,wasm} and the GPL corresponding source in source/.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe boxedwine
field() { node "$ROOT/scripts/read-recipe.mjs" boxedwine --field "$1"; }

COMMIT="$(field source.commit)"
EMSDK_VERSION="$(field toolchain.emsdk)"
EMSDK_RELEASE="$(field toolchain.emsdk_release)"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) em_url="linux/$EMSDK_RELEASE/wasm-binaries.tar.xz"; host=linux_x64; cache="${XDG_CACHE_HOME:-$HOME/.cache}" ;;
  Darwin-arm64) em_url="mac/$EMSDK_RELEASE/wasm-binaries-arm64.tar.xz"; host=macos_arm64; cache="${XDG_CACHE_HOME:-$HOME/Library/Caches}" ;;
  *) echo "homescoop: no boxedwine emsdk pin for $(uname -sm)" >&2; exit 1 ;;
esac
EM_SHA="$(field "toolchain.emsdk_sha256_$host")"

# The emsdk lives outside WORK, so the ports it compiles on first use (SDL2,
# zlib) and their cache are the same for host-build and rebuild.
EMSDK_DIR="${HOMESCOOP_BOXEDWINE_EMSDK:-$cache/homescoop-emsdk/$EMSDK_VERSION-${EM_SHA:0:8}}"
if [[ "$(cat "$EMSDK_DIR/.homescoop-emsdk" 2>/dev/null)" != "$EM_SHA" ]]; then
  mkdir -p "$(dirname "$EMSDK_DIR")"
  tmp="$(mktemp -d "$(dirname "$EMSDK_DIR")/.tmp.XXXXXX")"
  homescoop_fetch "https://storage.googleapis.com/webassembly/emscripten-releases-builds/$em_url" "$EM_SHA" "$tmp/wasm-binaries.tar.xz"
  mkdir -p "$tmp/install"
  tar -xf "$tmp/wasm-binaries.tar.xz" --strip-components=1 -C "$tmp/install"
  rm -f "$tmp/wasm-binaries.tar.xz"
  rm -rf "$EMSDK_DIR"
  mv "$tmp" "$EMSDK_DIR"
  printf '%s' "$EM_SHA" >"$EMSDK_DIR/.homescoop-emsdk"
fi
INSTALL="$EMSDK_DIR/install"
python3 - "$INSTALL/emscripten/tools/ports/__init__.py" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
for name in ('ports_dir', 'contrib_dir'):
    old, new = f'for filename in os.listdir({name}):', f'for filename in sorted(os.listdir({name})):'
    if text.count(new) == 1:
        continue
    if text.count(old) != 1:
        sys.exit(f'homescoop: {path} does not list {name} as expected')
    text = text.replace(old, new)
if text != open(path).read():
    open(path, 'w').write(text)
PY
printf "EMSCRIPTEN_ROOT = '%s'\nLLVM_ROOT = '%s'\nBINARYEN_ROOT = '%s'\nNODE_JS = '%s'\n" \
  "$INSTALL/emscripten" "$INSTALL/bin" "$INSTALL" "$(node -p process.execPath)" >"$EMSDK_DIR/.emscripten"
export EMSDK="$EMSDK_DIR" EM_CONFIG="$EMSDK_DIR/.emscripten"
export PATH="$INSTALL/emscripten:$INSTALL/bin:$PATH"
got="$("$INSTALL/emscripten/emcc" -dumpversion | sed "s/-git$//")"
[[ "$got" == "$EMSDK_VERSION" ]] || { echo "homescoop: emsdk is $got, want $EMSDK_VERSION" >&2; exit 1; }

TGZ="$WORK/boxedwine-$COMMIT.tar.gz"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TGZ"
SRC="$WORK/boxedwine-$COMMIT"
rm -rf "$SRC"
mkdir -p "$SRC"
tar -xzf "$TGZ" -C "$SRC" --strip-components=1
UPSTREAM="$WORK/boxedwine-$COMMIT-upstream"
rm -rf "$UPSTREAM"
cp -R "$SRC" "$UPSTREAM"
homescoop_apply_patches "$SRC"

REAL_SRC="$(cd "$SRC" && pwd -P)"
REAL_INSTALL="$(cd "$INSTALL" && pwd -P)"
for map in "$REAL_SRC=/boxedwine" "$SRC=/boxedwine" "$REAL_INSTALL=/emsdk" "$INSTALL=/emsdk"; do
  EMCC_CFLAGS="${EMCC_CFLAGS:+$EMCC_CFLAGS }-ffile-prefix-map=$map"
done
export EMCC_CFLAGS
export SOURCE_DATE_EPOCH="$(field source.source_date_epoch)"
JOBS="${HOMESCOOP_JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}"
echo "== boxedwine: make headless (emsdk $EMSDK_VERSION, -j$JOBS)"
"${MAKE:-make}" -C "$SRC/project/emscripten" headless make_jobs="$JOBS"

OUT="$SRC/project/emscripten/Build/Headless"
DEST="$HOMESCOOP_PKG/package"
rm -rf "$DEST/engine" "$DEST/source" "$DEST/patches"
mkdir -p "$DEST/engine" "$DEST/source" "$DEST/patches"
cp "$OUT/boxedwine.js" "$OUT/boxedwine.wasm" "$DEST/engine/"
chmod 644 "$DEST/engine/"*
for sym in boxedwine_host_spawn boxedwine_host_input boxedwine_host_end_input boxedwine_host_kill boxedwine_host_write; do
  grep -q "_$sym" "$DEST/engine/boxedwine.js" || { echo "homescoop: boxedwine.js does not export _$sym" >&2; exit 1; }
done
grep -q 'WORKERFS' "$DEST/engine/boxedwine.js" || { echo "homescoop: boxedwine.js has no WORKERFS" >&2; exit 1; }

node "$ROOT/scripts/gate.mjs" musl-qsort -- node "$ROOT/scripts/musl-qsort.mjs" "$DEST/engine/boxedwine.wasm"

echo "== boxedwine: corresponding source"
python3 - "$UPSTREAM" "$DEST/source/boxedwine-$COMMIT.tar.xz" "boxedwine-$COMMIT" "$SOURCE_DATE_EPOCH" <<'PY'
import lzma, os, sys, tarfile
src, out, prefix, mtime = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
paths = []
for d, dirs, files in os.walk(src):
    dirs.sort()
    for n in dirs + sorted(files):
        paths.append(os.path.join(d, n))
paths.sort(key=lambda p: os.path.relpath(p, src).split(os.sep))
def entry(path):
    rel = os.path.relpath(path, src).replace(os.sep, '/')
    info = tarfile.TarInfo(f'{prefix}/{rel}')
    info.mtime, info.uid, info.gid, info.uname, info.gname = mtime, 0, 0, '', ''
    if os.path.islink(path):
        info.type, info.linkname, info.mode = tarfile.SYMTYPE, os.readlink(path), 0o777
        return info, None
    if os.path.isdir(path):
        info.type, info.mode = tarfile.DIRTYPE, 0o755
        return info, None
    info.size = os.path.getsize(path)
    info.mode = 0o755 if os.access(path, os.X_OK) else 0o644
    return info, path
with lzma.open(out, 'wb', preset=9) as xz, tarfile.open(fileobj=xz, mode='w', format=tarfile.PAX_FORMAT) as tar:
    for path in paths:
        info, data = entry(path)
        if data is None:
            tar.addfile(info)
        else:
            with open(data, 'rb') as f:
                tar.addfile(info, f)
PY
cp "$HOMESCOOP_PKG"/*.patch "$DEST/patches/"
chmod 644 "$DEST/patches/"*
cp "$HOMESCOOP_PKG/build.sh" "$DEST/source/"
node -e '
const [commit, tree, epoch, emsdk, release, linux, mac] = process.argv.slice(1);
const pins = { repository: "https://github.com/danoon2/Boxedwine", commit, tree, source_date_epoch: Number(epoch), make: "make -C project/emscripten headless", emsdk: { version: emsdk, release, sha256: { "linux-x86_64": linux, "darwin-arm64": mac } } };
process.stdout.write(JSON.stringify(pins, null, 2) + "\n");
' "$COMMIT" "$(field source.tree)" "$SOURCE_DATE_EPOCH" "$EMSDK_VERSION" "$EMSDK_RELEASE" \
  "$(field toolchain.emsdk_sha256_linux_x64)" "$(field toolchain.emsdk_sha256_macos_arm64)" >"$DEST/source/pins.json"
chmod 644 "$DEST/source/"*

cp "$UPSTREAM/license.txt" "$DEST/LICENSE"
homescoop_notices_begin "engine/boxedwine.wasm is Boxedwine (GPL-2.0-or-later, LICENSE), which compiles in the following from its own tree (lib/), and links Emscripten's runtime and its SDL2 and zlib ports."
homescoop_notice "zlib and its contrib/minizip (lib/zlib, and the Emscripten zlib port)" "$UPSTREAM/lib/zlib/README" -
homescoop_notice "Berkeley SoftFloat 3 (lib/softfloat)" "$UPSTREAM/lib/softfloat/COPYING.txt" -
homescoop_notice "SIMDe (lib/simde)" "$UPSTREAM/lib/simde/COPYING" -
homescoop_notice "libudfread (lib/libudfread)" "$UPSTREAM/lib/libudfread/COPYING" -
homescoop_notice "SDL2 (Emscripten port)" "$(find "$INSTALL/emscripten/cache/ports/sdl2" -maxdepth 2 -name LICENSE.txt | head -1)" -
sed -n '1,/^ \*\/$/p' "$SRC/lib/musl/qsort.c" >"$WORK/musl-qsort-license.txt"
homescoop_notice "qsort() from musl (lib/musl/qsort.c, added by 0003-current-qsort.patch)" "$WORK/musl-qsort-license.txt" -
homescoop_notice_emscripten
{
  printf '\n## Modifications to Boxedwine (GPL-2.0-or-later)\n\n'
  printf 'engine/ is Boxedwine %s with these patches, applied in this order. They, the\n' "$COMMIT"
  printf 'patches are in patches/, the unmodified tree and the build script in source/.\n\n'
  for p in "$HOMESCOOP_PKG"/*.patch; do
    files="$(grep -E '^\+\+\+ b/' "$p" | sed 's|^+++ b/||; s|[[:space:]].*||' | sort -u | paste -sd ',' - | sed 's/,/, /g')"
    printf -- '- `%s`: %s\n' "$(basename "$p")" "$files"
  done
} >>"$HOMESCOOP_NOTICES"
homescoop_assert_no_package_links "$DEST"
echo "== boxedwine: $(wc -c <"$DEST/engine/boxedwine.wasm" | tr -d ' ') bytes of wasm, source $(wc -c <"$DEST/source/boxedwine-$COMMIT.tar.xz" | tr -d ' ') bytes"
