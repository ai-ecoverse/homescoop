import hashlib
import io
import json
import re
import sys
import tarfile

from attributes import headers

distro, updates, base_tar, root_tar, out, report = sys.argv[1:]
lock = json.load(open(updates))
epoch = lock['epoch']
names = {u['name'] for u in lock['packages']}
DATABASE = {
    'debian': r'var/lib/dpkg(/.*)?|var/cache/debconf/.*|etc/ld\.so\.cache',
    'alpine': r'(usr/)?lib/apk/db/.*',
}[distro]
IMAGE_ID = 'usr/lib/kw-image'


def norm(name):
    return re.sub(r'^\./?', '', name)


def usr(path):
    return 'usr/' + path if re.match(r'(bin|lib|sbin)/', path) else path


def read(path):
    tar = tarfile.open(path)
    members, data, rows = {}, {}, {}
    attributes = headers(tar)
    if attributes:
        sys.exit('pack: extended attributes are not carried into the image, and these have some:\n  ' + '\n  '.join(attributes[:40]))
    for m in tar:
        name = norm(m.name)
        if m.type not in (tarfile.REGTYPE, tarfile.DIRTYPE, tarfile.SYMTYPE, tarfile.LNKTYPE):
            sys.exit(f'pack: {name} is a tar entry of type {m.type!r}')
        members[name] = m
        if m.isreg() or m.islnk():
            data[name] = tar.extractfile(m).read()
    for name, m in members.items():
        kind = 'd' if m.isdir() else 'l' if m.issym() else 'f'
        what = m.linkname if m.issym() else hashlib.sha256(data[name]).hexdigest() if name in data else ''
        rows[name] = (kind, f'{m.mode:o}', m.uid, m.gid, what)
    return members, data, rows


def owned(data):
    paths = set()
    if distro == 'debian':
        for name, body in data.items():
            hit = re.fullmatch(r'var/lib/dpkg/info/([^:]+?)(?::[a-z0-9]+)?\.list', name)
            if hit and hit[1] in names:
                paths |= {line.lstrip('/') for line in body.decode().split('\n')}
    else:
        db = next(body for name, body in data.items() if re.fullmatch(r'(usr/)?lib/apk/db/installed', name))
        for stanza in db.decode().split('\n\n'):
            hit = re.search(r'(?m)^P:(.*)$', stanza)
            if not hit or hit[1] not in names:
                continue
            folder = ''
            for line in stanza.split('\n'):
                if line.startswith('F:'):
                    folder = line[2:]
                    paths.add(folder)
                elif line.startswith('R:'):
                    paths.add(f'{folder}/{line[2:]}')
    return {usr(p) for p in paths} - {''}


def versions(data):
    if distro == 'debian':
        text, fields = data['var/lib/dpkg/status'].decode(), (r'(?m)^Package: (.*)$', r'(?m)^Version: (.*)$')
    else:
        text = next(b for n, b in data.items() if re.fullmatch(r'(usr/)?lib/apk/db/installed', n)).decode()
        fields = (r'(?m)^P:(.*)$', r'(?m)^V:(.*)$')
    found = {}
    for stanza in text.split('\n\n'):
        hits = [re.search(f, stanza) for f in fields]
        if all(hits):
            found[hits[0][1]] = hits[1][1]
    return found


_, base_data, base = read(base_tar)
members, data, root = read(root_tar)
before, after = versions(base_data), versions(data)
want = {u['name']: u['version'] for u in lock['packages']}
moved = {n: v for n, v in after.items() if before.get(n) != v}
if moved != want or set(before) != set(after):
    sys.exit(f'pack: the packages that changed are {moved}, {updates} lists {want}')
mine = owned(base_data) | owned(data)
changes, strays = [], []
for name in sorted(set(base) | set(root)):
    if base.get(name) == root.get(name):
        continue
    sign = '+' if name not in base else '-' if name not in root else '*'
    kind = 'package' if usr(name) in mine else 'database' if re.fullmatch(DATABASE, name) else 'stray'
    changes.append(f'{sign} {kind} {name}')
    if kind == 'stray':
        strays.append(f'{sign} {name} {base.get(name)} {root.get(name)}')
if strays:
    sys.exit('pack: files outside the updated packages differ from the upstream image:\n  ' + '\n  '.join(strays[:40]))
changes.append(f'* id {IMAGE_ID}')

digest = hashlib.sha256()
tar = tarfile.open(out, 'w', format=tarfile.PAX_FORMAT)


def put(m, body=None):
    m.pax_headers = {}
    m.uname = m.gname = ''
    m.mtime = min(int(m.mtime), epoch)
    tar.addfile(m, io.BytesIO(body) if body is not None else None)


order = sorted(members, key=lambda n: (members[n].islnk(), n))
for name in order:
    m = members[name]
    if name == IMAGE_ID:
        continue
    digest.update(repr((name, m.type.decode(), root[name], m.linkname)).encode())
    put(m, data[name] if m.isreg() else None)
release = 'etc/debian_version' if distro == 'debian' else 'etc/alpine-release'
image_id = f"{distro}-{data[release].decode().strip()}-{digest.hexdigest()[:16]}"
m = members[IMAGE_ID]
body = f'{image_id}\n'.encode()
m.size = len(body)
m.mtime = epoch
put(m, body)
tar.close()
open(report, 'w').write('\n'.join(changes) + '\n')
print(image_id)
