// The Linux runtime's packages (homescoop for slicc-linux and slicc-windows):
// wasm-unkernel and the root images move together, and the erofs layers'
// tar stream (scripts/erofs-layer.py) is deterministic and refuses what an
// erofs layer can't hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, matchesGlob, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { erofsFixtureGate } from './erofs-fixture-gate.mjs';
import { recipePins } from './renovate-pins.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const recipe = (name) => JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), name, '--json'], { encoding: 'utf8' }));
const manifest = (name) => JSON.parse(readFileSync(join(root, 'packages', name, 'package', 'package.json'), 'utf8'));

test('wasm-unkernel, slicc-alpine and slicc-debian pin one unkernel release, and the images carry its abi and base', () => {
  const engine = recipe('unkernel');
  const unkernel = manifest('unkernel').slicc.unkernel;
  assert.equal(unkernel.release, `v${engine.version}`);
  for (const distro of ['alpine', 'debian']) {
    const r = recipe(`slicc-${distro}`);
    assert.equal(r.version, engine.version, `slicc-${distro} is at unkernel ${engine.version}`);
    assert.equal(r.sources.distros.sha256, engine.sources.distros.sha256, `slicc-${distro} pins the same distros.json`);
    assert.equal(r.sources.distros.url, engine.sources.distros.url);
    assert.equal(r.source.url, `https://github.com/pithings/unkernel/releases/download/v{{version}}/${distro}.erofs`);
    const rootfs = manifest(`slicc-${distro}`).slicc.rootfs;
    assert.deepEqual({ abi: rootfs.abi, base: rootfs.base }, { abi: unkernel.abi, base: unkernel.base }, `slicc-${distro}'s slicc.rootfs matches slicc.unkernel`);
    const pinned = join(root, 'packages', `slicc-${distro}`, 'updates.json');
    if (existsSync(pinned)) {
      const updates = JSON.parse(readFileSync(pinned, 'utf8'));
      assert.equal(updates.epoch, Date.parse(`${updates.date}T00:00:00Z`) / 1000, `slicc-${distro}'s updates.json: epoch is date's midnight`);
      assert.notEqual(rootfs.sha256, r.source.sha256, `slicc-${distro} updates its image, so its sha256 is not upstream's`);
      assert.notEqual(rootfs.id, updates.base, `slicc-${distro}'s updated image has its own id`);
      const names = updates.packages.map((u) => u.name);
      assert.deepEqual(names, [...new Set(names)].sort(), `slicc-${distro}'s updates are listed once each, by name`);
      for (const u of updates.packages) {
        assert.match(u.sha256, /^[0-9a-f]{64}$/, u.name);
        for (const url of [u.url, u.mirror]) assert.match(url, /^https:\/\//, u.name);
      }
    } else {
      assert.equal(rootfs.sha256, r.source.sha256, `slicc-${distro}'s slicc.rootfs.sha256 is the recipe's pin`);
    }
    assert.equal(rootfs.image, `rootfs/${distro}.erofs`);
    assert.match(rootfs.id, new RegExp(`^${distro}-`));
  }
  for (const name of ['unkernel', 'slicc-alpine', 'slicc-debian']) {
    assert.match(readFileSync(join(root, 'packages', name, 'recipe.yaml'), 'utf8'), /^# renovate: datasource=npm depName=unkernel\nversion:/m, `${name}: one Renovate depName, so one branch bumps all three`);
  }
});

const RUNTIME = ['unkernel', 'slicc-alpine', 'slicc-debian'];
const DECIDES_BRANCH = [
  'groupName', 'groupSlug', 'additionalBranchPrefix', 'branchPrefix', 'branchTopic', 'branchName', 'separateMajorMinor', 'separateMinorPatch',
  'enabled', 'allowedVersions', 'ignoreUnstable', 'respectLatest', 'minimumReleaseAge', 'minimumReleaseAgeBehaviour', 'schedule',
];

function splitting(config) {
  const seen = recipePins(config).filter((p) => RUNTIME.includes(p.dir));
  assert.deepEqual(seen.map((p) => p.dir).sort(), [...RUNTIME].sort());
  const source = ({ datasource, depName, packageName, versioning, extractVersion }) => ({ datasource, depName, packageName, versioning, extractVersion });
  for (const p of seen) assert.deepEqual(source(p), source(seen[0]), `${p.dir} reads another source than ${seen[0].dir}`);
  return config.packageRules.filter((rule) => {
    if (!rule.matchFileNames || !DECIDES_BRANCH.some((key) => key in rule)) return false;
    const matched = seen.filter((p) => rule.matchFileNames.some((glob) => matchesGlob(p.packageFile, glob)));
    return matched.length > 0 && matched.length < seen.length;
  });
}

test('Renovate gives the three packages one source, one branch and one group, so one pull request bumps them all', () => {
  const renovate = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
  assert.deepEqual(splitting(renovate), []);
  const split = { matchFileNames: ['packages/slicc-alpine/recipe.yaml'], groupName: 'alpine' };
  assert.deepEqual(splitting({ ...renovate, packageRules: [...renovate.packageRules, split] }), [split]);
  const together = { matchFileNames: ['packages/{unkernel,slicc-alpine,slicc-debian}/recipe.yaml'], groupName: 'unkernel' };
  assert.deepEqual(splitting({ ...renovate, packageRules: [...renovate.packageRules, together] }), []);
});

test('the three packages name that release in homescoop.source, LICENSE and README, and wasm-unkernel keeps the recipe\'s npm integrity', () => {
  const engine = recipe('unkernel');
  const pkg = manifest('unkernel');
  const readme = (name) => readFileSync(join(root, 'packages', name, 'package', 'README.md'), 'utf8');
  const jsonBlock = (name) => JSON.parse(readme(name).match(/```json\n([\s\S]*?)```/)[1]);
  assert.match(engine.source.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
  assert.equal(pkg.homescoop.source, `unkernel@${engine.version}`);
  assert.equal(pkg.homescoop.integrity, engine.source.integrity, "homescoop.integrity is the recipe's source.integrity");
  assert.ok(readme('unkernel').includes(`\`unkernel@${engine.version}\``), 'README names the npm tarball');
  assert.deepEqual(jsonBlock('unkernel'), pkg.slicc.unkernel, "README's slicc.unkernel is package.json's");
  for (const distro of ['alpine', 'debian']) {
    const name = `slicc-${distro}`;
    const m = manifest(name);
    assert.equal(m.homescoop.source, `pithings/unkernel@v${engine.version} ${distro}.erofs`);
    assert.deepEqual(jsonBlock(name), m.slicc.rootfs, `${name}: README's slicc.rootfs is package.json's`);
    assert.ok(readme(name).includes(`The image, ${m.slicc.rootfs.size.toLocaleString('en-US')} bytes`), `${name}: README gives the image size`);
    assert.match(readFileSync(join(root, 'packages', name, 'package', 'LICENSE'), 'utf8'), new RegExp(`at tag v${engine.version.replace(/\./g, '\\.')}\\.`), `${name}: LICENSE names the release tag`);
  }
});

test('the layers declare slicc.layer for a Debian box, wine64 on box64', () => {
  const box64 = manifest('slicc-box64').slicc.layer;
  const wine = manifest('wine64-fs').slicc.layer;
  for (const [l, id] of [[box64, 'box64'], [wine, 'wine64']]) {
    assert.equal(l.id, id);
    assert.equal(l.image, `layer/${id}.erofs`);
    assert.equal(l.format, 'erofs');
    assert.equal(l.rootfs, 'debian');
    assert.match(l.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isInteger(l.size) && l.size > 0 && l.unpacked > l.size);
    for (const [to, from] of Object.entries(l.binds)) {
      assert.match(to, /^\/[^.]/, `${id}: bind target ${to} is absolute`);
      assert.doesNotMatch(from, /^\/|\.\./, `${id}: bind source ${from} is inside the image`);
    }
  }
  assert.deepEqual(Object.keys(box64.binds).sort(), ['/etc/box64.box64rc', '/usr/bin/box64', '/usr/x86_64-linux-gnu']);
  assert.deepEqual(wine.requires, ['box64']);
  assert.deepEqual(wine.binds, {});
});

function tarOf(dir, name, members) {
  execFileSync('python3', ['-c', `
import io, sys, tarfile
out, spec = sys.argv[1], sys.argv[2:]
with tarfile.open(out, 'w:xz') as t:
    for s in spec:
        kind, path, rest = (s.split(':', 2) + [''])[:3]
        ti = tarfile.TarInfo(path)
        ti.uid, ti.gid, ti.mtime, ti.uname = 1234, 1234, 1700000000, 'kron'
        data = None
        if kind == 'd': ti.type, ti.mode = tarfile.DIRTYPE, 0o755
        elif kind == 'f': ti.mode, data = 0o644, rest.encode(); ti.size = len(data)
        elif kind == 'x': ti.mode, data = 0o755, rest.encode(); ti.size = len(data)
        elif kind == 'g': ti.mode, data = 0o644, '\\n'.join(f'line {i} {(i * 7919) % 10007}' for i in range(int(rest))).encode(); ti.size = len(data)
        elif kind == 'l': ti.type, ti.linkname, ti.mode = tarfile.SYMTYPE, rest, 0o777
        elif kind == 'h': ti.type, ti.linkname = tarfile.LNKTYPE, rest
        elif kind == 'c': ti.type = tarfile.CHRTYPE
        t.addfile(ti, io.BytesIO(data) if data is not None else None)
`, join(dir, `${name}.tar.xz`), ...members]);
  return join(dir, `${name}.tar.xz`);
}

function layer(dir, args) {
  return spawnSync('python3', [join(root, 'scripts/erofs-layer.py'), join(dir, 'out.tar'), '--manifest', join(dir, 'manifest.txt'), ...args], { encoding: 'utf8' });
}

function listing(file) {
  return execFileSync('python3', ['-c', `
import sys, tarfile
for m in tarfile.open(sys.argv[1]):
    print(m.type.decode() or '0', oct(m.mode), m.uid, m.gid, m.mtime, m.name, m.linkname)
`, file], { encoding: 'utf8' }).trim().split('\n');
}

test('erofs-layer.py: one sorted stream after a root "." entry (so mkfs.erofs takes no owner or mode from the build machine), owners and times 0, the top directory stripped, excludes dropped, hard links after their file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-erofs-layer-'));
  try {
    const tb = tarOf(dir, 'wine', [
      'd:wine-x/', 'x:wine-x/bin/wine:ELF', 'l:wine-x/bin/wine64:wine', 'f:wine-x/lib/wine/x86_64-windows/b.dll:B',
      'h:wine-x/lib/wine/x86_64-windows/a.dll:wine-x/lib/wine/x86_64-windows/b.dll', 'f:wine-x/lib/wine/i386-windows/c.dll:C',
    ]);
    const r = layer(dir, ['--tar', tb, '--strip', '1', '--exclude', 'lib/wine/i386-*']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '4', 'file data bytes: ELF and B');
    assert.deepEqual(listing(join(dir, 'out.tar')), [
      '5 0o755 0 0 0 . ',
      '5 0o755 0 0 0 bin ',
      '0 0o755 0 0 0 bin/wine ',
      '2 0o777 0 0 0 bin/wine64 wine',
      '5 0o755 0 0 0 lib ',
      '5 0o755 0 0 0 lib/wine ',
      '5 0o755 0 0 0 lib/wine/x86_64-windows ',
      '0 0o644 0 0 0 lib/wine/x86_64-windows/a.dll ',
      '1 0o644 0 0 0 lib/wine/x86_64-windows/b.dll lib/wine/x86_64-windows/a.dll',
    ]);
    const first = readFileSync(join(dir, 'out.tar'));
    assert.equal(layer(dir, ['--tar', tb, '--strip', '1', '--exclude', 'lib/wine/i386-*']).status, 0);
    assert.ok(first.equals(readFileSync(join(dir, 'out.tar'))), 'the same input gives the same bytes');
    assert.match(readFileSync(join(dir, 'manifest.txt'), 'utf8'), /^f 0755 3 [0-9a-f]{64} - bin\/wine$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A small layer through the whole of erofs-layer.sh (the pinned mkfs.erofs,
// built into node_modules/.cache once), under a umask of 077 as another
// machine's user might have: its sha256 is pinned, so any field the build
// machine still reaches fails here, before a package build's pin does. The
// pin was made on darwin-arm64 and checked on arm64 Linux as a user with
// umask 002; the pipeline's integration job runs it on x86-64.
// big.txt (about 290 KB) is compressed in 128 KiB clusters, with its tail in
// the packed inode (-Efragments), whose mode followed the umask before #2263.
// ('g:' in tarOf generates it, since Linux caps one argument at 128 KiB).
const BIG_LINES = 30000;
const BIG = Array.from({ length: BIG_LINES }, (_, i) => `line ${i} ${(i * 7919) % 10007}`).join('\n');
const FIXTURE_LAYER = { size: 126976, sha256: '9237e91a122617a2733493a4fee1563c7b5a61091ef3235fe249a3ecd86aa332' };

test('erofs-layer.sh: a fixture layer has the same bytes on every build machine', { timeout: 900000 }, (t) => {
  const gate = erofsFixtureGate(process.env, root);
  if (!gate.run) return t.skip(gate.why);
  t.diagnostic(gate.why);
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-erofs-layer-sh-'));
  try {
    const tb = tarOf(dir, 'fixture', [
      'd:top/', 'x:top/bin/tool:#!/bin/sh\necho tool', 'l:top/bin/alias:tool', 'f:top/share/doc/copyright:MIT',
      'f:top/share/data/b.txt:same bytes', 'h:top/share/data/a.txt:top/share/data/b.txt', 'f:top/skip/x:left out',
      `g:top/share/data/big.txt:${BIG_LINES}`,
    ]);
    const work = process.env.HOMESCOOP_EROFS_TEST_WORK || join(root, 'node_modules/.cache/homescoop-erofs-layer-test');
    const out = join(dir, 'fixture.erofs');
    const r = spawnSync('sh', ['-c', 'umask 077; exec bash "$@"', 'sh', join(root, 'scripts/erofs-layer.sh'), out, 'fixture', '--tar', tb, '--strip', '1', '--exclude', 'skip'], {
      encoding: 'utf8',
      env: { ...process.env, HOMESCOOP_ROOT: root, WORK: work },
    });
    assert.equal(r.status, 0, r.stderr.slice(-4000));
    const bytes = readFileSync(out);
    assert.equal(r.stdout.trim(), `${bytes.length} ${32 + BIG.length}`, 'erofs-layer.sh prints the image size and the file bytes');
    assert.deepEqual({ size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }, FIXTURE_LAYER);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('erofs-layer.py: NEGATIVE: a path twice, a device node, a link to a left-out file and an empty layer fail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-erofs-layer-'));
  try {
    const cases = [
      [['f:a/x:1', 'f:a/x:2'], /a\/x is in the layer twice/, []],
      [['c:dev/null'], /is a device, FIFO or socket/, []],
      [['f:a/skip/x:1', 'h:a/y:a/skip/x'], /which is left out/, ['--exclude', 'a/skip']],
      [['d:top/'], /the layer is empty/, ['--strip', '1']],
    ];
    for (const [i, [members, want, extra]] of cases.entries()) {
      const r = layer(dir, ['--tar', tarOf(dir, `c${i}`, members), ...extra]);
      assert.equal(r.status, 1, `case ${i}`);
      assert.match(r.stderr, want, `case ${i}: ${r.stderr}`);
    }
    writeFileSync(join(dir, 'not.deb'), 'nope');
    const r = layer(dir, ['--deb', join(dir, 'not.deb')]);
    assert.match(r.stderr, /is not an ar archive/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
