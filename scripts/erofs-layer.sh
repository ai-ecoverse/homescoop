#!/usr/bin/env bash
# erofs-layer.sh <out.erofs> <label> [erofs-layer.py args...]: a read-only
# erofs layer for slicc-linux's box (slicc-box64, wine64-fs), from .debs or
# a tarball (scripts/erofs-layer.py: one sorted tar stream, owners 0, times
# 0), made by the pinned mkfs.erofs (scripts/install-erofs-utils.sh) the way
# unkernel makes its distro images: 4 KiB blocks (the guest kernel's page
# size; mkfs.erofs would take the build machine's, 16 KiB on Apple silicon,
# which the guest can't mount), zstd level 15, 128 KiB physical clusters,
# fragments, a fixed build time and a UUID derived from <label>,
# so the same inputs give the same bytes. Two things of the build machine's
# would otherwise reach the image: the root directory's owner and mode, which
# mkfs.erofs takes from the process unless the stream has a "." entry
# (erofs-layer.py writes one: root, 0755), and the packed inode's mode, which
# follows the umask (022 here). fsck.erofs then reads every file
# back, and the files it extracts must be the stream's (the manifest).
# Prints "<image bytes> <file data bytes>". Needs python3 and the
# install-erofs-utils.sh tools.
set -euo pipefail
out="${1:?usage: erofs-layer.sh <out.erofs> <label> [erofs-layer.py args...]}"
label="${2:?usage: erofs-layer.sh <out.erofs> <label> [erofs-layer.py args...]}"
shift 2
ROOT="${HOMESCOOP_ROOT:?}"
umask 022
WORK="${WORK:?}"
eval "$(bash "$ROOT/scripts/install-erofs-utils.sh" "$WORK/tools")"
scratch="$WORK/erofs-layer-$label"
rm -rf "$scratch"
mkdir -p "$scratch"
unpacked="$(python3 "$ROOT/scripts/erofs-layer.py" "$scratch/layer.tar" --manifest "$scratch/manifest.txt" "$@")"
uuid="$(printf 'homescoop erofs layer %s' "$label" | shasum -a 256 | cut -c1-32 | sed -E 's/(.{8})(.{4})(.{4})(.{4})(.{12})/\1-\2-\3-\4-\5/')"
rm -f "$out"
mkfs.erofs --quiet --tar=f -b4096 -L "$label" -U "$uuid" -T 0 --mkfs-time -zzstd,level=15 -C131072 -Efragments \
  "$out" "$scratch/layer.tar" >&2
fsck.erofs "$out" >&2
root_inode="$(dump.erofs --path=/ "$out" 2>&1)"
grep -E '^Uid: 0 +Gid: 0 +Access: 0755/' <<<"$root_inode" >/dev/null ||
  { echo "erofs-layer: the image's root is not root:root 0755:" >&2; echo "$root_inode" >&2; exit 1; }
fsck.erofs --extract="$scratch/x" --no-preserve-owner "$out" >&2
python3 - "$scratch/manifest.txt" "$scratch/x" <<'PY'
import hashlib, os, sys
manifest, root = sys.argv[1:]
bad = []
for line in open(manifest):
    kind, mode, size, sha, link, path = line.rstrip('\n').split(' ', 5)
    p = os.path.join(root, path)
    st = os.lstat(p) if os.path.lexists(p) else None
    if st is None:
        bad.append(f'{path}: missing')
    elif kind == 'f' or kind == 'h':
        if kind == 'f' and hashlib.sha256(open(p, 'rb').read()).hexdigest() != sha:
            bad.append(f'{path}: other bytes')
    elif kind == 'l' and os.readlink(p) != link:
        bad.append(f'{path}: links to {os.readlink(p)}, not {link}')
if bad:
    print('erofs-layer: the image does not give back the stream:\n  ' + '\n  '.join(bad[:20]), file=sys.stderr)
    sys.exit(1)
PY
rm -rf "$scratch"
echo "== erofs-layer: $out $(wc -c <"$out" | tr -d ' ') bytes, $unpacked bytes of files" >&2
printf '%s %s\n' "$(wc -c <"$out" | tr -d ' ')" "$unpacked"
