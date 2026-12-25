import concurrent.futures
import re
import subprocess
import sys
import tarfile

ATTRIBUTE = re.compile(r'xattr|acl|selinux', re.I)


def headers(tar):
    return [f'{m.name}: {key}' for m in tar for key in m.pax_headers if ATTRIBUTE.search(key)]


def image(path, listing):
    names = sorted({'/' + re.sub(r'^\./?', '', m.name) for m in tarfile.open(listing)})

    def size(name):
        out = subprocess.run(['dump.erofs', f'--path={name}', path], capture_output=True, text=True, check=True).stdout
        return name, int(re.search(r'Xattr size: (\d+)', out)[1])

    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        found = [f'{name}: {n} bytes of attributes' for name, n in pool.map(size, names) if n]
    print(f'== attributes: {path}: {len(names)} paths, {len(found)} with extended attributes', file=sys.stderr)
    return found


if __name__ == '__main__':
    if sys.argv[1] == '--packages':
        found = [f'{f}: {h}' for f in sys.argv[2:] for h in headers(tarfile.open(f, 'r:*', ignore_zeros=True))]
    else:
        found = image(*sys.argv[1:])
    if found:
        sys.exit('attributes: extended attributes are not carried into the image, and these have some:\n  ' + '\n  '.join(found[:40]))
