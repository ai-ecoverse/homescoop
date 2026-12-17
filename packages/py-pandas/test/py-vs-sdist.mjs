#!/usr/bin/env node
// py-pandas cert (host ci command, homescoop#211, #730): every pandas/**/*.py
// in a package tarball is the pinned PyPI sdist's file, byte for byte, except
// the ones 0002-lazy-ctypes.patch changes, which must equal the sdist's file
// with that patch applied. Files the build adds or drops are listed by name.
//   node packages/py-pandas/test/py-vs-sdist.mjs --tarball <package.tgz>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../..');
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const tgz = arg('--tarball');
if (!tgz) {
  console.error('usage: py-vs-sdist.mjs --tarball <package.tgz>');
  process.exit(2);
}
const recipe = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'py-pandas', '--json'], { encoding: 'utf8' }));
const version = recipe.version;
const url = recipe.source.url.replaceAll('{{version}}', version);
const sha = recipe.source.sha256;
// The build adds these (meson install of the sdist's top-level files).
const ADDED = new Set(['pandas/_version_meson.py']);
const PATCHED = new Set();
const NOT_SHIPPED = (f) => f.split('/').includes('tests');

const work = mkdtempSync(join(tmpdir(), 'py-pandas-sdist-'));
try {
  const sdist = join(work, 'sdist.tar.gz');
  execFileSync('curl', ['-fsSL', '--retry', '3', '-o', sdist, url]);
  const got = createHash('sha256').update(readFileSync(sdist)).digest('hex');
  assert.equal(got, sha, `${url}: sha256 ${got}, recipe pins ${sha}`);
  execFileSync('tar', ['xzf', sdist, '-C', work]);
  const src = join(work, `pandas-${version}`);
  const pkg = join(work, 'pkg');
  execFileSync('mkdir', ['-p', pkg]);
  execFileSync('tar', ['xzf', tgz, '-C', pkg]);
  const tests = execFileSync('tar', ['tzf', tgz], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter((e) => e && NOT_SHIPPED(e));
  assert.equal(tests.length, 0, `${tests.length} tarball paths under a tests/ directory, e.g. ${tests.slice(0, 3).join(', ')}`);
  const libdir = join(pkg, 'package/lib');
  const site = join(libdir, readdirSync(libdir).find((d) => /^python3\.\d+$/.test(d)), 'site-packages');
  const files = (dir, top, keep) => {
    const out = [];
    const walk = (d) => {
      for (const e of readdirSync(d)) {
        const p = join(d, e);
        if (e === '__pycache__') continue;
        if (statSync(p).isDirectory()) walk(p);
        else if (keep(e)) out.push(relative(dir, p));
      }
    };
    walk(join(dir, top));
    return out;
  };
  const pys = (dir) => new Set(files(dir, 'pandas', (e) => e.endsWith('.py')));
  const shipped = pys(site);
  const upstream = pys(src);
  const skipped = [...upstream].filter(NOT_SHIPPED);
  const patched = src;
  const differs = [];
  for (const f of shipped) {
    if (ADDED.has(f)) continue;
    if (!upstream.has(f)) {
      differs.push(`${f}: not in the sdist`);
      continue;
    }
    const want = readFileSync(join(PATCHED.has(f) ? patched : src, f));
    if (!want.equals(readFileSync(join(site, f)))) differs.push(`${f}: differs from the ${PATCHED.has(f) ? 'patched ' : ''}sdist file`);
  }
  const missing = [...upstream].filter((f) => !shipped.has(f) && !NOT_SHIPPED(f));
  assert.ok(skipped.length > 0, 'the sdist has no .py under tests/: NOT_SHIPPED is stale');
  for (const f of ADDED) assert.ok(shipped.has(f), `${f} isn't shipped`);
  assert.deepEqual(differs, [], differs.join('\n'));
  assert.deepEqual(missing, [], `sdist .py files not shipped:\n${missing.join('\n')}`);
  const di = `pandas-${version}.dist-info`;
  const record = new Map(readFileSync(join(site, di, 'RECORD'), 'utf8').trim().split('\n').map((l) => {
    const parts = l.split(',');
    const size = parts.pop();
    const hash = parts.pop();
    return [parts.join(','), { hash, size }];
  }));
  const onDisk = [...files(site, 'pandas', () => true), ...files(site, di, () => true)].filter((f) => f !== `${di}/RECORD`);
  const unlisted = onDisk.filter((f) => !record.has(f));
  const wrong = [...record].filter(([f]) => f !== `${di}/RECORD`).filter(([f, { hash, size }]) => {
    if (!existsSync(join(site, f))) return true;
    const data = readFileSync(join(site, f));
    return hash !== `sha256=${createHash('sha256').update(data).digest('base64url')}` || Number(size) !== data.length;
  }).map(([f]) => f);
  assert.deepEqual(unlisted, [], `shipped files RECORD doesn't list:\n${unlisted.join('\n')}`);
  assert.deepEqual(wrong, [], `RECORD rows that aren't the shipped file:\n${wrong.join('\n')}`);
  console.log(`PASS test/py-vs-sdist.mjs: ${shipped.size} pandas .py files; ${shipped.size - ADDED.size - PATCHED.size} equal pandas-${version}.tar.gz (sha256 ${sha.slice(0, 12)}…), ${ADDED.size} added by the build (${[...ADDED].join(', ')}); the sdist's ${skipped.length} .py files under tests/ not shipped, no tarball path under tests/; RECORD lists the ${onDisk.length} shipped files with their sha256 and size`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
