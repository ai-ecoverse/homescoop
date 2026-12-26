#!/usr/bin/env bash
# Boxedwine's headless worker engine: the pinned Boxedwine commit with the
# host-exec patch and zlib's own release, built by `make headless` with
# Emscripten 6.0.9. Stages engine/boxedwine.{js,wasm} and the GPL
# corresponding source in source/.
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe boxedwine
field() { node "$ROOT/scripts/read-recipe.mjs" boxedwine --field "$1"; }

COMMIT="$(field source.commit)"
source "$ROOT/scripts/emscripten-6-env.sh" boxedwine "$WORK/boxedwine-em"
export SLICC_EMCC_PLAIN=1
python3 - "$EMSCRIPTEN_TREE/tools/ports/__init__.py" <<'PY'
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

ZLIB_VERSION="$(field sources.zlib.version)"
ZLIB_TGZ="$WORK/zlib-$ZLIB_VERSION.tar.gz"
homescoop_fetch "$(field sources.zlib.url | sed "s/{{version}}/$ZLIB_VERSION/g")" "$(field sources.zlib.sha256)" "$ZLIB_TGZ"
TGZ="$WORK/boxedwine-$COMMIT.tar.gz"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$TGZ"
SRC="$WORK/boxedwine-$COMMIT"
rm -rf "$SRC"
mkdir -p "$SRC"
tar -xzf "$TGZ" -C "$SRC" --strip-components=1
UPSTREAM="$WORK/boxedwine-$COMMIT-upstream"
rm -rf "$UPSTREAM"
cp -R "$SRC" "$UPSTREAM"
rm -rf "$SRC/lib/zlib"
mkdir -p "$SRC/lib/zlib"
tar -xzf "$ZLIB_TGZ" -C "$SRC/lib/zlib" --strip-components=1
homescoop_apply_patches "$SRC"

REAL_SRC="$(cd "$SRC" && pwd -P)"
REAL_EM="$(cd "$WORK/boxedwine-em" && pwd -P)"
for map in "$REAL_SRC=/boxedwine" "$SRC=/boxedwine" "$REAL_EM=/emsdk" "$WORK/boxedwine-em=/emsdk"; do
  EMCC_CFLAGS="${EMCC_CFLAGS:+$EMCC_CFLAGS }-ffile-prefix-map=$map"
done
export EMCC_CFLAGS
export SOURCE_DATE_EPOCH="$(field source.source_date_epoch)"
JOBS="${HOMESCOOP_JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}"
echo "== boxedwine: make headless (Emscripten $(emcc -dumpversion), zlib $ZLIB_VERSION, -j$JOBS)"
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

for check in musl-qsort stack-first; do
  node "$ROOT/scripts/gate.mjs" "$check" -- node "$ROOT/scripts/$check.mjs" "$DEST/engine/boxedwine.wasm"
done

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
cp "$HOMESCOOP_PKG/build.sh" "$ZLIB_TGZ" "$DEST/source/"
mkdir "$DEST/source/emscripten-patches"
cp "$ROOT"/packages/wasm-emscripten/patches/*.patch "$ROOT/packages/wasm-emscripten/package-patches/0014-libfs-symloop.patch" "$ROOT"/scripts/emscripten-6-patches/*.patch "$DEST/source/emscripten-patches/"
chmod 644 "$DEST/source/emscripten-patches/"*
pin() { sed -n "s/^$1=\"\(.*\)\"\$/\1/p" "$ROOT/scripts/emscripten-tree.sh"; }
node -e '
const [commit, tree, epoch, zlib, zlibSha, url, sha, release, ...bins] = process.argv.slice(1);
const pins = { repository: "https://github.com/danoon2/Boxedwine", commit, tree, source_date_epoch: Number(epoch), make: "make -C project/emscripten headless", zlib: { version: zlib, sha256: zlibSha }, emscripten: { version: "6.0.9", url, sha256: sha, release, binaries_sha256: { "linux-x86_64": bins[0], "darwin-arm64": bins[1] } } };
for (const value of [commit, tree, epoch, zlib, zlibSha, url, sha, release, ...bins]) if (!value) throw new Error("pins.json: a pin is empty");
if (bins.length !== 2) throw new Error("pins.json: expected two toolchain archives");
process.stdout.write(JSON.stringify(pins, null, 2) + "\n");
' "$COMMIT" "$(field source.tree)" "$SOURCE_DATE_EPOCH" "$ZLIB_VERSION" "$(field sources.zlib.sha256)" \
  "$(pin EM_URL)" "$(pin EM_SHA)" "$(pin RELEASE)" \
  $(sed -n 's/.*BIN_SHA="\([0-9a-f]\{64\}\)".*/\1/p' "$ROOT/scripts/emscripten-tree.sh") >"$DEST/source/pins.json"
find "$DEST/source" -maxdepth 1 -type f -exec chmod 644 {} +

cp "$UPSTREAM/license.txt" "$DEST/LICENSE"
homescoop_notices_begin "engine/boxedwine.wasm is Boxedwine (GPL-2.0-or-later, LICENSE), which compiles in the following from its own tree (lib/) and zlib $ZLIB_VERSION, and links Emscripten's runtime and its SDL2 port."
homescoop_notice "zlib $ZLIB_VERSION and its contrib/minizip (lib/zlib, with 0003-current-zlib.patch)" "$SRC/lib/zlib/LICENSE" - "$SRC/lib/zlib/contrib/minizip/MiniZip64_info.txt" - "$SRC/lib/zlib/contrib/minizip/LICENSE.Info-Zip" -
homescoop_notice "Berkeley SoftFloat 3 (lib/softfloat)" "$UPSTREAM/lib/softfloat/COPYING.txt" -
homescoop_notice "SIMDe (lib/simde)" "$UPSTREAM/lib/simde/COPYING" -
homescoop_notice "libudfread (lib/libudfread)" "$UPSTREAM/lib/libudfread/COPYING" -
homescoop_notice "SDL2 (Emscripten port)" "$(find "$EMSCRIPTEN_TREE_CACHE/ports/sdl2" -maxdepth 2 -name LICENSE.txt | head -1)" -
homescoop_notice_emscripten
{
  printf '\n## Modifications to Boxedwine (GPL-2.0-or-later)\n\n'
  printf 'engine/ is Boxedwine %s with these patches, applied in this order. They, the\n' "$COMMIT"
  printf 'unmodified tree, zlib and the build script are in patches/ and source/.\n\n'
  for p in "$HOMESCOOP_PKG"/*.patch; do
    files="$(grep -E '^\+\+\+ b/' "$p" | sed 's|^+++ b/||; s|[[:space:]].*||' | sort -u | paste -sd ',' - | sed 's/,/, /g')"
    printf -- '- `%s`: %s\n' "$(basename "$p")" "$files"
  done
} >>"$HOMESCOOP_NOTICES"
homescoop_assert_no_package_links "$DEST"
echo "== boxedwine: $(wc -c <"$DEST/engine/boxedwine.wasm" | tr -d ' ') bytes of wasm, source $(wc -c <"$DEST/source/boxedwine-$COMMIT.tar.xz" | tr -d ' ') bytes"
