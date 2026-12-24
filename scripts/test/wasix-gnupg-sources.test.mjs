import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recipePins } from './renovate-pins.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = join(root, 'packages/wasix-gnupg');
const recipe = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'wasix-gnupg', '--json'], { encoding: 'utf8' }));
const build = readFileSync(join(pkg, 'build.sh'), 'utf8');
const LIBRARIES = ['libassuan', 'libgcrypt', 'libgpg-error', 'libksba', 'npth'];

test('wasix-gnupg: every library is pinned in recipe.yaml with a sha256, and build.sh reads it from there', () => {
  const sources = Object.entries(recipe.sources ?? {});
  assert.deepEqual(sources.map(([key]) => key.replaceAll('_', '-')).sort(), LIBRARIES);
  const loaded = /^for source in ([\w ]+); do$/m.exec(build)?.[1].split(' ');
  assert.deepEqual(loaded?.sort(), sources.map(([key]) => key).sort());
  for (const [key, { version, url, sha256 }] of sources) {
    assert.match(sha256, /^[0-9a-f]{64}$/, key);
    assert.ok(!build.includes(sha256) && !build.includes(`-${version}`), `${key}: build.sh repeats the pin`);
    assert.match(url, /^https:\/\/gnupg\.org\/ftp\/gcrypt\/[\w-]+\/[\w-]+-\{\{version\}\}\.tar\.bz2$/, key);
  }
});

const renovate = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));

test('wasix-gnupg: Renovate reads GnuPG and each library from gnupg.org\'s release directory', () => {
  const found = recipePins(renovate).filter((p) => p.dir === 'wasix-gnupg' && p.datasource === 'custom.gnupg');
  const want = [['gnupg', recipe.version], ...Object.entries(recipe.sources).map(([key, s]) => [key.replaceAll('_', '-'), s.version])];
  assert.deepEqual(found.map((p) => [p.depName, p.currentValue]).sort(), want.sort());
});

test('wasix-gnupg: libgcrypt has no version ceiling, because the patch keeps the names of Curve448 key files', () => {
  assert.deepEqual(renovate.packageRules.filter((r) => r.allowedVersions && r.matchDepNames?.includes('libgcrypt')), []);
  const patch = readFileSync(join(pkg, 'patches/libgcrypt-wasi.patch'), 'utf8');
  assert.match(patch, /^   if \(dialect == ECC_DIALECT_SAFECURVE\)\n     \{\n-      maybe_uncompress = 0;\n\+      maybe_uncompress = mpi_get_nbits \(values\[0\]\) == 448;$/m);
});

test('wasix-gnupg: patch names carry no version, so an upstream bump can not leave one out', () => {
  const patches = readdirSync(join(pkg, 'patches')).filter((f) => f.endsWith('.patch'));
  assert.ok(patches.length > 0);
  for (const f of patches) {
    assert.ok(['gnupg', ...LIBRARIES].some((n) => f.startsWith(`${n}-`)), `${f}: build.sh applies patches/<source>-*.patch`);
    assert.doesNotMatch(f, /\d+\.\d+/, f);
  }
  const { patches: covered } = JSON.parse(readFileSync(join(pkg, 'cert/meta.json'), 'utf8'));
  assert.deepEqual(Object.keys(covered ?? {}).sort(), patches.sort());
});
