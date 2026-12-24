import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'guest-image');
const python = (...args) => spawnSync('python3', args, { encoding: 'utf8' });

const TAR = `import io, sys, tarfile
with tarfile.open(sys.argv[1], 'w', format=tarfile.PAX_FORMAT) as tar:
    m = tarfile.TarInfo('./usr/bin/ping')
    m.size = 1
    if len(sys.argv) > 2:
        m.pax_headers = {sys.argv[2]: 'x'}
    tar.addfile(m, io.BytesIO(b'x'))
`;

for (const key of ['SCHILY.xattr.security.capability', 'SCHILY.acl.access', 'RHT.security.selinux']) {
  test(`a file with ${key} stops the image build, in the guest's tree and in a package`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'guest-image-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const [plain, marked, lock] = ['plain.tar', 'marked.tar', 'updates.json'].map((f) => join(dir, f));
    assert.equal(python('-c', TAR, plain).status, 0);
    assert.equal(python('-c', TAR, marked, key).status, 0);
    writeFileSync(lock, JSON.stringify({ epoch: 0, packages: [] }));
    const why = new RegExp(`extended attributes are not carried into the image[^]*usr/bin/ping: ${key.replaceAll('.', '\\.')}`);
    for (const trees of [[plain, marked], [marked, plain]]) {
      const packed = python(join(scripts, 'pack.py'), 'debian', lock, ...trees, join(dir, 'out.tar'), join(dir, 'changes.txt'));
      assert.notEqual(packed.status, 0);
      if (trees[0] === marked) assert.match(packed.stderr, why);
    }
    const checked = python(join(scripts, 'attributes.py'), '--packages', plain, marked);
    assert.notEqual(checked.status, 0);
    assert.match(checked.stderr, why);
    assert.equal(python(join(scripts, 'attributes.py'), '--packages', plain).status, 0);
  });
}
