#!/usr/bin/env bash
# slicc-box64 build.sh: Debian's box64 and x86-64 cross libraries (five
# pinned .debs, glibc's files moved to the cross packages' paths), their data merged into layer/box64.erofs
# (scripts/erofs-layer.sh), and package/LICENSE from the packages' own
# copyright files, read back out of the layer. Nothing compiles but the
# pinned erofs-utils. Needs python3, node, curl and shasum.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${HOMESCOOP_ROOT:-$(cd "$HERE/../.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=../../scripts/build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe slicc-box64

debs=("$WORK/box64_${VERSION}+dfsg-1_arm64.deb")
homescoop_fetch "$SRC_URL" "$SRC_SHA" "${debs[0]}"
for key in libc6_amd64 libgcc_s1_amd64_cross libstdcxx6_amd64_cross gcc_14_cross_base; do
  homescoop_load_recipe slicc-box64 --source "$key"
  up="$(printf %s "$key" | tr '[:lower:]' '[:upper:]')"
  url_var="${up}_URL" sha_var="${up}_SHA"
  deb="$WORK/$(basename "${!url_var}" | sed 's/%2b/+/g')"
  homescoop_fetch "${!url_var}" "${!sha_var}" "$deb"
  debs+=("$deb")
done
LIBC_DEB="${debs[1]}"
unset 'debs[1]'
python3 "$ROOT/scripts/erofs-layer.py" "$WORK/slicc-box64-libc6.tar" --deb "$LIBC_DEB" \
  --exclude etc --exclude usr/lib/x86_64-linux-gnu/gconv --exclude usr/share/lintian
python3 - "$WORK/slicc-box64-libc6.tar" "$WORK/slicc-box64-libc6-cross.tar" <<'PY'
import sys
import tarfile
FROM, TO = 'usr/lib/x86_64-linux-gnu/', 'usr/x86_64-linux-gnu/lib/'
LOADER = 'ld-linux-x86-64.so.2'
libs = 0
with tarfile.open(sys.argv[1]) as src, tarfile.open(sys.argv[2], 'w') as out:
    for m in src:
        if m.isdir():
            continue
        if m.name == f'usr/lib64/{LOADER}':
            if not m.issym() or m.linkname != f'../lib/x86_64-linux-gnu/{LOADER}':
                sys.exit(f'slicc-box64: {m.name} is not the link to {FROM}{LOADER}')
            m.name, m.linkname = f'usr/x86_64-linux-gnu/lib64/{LOADER}', f'../lib/{LOADER}'
        elif m.name.startswith(FROM) and m.isreg():
            m.name = TO + m.name[len(FROM):]
            libs += 1
        elif not m.name.startswith('usr/share/doc/'):
            sys.exit(f'slicc-box64: libc6 has {m.name}, which has no place in the layer')
        out.addfile(m, src.extractfile(m) if m.isreg() else None)
if libs != 20:
    sys.exit(f'slicc-box64: libc6 has {libs} libraries, not the cross package\'s 20')
PY

rm -rf "$HERE/package/layer"
mkdir -p "$HERE/package/layer"
IMG="$HERE/package/layer/box64.erofs"
args=()
for d in "${debs[@]}"; do args+=(--deb "$d"); done
args+=(--tar "$WORK/slicc-box64-libc6-cross.tar")
read -r size unpacked < <(bash "$ROOT/scripts/erofs-layer.sh" "$IMG" box64 "${args[@]}")
sha="$(shasum -a 256 "$IMG" | cut -d' ' -f1)"
chmod 644 "$IMG"

eval "$(bash "$ROOT/scripts/install-erofs-utils.sh" "$WORK/tools")"
# dump.erofs exits 0 for a path it can't find; its "Path :" line says it did.
layer_has() { dump.erofs --path="$1" "$IMG" 2>&1 | grep '^Path : ' >/dev/null; }
[[ "$(dump.erofs --path=/usr/bin/box64 "$IMG" 2>&1 | grep -o 'Access: [0-7]*')" == "Access: 0755" ]] || { echo "slicc-box64: usr/bin/box64 is not 0755 in the layer" >&2; exit 1; }
for f in usr/x86_64-linux-gnu/lib/libc.so.6 usr/x86_64-linux-gnu/lib/ld-linux-x86-64.so.2 usr/x86_64-linux-gnu/lib/libstdc++.so.6.0.33 usr/x86_64-linux-gnu/lib/libgcc_s.so.1 etc/box64.box64rc; do
  layer_has "/$f" || { echo "slicc-box64: $f is not in the layer" >&2; exit 1; }
done
LIC="$WORK/slicc-box64-licences"
rm -rf "$LIC"
mkdir -p "$LIC"
# libgcc-s1-amd64-cross and libstdc++6-amd64-cross link their doc directory
# to gcc-14-cross-base, whose copyright covers both.
for p in box64 libc6 gcc-14-cross-base; do
  dump.erofs --cat --path="/usr/share/doc/$p/copyright" "$IMG" >"$LIC/$p"
done
homescoop_stage_licenses "$LIC/box64" "$LIC/libc6" "$LIC/gcc-14-cross-base"
chmod 644 "$HERE/package/LICENSE"

node - "$HERE/package/package.json" "$size" "$sha" "$unpacked" <<'JS'
const { readFileSync } = require('node:fs');
const [pkgPath, size, sha256, unpacked] = process.argv.slice(2);
const layer = JSON.parse(readFileSync(pkgPath, 'utf8')).slicc?.layer ?? {};
const got = { size: Number(size), sha256, unpacked: Number(unpacked) };
const want = { size: layer.size, sha256: layer.sha256, unpacked: layer.unpacked };
if (JSON.stringify(got) !== JSON.stringify(want)) {
  console.error(`slicc-box64: the layer is ${JSON.stringify(got)}; package.json slicc.layer says ${JSON.stringify(want)}`);
  process.exit(1);
}
JS
homescoop_assert_no_package_links "$HERE/package"
echo "== slicc-box64 $VERSION: layer/box64.erofs $size bytes (sha256 $sha), $unpacked bytes of files"
