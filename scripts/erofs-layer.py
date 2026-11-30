#!/usr/bin/env python3
"""erofs-layer.py: one deterministic tar stream for mkfs.erofs --tar=f.

  erofs-layer.py OUT.tar [--deb FILE.deb]... [--tar FILE.tar.xz --strip N]
                 [--exclude GLOB]... [--manifest OUT.txt]

Reads the data.tar of each .deb (an ar archive) and/or one tarball, drops
the first N path components of the tarball's members and every member that
matches an --exclude glob (matched against the path after stripping, and
against each of its parent directories), and writes one POSIX tar stream:
the root directory first (0755), then the members sorted by path, every
directory once (parents added), owner and group 0, mtime 0, the members' modes, symlinks and hard links kept. Two members
with one path fail, unless both are the same directory. A group of hard
links is written as a file at the path that sorts first and links to it, so
every link follows its target in the stream. Device nodes, FIFOs
and sockets fail. --manifest writes one line per member: type, mode, size,
sha256 (files), link target (links) and path.
"""
import argparse
import fnmatch
import hashlib
import io
import posixpath
import sys
import tarfile


def fail(msg):
    print(f'erofs-layer: {msg}', file=sys.stderr)
    sys.exit(1)


def ar_members(path):
    with open(path, 'rb') as f:
        data = f.read()
    if not data.startswith(b'!<arch>\n'):
        fail(f'{path} is not an ar archive')
    off = 8
    while off + 60 <= len(data):
        head = data[off:off + 60]
        name = head[:16].decode().strip().rstrip('/')
        size = int(head[48:58].decode().strip())
        yield name, data[off + 60:off + 60 + size]
        off += 60 + size + (size & 1)


def deb_data(path):
    for name, body in ar_members(path):
        if name.startswith('data.tar'):
            return tarfile.open(fileobj=io.BytesIO(body), mode='r:*')
    fail(f'{path} has no data.tar')


def norm(name, strip):
    parts = [p for p in name.split('/') if p not in ('', '.')]
    if any(p == '..' for p in parts):
        fail(f'member {name} leaves the tree')
    if len(parts) <= strip:
        return None
    return '/'.join(parts[strip:])


def excluded(path, globs):
    parts = path.split('/')
    return any(fnmatch.fnmatchcase('/'.join(parts[:i]), g) for i in range(1, len(parts) + 1) for g in globs)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--deb', action='append', default=[])
    ap.add_argument('--tar')
    ap.add_argument('--strip', type=int, default=0)
    ap.add_argument('--exclude', action='append', default=[])
    ap.add_argument('--manifest')
    a = ap.parse_args()

    entries = {}
    dropped = 0

    def add(src, tf, strip):
        nonlocal dropped
        for m in tf:
            path = norm(m.name, strip)
            if path is None:
                continue
            if excluded(path, a.exclude):
                dropped += 1
                continue
            if not (m.isreg() or m.isdir() or m.issym() or m.islnk()):
                fail(f'{src}: {m.name} is a device, FIFO or socket')
            e = {'type': 'dir' if m.isdir() else 'sym' if m.issym() else 'lnk' if m.islnk() else 'reg', 'mode': m.mode & 0o7777}
            if m.isreg():
                e['data'] = tf.extractfile(m).read()
            if m.issym():
                e['link'] = m.linkname
            if m.islnk():
                e['link'] = norm(m.linkname, strip)
                if e['link'] is None or excluded(e['link'], a.exclude):
                    fail(f'{src}: hard link {m.name} to {m.linkname}, which is left out')
            old = entries.get(path)
            if old is not None:
                if old['type'] == 'dir' and e['type'] == 'dir':
                    continue
                fail(f'{src}: {path} is in the layer twice')
            entries[path] = e

    for deb in a.deb:
        with deb_data(deb) as tf:
            add(deb, tf, 0)
    if a.tar:
        with tarfile.open(a.tar, mode='r:*') as tf:
            add(a.tar, tf, a.strip)
    if not entries:
        fail('the layer is empty')

    for path in list(entries):
        parent = posixpath.dirname(path)
        while parent:
            entries.setdefault(parent, {'type': 'dir', 'mode': 0o755})
            parent = posixpath.dirname(parent)

    canon = {}
    for path, e in entries.items():
        if e['type'] != 'lnk':
            continue
        target, seen = e['link'], {path}
        while target in entries and entries[target]['type'] == 'lnk' and target not in seen:
            seen.add(target)
            target = entries[target]['link']
        if target not in entries or entries[target]['type'] != 'reg':
            fail(f'hard link {path} to {e["link"]}, which is not a file of the layer')
        canon.setdefault(target, {target}).add(path)
    for target, group in canon.items():
        first = min(group)
        data, mode = entries[target]['data'], entries[target]['mode']
        for p in group:
            entries[p] = {'type': 'lnk', 'mode': mode, 'link': first}
        entries[first] = {'type': 'reg', 'mode': mode, 'data': data}

    manifest = []
    with open(a.out, 'wb') as f, tarfile.open(fileobj=f, mode='w', format=tarfile.PAX_FORMAT) as out:
        top = tarfile.TarInfo('.')
        top.type, top.mode, top.uid, top.gid, top.uname, top.gname, top.mtime = tarfile.DIRTYPE, 0o755, 0, 0, 'root', 'root', 0
        out.addfile(top)
        for path in sorted(entries):
            e = entries[path]
            ti = tarfile.TarInfo(path)
            ti.mode = e['mode']
            ti.uid = ti.gid = 0
            ti.uname = ti.gname = 'root'
            ti.mtime = 0
            data = None
            if e['type'] == 'dir':
                ti.type = tarfile.DIRTYPE
                manifest.append(f'd {e["mode"]:04o} - - - {path}')
            elif e['type'] == 'sym':
                ti.type = tarfile.SYMTYPE
                ti.linkname = e['link']
                manifest.append(f'l {e["mode"]:04o} - - {e["link"]} {path}')
            elif e['type'] == 'lnk':
                ti.type = tarfile.LNKTYPE
                ti.linkname = e['link']
                manifest.append(f'h {e["mode"]:04o} - - {e["link"]} {path}')
            else:
                data = e['data']
                ti.size = len(data)
                manifest.append(f'f {e["mode"]:04o} {len(data)} {hashlib.sha256(data).hexdigest()} - {path}')
            out.addfile(ti, io.BytesIO(data) if data is not None else None)

    if a.manifest:
        with open(a.manifest, 'w') as f:
            f.write('\n'.join(manifest) + '\n')
    files = sum(1 for e in entries.values() if e['type'] == 'reg')
    size = sum(len(e.get('data', b'')) for e in entries.values())
    print(f'== erofs-layer: {len(entries)} entries, {files} files, {size} bytes of file data, {dropped} members left out', file=sys.stderr)
    print(size)


if __name__ == '__main__':
    main()
