#!/usr/bin/env node
// py-matplotlib cert (host ci command, homescoop#211 A5): every .py under
// matplotlib/, mpl_toolkits/ and pylab.py in a package tarball is the pinned
// PyPI sdist's file (under lib/), byte for byte. Files the build adds are listed.
//   node packages/py-matplotlib/test/py-vs-sdist.mjs --tarball <package.tgz>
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
const recipe = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'py-matplotlib', '--json'], { encoding: 'utf8' }));
const version = recipe.version;
const url = recipe.source.url.replaceAll('{{version}}', version);
const sha = recipe.source.sha256;
// The build adds these (meson install of the sdist's top-level files).
const ADDED = new Set(process.env.MPL_ADDED ? process.env.MPL_ADDED.split(',') : ['matplotlib/_version.py']);
const PATCHED = new Set();
const inTests = (f) => f.split('/').slice(0, -1).includes('tests');

const work = mkdtempSync(join(tmpdir(), 'py-matplotlib-sdist-'));
try {
  const sdist = join(work, 'sdist.tar.gz');
  execFileSync('curl', ['-fsSL', '--retry', '3', '-o', sdist, url]);
  const got = createHash('sha256').update(readFileSync(sdist)).digest('hex');
  assert.equal(got, sha, `${url}: sha256 ${got}, recipe pins ${sha}`);
  execFileSync('tar', ['xzf', sdist, '-C', work]);
  const src = join(work, `matplotlib-${version}`, 'lib');
  const pkg = join(work, 'pkg');
  execFileSync('mkdir', ['-p', pkg]);
  execFileSync('tar', ['xzf', tgz, '-C', pkg]);
  const libdir = join(pkg, 'package/lib');
  const site = join(libdir, readdirSync(libdir).find((d) => /^python3\.\d+$/.test(d)), 'site-packages');
  const pys = (dir) => {
    const out = [];
    const walk = (d) => {
      for (const e of readdirSync(d)) {
        const p = join(d, e);
        if (e === '__pycache__') continue;
        if (statSync(p).isDirectory()) walk(p);
        else if (e.endsWith('.py')) out.push(relative(dir, p));
      }
    };
    for (const top of ['matplotlib', 'mpl_toolkits']) walk(join(dir, top));
    if (existsSync(join(dir, 'pylab.py'))) out.push('pylab.py');
    return new Set(out);
  };
  const shipped = pys(site);
  const sdistPys = [...pys(src)];
  const sdistTests = sdistPys.filter(inTests);
  const upstream = new Set(sdistPys.filter((f) => !inTests(f)));
  const entries = execFileSync('tar', ['tzf', tgz], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').filter(Boolean);
  const record = readdirSync(site).filter((d) => d.endsWith('.dist-info')).flatMap((d) => readFileSync(join(site, d, 'RECORD'), 'utf8').split('\n').filter(Boolean).map((l) => l.split(',')[0]));
  const testEntries = entries.filter(inTests);
  const testRecord = record.filter(inTests);
  assert.ok(sdistTests.length > 0, `matplotlib-${version}.tar.gz's lib/ has no .py files under tests/`);
  assert.ok(record.length > 0, 'the tarball has no dist-info RECORD rows');
  assert.equal(testEntries.length, 0, `${testEntries.length} tarball entries under a tests/ directory, e.g.\n${testEntries.slice(0, 10).join('\n')}`);
  assert.equal(testRecord.length, 0, `${testRecord.length} RECORD rows under a tests/ directory, e.g.\n${testRecord.slice(0, 10).join('\n')}`);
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
  const missing = [...upstream].filter((f) => !shipped.has(f));
  for (const f of ADDED) assert.ok(shipped.has(f), `${f} isn't shipped`);
  assert.deepEqual(differs, [], differs.join('\n'));
  assert.deepEqual(missing, [], `sdist .py files not shipped:\n${missing.join('\n')}`);
  console.log(`PASS test/py-vs-sdist.mjs: ${shipped.size} matplotlib/mpl_toolkits/pylab .py files; ${shipped.size - ADDED.size} equal matplotlib-${version}.tar.gz's lib/ (sha256 ${sha.slice(0, 12)}…), ${ADDED.size} added by the build (${[...ADDED].join(', ')}); ${sdistTests.length} sdist .py files under tests/ left out; none of ${entries.length} tarball entries and ${record.length} RECORD rows is under a tests/ directory`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
