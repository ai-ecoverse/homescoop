import hashlib
import io
import json
import os
import re
import sys
import tarfile
import urllib.request

lock, packages, out = sys.argv[1:]
updates = json.load(open(lock))
name = f"slicc-alpine-updates-{updates['date'].replace('-', '')}-source"
API = 'https://gitlab.alpinelinux.org/api/v4/projects/alpine%2Faports/repository'
files, readme = {}, []


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'homescoop'}), timeout=300).read()


origins = {}
for f in sorted(os.listdir(packages)):
    tar = tarfile.open(os.path.join(packages, f), 'r:gz', ignore_zeros=True)
    info = dict(l.split(' = ', 1) for l in tar.extractfile('.PKGINFO').read().decode().split('\n') if ' = ' in l and not l.startswith('depend'))
    origins.setdefault((info['origin'], info['commit'], info['license']), []).append(f)
for (origin, commit, licence), built in sorted(origins.items()):
    folder = f'aports/main/{origin}'
    for entry in json.loads(get(f'{API}/tree?path=main/{origin}&ref={commit}&per_page=100&recursive=true')):
        if entry['type'] == 'blob':
            files[f"aports/{entry['path']}"] = get(f"{API}/blobs/{entry['id']}/raw")
    apkbuild = files[f'{folder}/APKBUILD'].decode()
    sums = dict(reversed(l.split()) for l in re.search(r'(?s)sha512sums="(.*?)"', apkbuild)[1].strip().split('\n'))
    for item, want in sums.items():
        local = f'{folder}/{item}'
        if local not in files:
            files[local] = get(f'https://distfiles.alpinelinux.org/distfiles/v3.24/{item}')
        got = hashlib.sha512(files[local]).hexdigest()
        if got != want:
            sys.exit(f'alpine-source: {item} is sha512 {got}, its APKBUILD says {want}')
    readme.append(f'  {folder} ({licence}), aports commit {commit}:\n    ' + '\n    '.join(built))
files['README'] = (f'{name}\n\nThe source of the Alpine Linux packages that @ai-ecoverse/slicc-alpine updates\nin unkernel\'s Alpine image. Each folder is Alpine\'s build recipe (APKBUILD,\npatches and configuration) at the commit the packages name, with the upstream\nsource archive it builds. Alpine\'s abuild builds the packages from the two.\n\n' + '\n'.join(readme) + '\n').encode()
files['SHA256SUMS'] = ''.join(f'{hashlib.sha256(b).hexdigest()}  {p}\n' for p, b in sorted(files.items())).encode()
target = os.path.join(out, f'{name}.tar')
with tarfile.open(target, 'w', format=tarfile.PAX_FORMAT) as tar:
    for path, body in sorted(files.items()):
        info = tarfile.TarInfo(f'{name}/{path}')
        info.size, info.mode, info.mtime = len(body), 0o644, updates['epoch']
        tar.addfile(info, io.BytesIO(body))
print(target, os.path.getsize(target), hashlib.sha256(open(target, 'rb').read()).hexdigest())
