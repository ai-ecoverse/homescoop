#!/usr/bin/env bash
set -euo pipefail
usage='usage: build.sh <recipe> <distro> <upstream.erofs> <out.erofs> <upstream id> <changes.txt>'
recipe="${1:?$usage}" distro="${2:?$usage}" upstream="${3:?$usage}" out="${4:?$usage}" id="${5:?$usage}" changes="${6:?$usage}"
ROOT="${HOMESCOOP_ROOT:?}"
source "$ROOT/scripts/build-common.sh"
WORK="${WORK:?}"
UPDATES="$ROOT/packages/$recipe/updates.json"
base="$(node -p 'require(process.argv[1]).base' "$UPDATES")"
if [[ "$base" != "$id" ]]; then
  echo "guest-image: packages/$recipe/updates.json updates $base, and this release's image is $id: remove updates.json if the new image has those updates, or pin the ones it needs" >&2
  exit 1
fi
umask 022
scratch="$WORK/$recipe-update"
rm -rf "$scratch"
mkdir -p "$scratch/in" "$scratch/out" "$scratch/home" "$scratch/sdk"
while IFS=$'\t' read -r sha urls; do
  got=""
  for url in $urls; do
    name="$(basename "$url")"
    if homescoop_fetch "$url" "$sha" "$scratch/in/$name"; then
      got=1
      break
    fi
    rm -f "$scratch/in/$name"
  done
  [[ -n "$got" ]] || { echo "guest-image: none of $urls has sha256 $sha" >&2; exit 1; }
done < <(node -e '
for (const p of require(process.argv[1]).packages) console.log([p.sha256, [p.url, p.mirror].filter(Boolean).join(" ")].join("\t"));
' "$UPDATES")
if [[ "$distro" == debian ]]; then
  for f in "$scratch"/in/*; do [[ "$f" == *.deb ]] || mv "$f" "$f.deb"; done
fi
(
  eval "$(node "$ROOT/scripts/recipe-env.mjs" unkernel)"
  homescoop_fetch "$SRC_URL" "$SRC_SHA" "$scratch/unkernel.tgz"
)
tar -xzf "$scratch/unkernel.tgz" -C "$scratch/sdk"
if [[ "$distro" == alpine ]]; then python3 "$ROOT/scripts/guest-image/attributes.py" --packages "$scratch"/in/*.apk; fi
epoch="$(node -p 'require(process.argv[1]).epoch' "$UPDATES")"
HOME="$scratch/home" node "$ROOT/scripts/guest-image/update.mjs" "$scratch/sdk/package" "$distro" "$upstream" "$scratch/in" "$scratch/out" "$epoch"
eval "$(bash "$ROOT/scripts/install-erofs-utils.sh" "$WORK/tools")"
python3 "$ROOT/scripts/guest-image/attributes.py" "$upstream" "$scratch/out/base.tar"
image="$(python3 "$ROOT/scripts/guest-image/pack.py" "$distro" "$UPDATES" "$scratch/out/base.tar" "$scratch/out/root.tar" "$scratch/image.tar" "$changes")"
uuid="$(printf '%s' "$image" | shasum -a 256 | cut -c1-32 | sed -E 's/(.{8})(.{4})(.{4})(.{4})(.{12})/\1-\2-\3-\4-\5/')"
rm -f "$out"
mkfs.erofs --quiet --tar=f -b4096 -L kwroot -U "$uuid" -T "$epoch" --mkfs-time -zzstd,level=15 -C131072 -Efragments "$out" "$scratch/image.tar" >&2
fsck.erofs "$out" >&2
python3 "$ROOT/scripts/guest-image/attributes.py" "$out" "$scratch/image.tar"
rm -rf "$scratch"
echo "== guest-image: $image, $(wc -l <"$changes" | tr -d ' ') paths differ from $id" >&2
cat "$changes" >&2
