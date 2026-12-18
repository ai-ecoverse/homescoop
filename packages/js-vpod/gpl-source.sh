#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${HOMESCOOP_ROOT:-$(cd "$HERE/../.." && pwd)}"
OUT="${1:?usage: gpl-source.sh <out-dir>}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
export HOMESCOOP_ROOT="$ROOT" HOMESCOOP_WORK="$OUT/work"
source "$ROOT/scripts/build-common.sh"
LOCK="$HERE/gpl-source.json"
NAME="$(node -p 'require(process.argv[1]).name' "$LOCK")"
STAGE="$OUT/stage/$NAME"
rm -rf "$OUT/stage"
mkdir -p "$STAGE"

while IFS=$'\t' read -r path sha urls; do
  dest="$STAGE/$path"
  mkdir -p "$(dirname "$dest")"
  got=""
  for url in $urls; do
    if homescoop_fetch "$url" "$sha" "$dest"; then
      got=1
      break
    fi
    rm -f "$dest"
  done
  [[ -n "$got" ]] || { echo "gpl-source: no copy of $path matches sha256 $sha" >&2; exit 1; }
done < <(node -e '
for (const f of require(process.argv[1]).files) console.log([f.path, f.sha256, [f.url, ...(f.mirrors ?? [])].join(" ")].join("\t"));
' "$LOCK")

python3 - "$LOCK" "$STAGE" <<'PY'
import hashlib, json, os, sys
lock = json.load(open(sys.argv[1]))
stage = sys.argv[2]
for a in lock["aports"]:
    d = os.path.join(stage, "aports", a["dir"])
    entries = []
    for name in os.listdir(d):
        data = open(os.path.join(d, name), "rb").read()
        blob = hashlib.sha1(b"blob %d\0" % len(data) + data).digest()
        entries.append((name.encode(), b"100644 " + name.encode() + b"\0" + blob))
    body = b"".join(e for _, e in sorted(entries))
    tree = hashlib.sha1(b"tree %d\0" % len(body) + body).hexdigest()
    if tree != a["tree"]:
        sys.exit(f"gpl-source: aports {a['dir']} is git tree {tree}, not {a['tree']} at {a['commit']}")
    print(f"== gpl-source: aports {a['dir']} at {a['commit'][:12]} is tree {tree}")
PY

{
  printf '%s\n\n' "$NAME"
  printf '%s\n' "The corresponding source of the GPL-2.0 programs whose code the engine of"
  printf '%s\n' "@ai-ecoverse/js-vpod (dist/component/vpod.core.wasm, from @capsule-run/vpod)"
  printf '%s\n' "contains in machine-translated form. Upstream's build ran its snapshot"
  node -e '
const l = require(process.argv[1]);
console.log(`${l.snapshot.id} (sha256 ${l.snapshot.sha256}) and translated the guest`);
console.log("code that ran into WebAssembly. These are its GPL-2.0 programs:\n");
for (const a of l.aports) {
  console.log(`  ${a.package} ${a.version} (${a.license}): aports/${a.dir} from Alpine Linux`);
  console.log(`    aports at commit ${a.commit}, with ${a.distfile}`);
}
' "$LOCK"
  printf '\n%s\n' "Each aports directory is Alpine Linux's build recipe for the package (its"
  printf '%s\n' "APKBUILD with the patches and configuration it applies) at that commit; the"
  printf '%s\n' "distfile next to it is the upstream source the APKBUILD builds, with the"
  printf '%s\n' "sha512 the APKBUILD names. Alpine's abuild builds the package from the two."
  printf '%s\n' "SHA256SUMS lists every file. Made by packages/js-vpod/gpl-source.sh in"
  printf '%s\n' "https://github.com/ai-ecoverse/homescoop from packages/js-vpod/gpl-source.json."
} >"$STAGE/README"
(cd "$STAGE" && find . -type f ! -name SHA256SUMS | sed 's#^\./##' | LC_ALL=C sort | while IFS= read -r f; do
  printf '%s  %s\n' "$(shasum -a 256 "$f" | cut -c1-64)" "$f"
done) >"$OUT/SHA256SUMS"
mv "$OUT/SHA256SUMS" "$STAGE/SHA256SUMS"

TAR="$OUT/$NAME.tar"
python3 - "$OUT/stage" "$NAME" "$TAR" "$(node -p 'require(process.argv[1]).mtime' "$LOCK")" <<'PY'
import os, sys, tarfile
base, name, out, mtime = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
paths = []
for top, dirs, files in os.walk(os.path.join(base, name)):
    rel = os.path.relpath(top, base)
    paths.append((rel, True))
    paths += [(os.path.join(rel, f), False) for f in files]
paths.sort(key=lambda p: p[0].encode())
with tarfile.open(out, "w", format=tarfile.USTAR_FORMAT) as tar:
    for rel, is_dir in paths:
        info = tarfile.TarInfo(rel + ("/" if is_dir else ""))
        info.mtime = mtime
        info.uid = info.gid = 0
        info.uname = info.gname = ""
        if is_dir:
            info.type = tarfile.DIRTYPE
            info.mode = 0o755
            tar.addfile(info)
        else:
            info.mode = 0o644
            info.size = os.path.getsize(os.path.join(base, rel))
            with open(os.path.join(base, rel), "rb") as f:
                tar.addfile(info, f)
PY
rm -rf "$OUT/stage" "$OUT/work"
printf 'gpl-source: %s %s bytes sha256 %s\n' "$TAR" "$(wc -c <"$TAR" | tr -d ' ')" "$(shasum -a 256 "$TAR" | cut -c1-64)"
