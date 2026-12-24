import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { allowedPaths, refresh, strayPaths, touchesUnkernel } from '../renovate-refresh.mjs';
import { inlineJson, replaceJsonBlock, replaceSizeLine, replaceToken, writes } from '../refresh-unkernel-meta.mjs';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(scripts, 'test/fixtures/unkernel-261128');
const A = '0.2.0-261127-3b71fa5';
const B = '0.2.0-261128-df6d726';
const REAL = {
  tgz: '0ebeec77c56961336cf2714de33e24566aaf940d55ea3b19fa4b08f642c16dfd',
  integrity: 'sha512-nr1ci+83I3Fyfgkiem+Qyr3Eu8/ruk7Gw1IQJ+w+aU+ZVRiCIGG/1v5D1M4Keee3wmbTz9QqGNLZx1ZSHhlDOg==',
  distros: '0fb080f99d7703149977393d5e275f1421e6c1d1b146a9dfa1fd87a24fa31e9e',
  alpine: { sha256: '9d6c94d4bede21d514c1648d82a148b9033445de5e9cf2016ac1ba272b8ce961', size: 4046848, text: '4,046,848 bytes (4 MB' },
  debian: { sha256: '220c005af53267f26ab23afe540ca1ae8416463012f9ed1b7de2d19f0e055ab9', size: 77783040, text: '77,783,040 bytes (78 MB' },
};
const RECIPES = ['slicc-alpine', 'slicc-debian', 'unkernel'];
const GH = `https://github.com/pithings/unkernel/releases/download/v${B}`;
const TGZ = `https://registry.npmjs.org/unkernel/-/unkernel-${B}.tgz`;
const DOC = `https://registry.npmjs.org/unkernel/${B}`;
const RENOVATE = { email: '29139614+renovate[bot]@users.noreply.github.com', login: 'renovate[bot]' };
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', env }).trim();
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sri = (b) => `sha512-${createHash('sha512').update(b).digest('base64')}`;

const CURL = `#!/bin/sh
out=
url=
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out=$2; shift 2 ;;
    --retry|--retry-delay|-H) shift 2 ;;
    -*) shift ;;
    *) url=$1; shift ;;
  esac
done
printf '%s\\n' "$url" >> "$STUB_CURL_LOG"
file="$STUB_CURL_ROOT/\${url#https://}"
if [ ! -f "$file" ]; then echo "curl: (22) The requested URL returned error: 404" >&2; exit 22; fi
if [ -n "$out" ]; then cp "$file" "$out"; else cat "$file"; fi
`;

const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
const FILES = walk(join(FIX, 'before')).map((p) => relative(join(FIX, 'before'), p)).sort();
const META = ['packages/slicc-alpine/package/LICENSE', 'packages/slicc-alpine/package/README.md', 'packages/slicc-alpine/package/package.json', 'packages/slicc-debian/package/LICENSE', 'packages/slicc-debian/package/README.md', 'packages/slicc-debian/package/package.json', 'packages/unkernel/cert/meta.json', 'packages/unkernel/package/README.md', 'packages/unkernel/package/package.json'];

function lineDiffs(got, want) {
  const out = [];
  for (const f of Object.keys(want)) {
    const g = String(got[f]).split('\n');
    const w = want[f].split('\n');
    for (let i = 0; i < Math.max(g.length, w.length); i++) if (g[i] !== w[i]) out.push(`${f}:${i + 1}: ${JSON.stringify(g[i])} != ${JSON.stringify(w[i])}`);
  }
  return out;
}

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'unkernel-meta-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const BUMP = ['504accf4.diff', 'bbc88c55.diff', 'a88a263c.diff'];
const TODAY = ['504accf4.diff', 'bbc88c55.diff', ['a88a263c.diff', 'packages/unkernel/recipe.yaml']];

function tree(dir, diffs) {
  cpSync(join(FIX, 'before'), dir, { recursive: true });
  for (const d of diffs) {
    const [file, include] = [].concat(d);
    execFileSync('git', ['apply', ...(include ? [`--include=${include}`] : []), join(FIX, file)], { cwd: dir, env, stdio: 'pipe' });
  }
  return Object.fromEntries(FILES.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
}

function swap(files, pairs) {
  const out = {};
  for (const [f, text] of Object.entries(files)) {
    out[f] = pairs.reduce((t, [from, to]) => {
      assert.notEqual(from, to);
      return t.split(from).join(to);
    }, text);
  }
  return out;
}

function release(t, over = {}) {
  const dir = scratch(t);
  const ours = JSON.parse(readFileSync(join(FIX, 'before/packages/unkernel/package/package.json'), 'utf8'));
  const { './distros.json': _, ...exports } = ours.exports;
  const up = { name: 'unkernel', version: B, license: ours.license, type: 'module', exports, types: ours.types, ...over.upstream };
  mkdirSync(join(dir, 'tgz/package'), { recursive: true });
  writeFileSync(join(dir, 'tgz/package/package.json'), `${JSON.stringify(up, null, 2)}\n`);
  execFileSync('tar', ['-czf', join(dir, 'unkernel.tgz'), '-C', join(dir, 'tgz'), 'package']);
  const tgz = readFileSync(join(dir, 'unkernel.tgz'));
  const img = { alpine: Buffer.from(`alpine.erofs of unkernel v${B}, a fixture\n`), debian: Buffer.from(`debian.erofs of unkernel v${B}, a fixture image\n`) };
  const entry = (name, image) => ({ name, file: `${name}.erofs`, size: img[name].length, sha256: sha(img[name]), image, ...over[name] });
  const index = { abi: 4, base: 'base-3d0b295ec4a7926a', distros: [entry('alpine', 'alpine-3.24.4-67cbd790ef2e3107'), entry('debian', 'debian-13.7-d52108f96c62d403')], ...over.index };
  const distros = Buffer.from(`${JSON.stringify(index, null, '\t')}\n`);
  const served = {
    [TGZ]: tgz,
    [DOC]: Buffer.from(JSON.stringify({ name: 'unkernel', version: B, dist: { integrity: sri(tgz), tarball: TGZ } })),
    [`${GH}/distros.json`]: distros,
    [`${GH}/alpine.erofs`]: over.served?.alpine ?? img.alpine,
    [`${GH}/debian.erofs`]: over.served?.debian ?? img.debian,
  };
  const www = join(dir, 'www');
  for (const [url, bytes] of Object.entries(served)) {
    const file = join(www, url.replace(/^https:\/\//, ''));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'curl'), CURL);
  chmodSync(join(bin, 'curl'), 0o755);
  const log = join(dir, 'curl.log');
  writeFileSync(log, '');
  for (const d of ['alpine', 'debian']) assert.ok(img[d].length < 5e5, 'a fixture image rounds to 0 MB');
  const pins = [
    [REAL.tgz, sha(tgz)],
    [REAL.integrity, sri(tgz)],
    [REAL.distros, sha(distros)],
    [REAL.alpine.sha256, sha(over.served?.alpine ?? img.alpine)],
    [REAL.debian.sha256, sha(over.served?.debian ?? img.debian)],
  ];
  const sizes = ['alpine', 'debian'].flatMap((d) => [
    [`"size": ${REAL[d].size}`, `"size": ${img[d].length}`],
    [REAL[d].text, `${img[d].length.toLocaleString('en-US')} bytes (0 MB`],
  ]);
  return {
    env: { PATH: `${bin}:${process.env.PATH}`, STUB_CURL_ROOT: www, STUB_CURL_LOG: log, HOMESCOOP_FETCH_RETRY: '0' },
    fetched: () => readFileSync(log, 'utf8').split('\n').filter(Boolean),
    expected: () => swap(tree(join(scratch(t), 'x'), BUMP), [...pins, ...sizes]),
    stale: () => swap(tree(join(scratch(t), 's'), TODAY), pins),
  };
}

function withEnv(over, fn) {
  const saved = Object.fromEntries(Object.keys(over).map((k) => [k, process.env[k]]));
  Object.assign(process.env, over);
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function repo(t) {
  const dir = scratch(t);
  const seed = join(dir, 'seed');
  mkdirSync(join(seed, 'scripts'), { recursive: true });
  for (const f of readdirSync(scripts)) if (statSync(join(scripts, f)).isFile()) copyFileSync(join(scripts, f), join(seed, 'scripts', f));
  cpSync(join(FIX, 'before'), seed, { recursive: true });
  writeFileSync(join(seed, 'README.md'), '# r\n\n<!-- packages:start (generated by scripts/readme-table.mjs --write; do not edit) -->\n<!-- packages:end -->\n');
  git(seed, 'init', '-q');
  execFileSync(process.execPath, ['scripts/readme-table.mjs', '--write'], { cwd: seed, stdio: 'ignore' });
  copyFileSync(join(scripts, '../renovate.json'), join(seed, 'renovate.json'));
  git(seed, 'add', '--', 'scripts', 'packages', 'README.md', 'renovate.json');
  git(seed, 'commit', '-qm', 'base');
  git(seed, 'checkout', '-qb', 'renovate/unkernel-0.x');
  git(seed, 'apply', join(FIX, '504accf4.diff'));
  git(seed, 'add', '--', ...RECIPES.map((p) => `packages/${p}/recipe.yaml`));
  execFileSync('git', ['-c', 'user.name=renovate[bot]', '-c', `user.email=${RENOVATE.email}`, 'commit', '-qm', `chore(deps): update dependency unkernel to v${B}`], { cwd: seed, env });
  git(seed, 'checkout', '-q', 'main');
  writeFileSync(join(seed, 'NOTES.md'), 'later on main\n');
  git(seed, 'add', '--', 'NOTES.md');
  git(seed, 'commit', '-qm', 'later');
  const origin = join(dir, 'origin.git');
  git(dir, 'clone', '-q', '--bare', seed, origin);
  const clone = join(dir, 'clone');
  git(dir, 'clone', '-q', origin, clone);
  return { origin, clone, head: git(origin, 'rev-parse', 'renovate/unkernel-0.x') };
}

const pr = (head) => ({
  number: 2407,
  author: { login: 'app/renovate' },
  isDraft: false,
  isCrossRepository: false,
  headRefName: 'renovate/unkernel-0.x',
  headRefOid: head,
  files: RECIPES.map((p) => ({ path: `packages/${p}/recipe.yaml` })),
  commits: [{ authors: [RENOVATE] }],
  statusCheckRollup: [{ name: 'recipe-sha', status: 'COMPLETED', conclusion: 'FAILURE' }],
  comments: [],
});

function today(cwd, rel) {
  const run = (...a) => {
    const r = spawnSync(process.execPath, a, { cwd, encoding: 'utf8', env: { ...process.env, ...rel.env, RECIPE_SHA_BASE: 'origin/main' } });
    assert.equal(r.status, 0, `${a.join(' ')}\n${r.stdout}${r.stderr}`);
  };
  for (const p of RECIPES) {
    run('scripts/refresh-recipe-sha.mjs', p);
    run('scripts/sync-package-version.mjs', p, '--write');
  }
  run('scripts/readme-table.mjs', '--write');
}

const meta = (cwd, rel) => spawnSync(process.execPath, ['scripts/refresh-unkernel-meta.mjs'], { cwd, encoding: 'utf8', env: { ...process.env, ...rel.env } });
const read = (cwd) => Object.fromEntries(FILES.map((f) => [f, readFileSync(join(cwd, f), 'utf8')]));

test('the fixture is the 261127 → 261128 bump: Renovate\'s commit, the refresh\'s and a88a263c\'s metadata, with the real hashes the fixture stands in for', (t) => {
  const real = tree(join(scratch(t), 'x'), BUMP);
  const all = Object.values(real).join('\n');
  for (const v of [REAL.tgz, REAL.integrity, REAL.distros, REAL.alpine.sha256, REAL.debian.sha256, REAL.alpine.text, REAL.debian.text, `"size": ${REAL.debian.size}`]) assert.ok(all.includes(v), v);
  assert.equal(JSON.parse(real['packages/unkernel/package/package.json']).slicc.unkernel.base, 'base-3d0b295ec4a7926a');
  const diffed = readFileSync(join(FIX, 'a88a263c.diff'), 'utf8').match(/^diff --git a\/(\S+)/gm).map((l) => l.slice('diff --git a/'.length)).sort();
  assert.deepEqual(diffed, [...META, 'packages/unkernel/recipe.yaml'].sort());
});

test('renovate-refresh replays the 261127 → 261128 bump: one push with exactly a88a263c\'s metadata (the fixture images\' sha256 and size, the fixture tarball\'s integrity)', (t) => {
  const rel = release(t);
  const r0 = repo(t);
  const r = withEnv(rel.env, () => refresh(r0.clone, pr(r0.head), { dryRun: false }));
  assert.equal(r.pushed, true, `${r.hand || r.error}\n${r.log || ''}`);
  const tip = git(r0.origin, 'rev-parse', 'renovate/unkernel-0.x');
  assert.equal(tip, r.sha);
  const pushed = Object.fromEntries(FILES.map((f) => [f, execFileSync('git', ['show', `${tip}:${f}`], { cwd: r0.origin, encoding: 'utf8', env })]));
  assert.deepEqual(lineDiffs(pushed, rel.expected()), []);
  const touched = git(r0.origin, 'diff', '--name-only', `${tip}~1`, tip).split('\n').sort();
  assert.deepEqual(touched, ['README.md', ...RECIPES.map((p) => `packages/${p}/recipe.yaml`), ...META].sort());
  assert.match(git(r0.origin, 'log', '-1', '--format=%B', tip), /^ {2}node scripts\/refresh-unkernel-meta\.mjs$/m);
  assert.ok(rel.fetched().filter((u) => u.endsWith('.erofs')).length >= 4, 'refresh-recipe-sha and the metadata refresh each download the images');
});

test('NEGATIVE: today\'s refresh (refresh-recipe-sha, sync-package-version, readme-table) gets a88a263c\'s recipe.yaml but leaves its nine metadata files stale', (t) => {
  const rel = release(t);
  const r0 = repo(t);
  git(r0.clone, 'checkout', '-q', 'renovate/unkernel-0.x');
  today(r0.clone, rel);
  const got = read(r0.clone);
  const want = rel.expected();
  assert.deepEqual(lineDiffs(got, rel.stale()), []);
  for (const f of FILES) {
    if (META.includes(f)) assert.notEqual(got[f], want[f], `${f} should still be stale`);
    else assert.equal(got[f], want[f], f);
  }
  const engine = JSON.parse(got['packages/unkernel/package/package.json']);
  assert.equal(engine.homescoop.source, `unkernel@${A}`);
  assert.equal(engine.slicc.unkernel.base, 'base-1790052c697a11d3');
  for (const d of ['alpine', 'debian']) {
    const m = JSON.parse(got[`packages/slicc-${d}/package/package.json`]);
    assert.equal(m.homescoop.source, `pithings/unkernel@v${A} ${d}.erofs`);
    assert.equal(m.slicc.rootfs.base, 'base-1790052c697a11d3');
    assert.match(got[`packages/slicc-${d}/package/LICENSE`], new RegExp(`at tag v${A.replace(/\./g, '\\.')}\\.`));
  }
  const r = meta(r0.clone, rel);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`^unkernel-meta: PASS unkernel ${B}: 9 files refreshed$`, 'm'));
  assert.deepEqual(lineDiffs(read(r0.clone), want), [], 'the metadata refresh on top of today\'s gives a88a263c');
  const again = meta(r0.clone, rel);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(again.stdout, new RegExp(`^unkernel-meta: PASS unkernel ${B}: the metadata is current$`, 'm'));
  assert.deepEqual(lineDiffs(read(r0.clone), want), []);
});

test('an image whose sha256 is not the one distros.json names fails closed: nothing is pushed and the files stay as they were', (t) => {
  const other = Buffer.from('debian.erofs, some other bytes\n');
  const rel = release(t, { served: { debian: other } });
  const r0 = repo(t);
  const r = withEnv(rel.env, () => refresh(r0.clone, pr(r0.head), { dryRun: false }));
  assert.equal(r.pushed, undefined);
  assert.equal(r.hand, 'refresh-unkernel-meta.mjs failed');
  assert.match(r.log, new RegExp(`unkernel-meta: FAIL distros\\.json says debian\\.erofs is \\d+ bytes, sha256 [0-9a-f]{64}; ${GH.replace(/[.]/g, '\\.')}/debian\\.erofs is ${other.length} bytes, sha256 ${sha(other)}\\. Nothing was written\\.`));
  assert.equal(git(r0.origin, 'rev-parse', 'renovate/unkernel-0.x'), r0.head);
  git(r0.clone, 'checkout', '-q', 'renovate/unkernel-0.x');
  today(r0.clone, rel);
  const was = read(r0.clone);
  const m = meta(r0.clone, rel);
  assert.equal(m.status, 1, m.stdout + m.stderr);
  assert.match(m.stdout, /^unkernel-meta: FAIL distros\.json says debian\.erofs .*\. Nothing was written\.$/m);
  assert.deepEqual(read(r0.clone), was);
});

test('every other mismatch with what build.sh checks fails closed and writes nothing', (t) => {
  const cases = [
    ['an image size distros.json does not give', { debian: { size: 7 } }, null, /distros\.json says debian\.erofs is 7 bytes/],
    ['an abi that moved', { index: { abi: 5 } }, null, /distros\.json's abi moved from 4 to 5/],
    ['a distro version that moved', { alpine: { image: 'alpine-3.24.5-67cbd790ef2e3107' } }, null, /the alpine image moved from alpine 3\.24\.4 to alpine 3\.24\.5/],
    ['an image id that is not <distro>-<version>-<hex>', { debian: { image: 'debian' } }, null, /image id "debian" is not debian-<version>-<hex>/],
    ['a distros.json entry build.sh refuses', { index: { distros: [{ name: 'alpine', file: 'x.erofs', sha256: 'a'.repeat(64) }] } }, null, /distros\.json entry/],
    ['a tarball of another version', { upstream: { version: A } }, null, new RegExp(`is unkernel@${A}, not unkernel@${B}`)],
    ['upstream exports that moved', { upstream: { exports: { '.': './dist/web.mjs' } } }, null, /upstream's exports moved/],
    ['a stale source.integrity', {}, (cwd) => {
      const p = join(cwd, 'packages/unkernel/recipe.yaml');
      writeFileSync(p, readFileSync(p, 'utf8').replace(/integrity: "[^"]+"/, `integrity: "${sri(Buffer.from('x'))}"`));
    }, /the recipe's source\.integrity is sha512-.*\(run refresh-recipe-sha\.mjs unkernel first\)/],
    ['a recipe behind the others', {}, (cwd) => {
      const p = join(cwd, 'packages/slicc-debian/recipe.yaml');
      writeFileSync(p, readFileSync(p, 'utf8').replace(`version: "${B}"`, `version: "${A}"`));
    }, new RegExp(`slicc-debian is at ${A}, unkernel at ${B}`)],
    ['a newer image than the one updates.json updates', {}, (cwd) => {
      writeFileSync(join(cwd, 'packages/slicc-debian/updates.json'), `${JSON.stringify({ base: 'debian-13.0-0000000000000000' }, null, 2)}\n`);
    }, /slicc-debian\/updates\.json updates debian-13\.0-0000000000000000, and unkernel .* brings debian-.*: remove it if the new image has those updates/],
    ['a README size line that is not package.json\'s', {}, (cwd) => {
      const p = join(cwd, 'packages/slicc-debian/package/README.md');
      writeFileSync(p, readFileSync(p, 'utf8').replace('77,819,904 bytes', '77,000,000 bytes'));
    }, /has 0 "The image, 77,819,904 bytes \(N MB" lines/],
  ];
  for (const [label, over, edit, why] of cases) {
    const rel = release(t, over);
    const dir = join(scratch(t), 'repo');
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    for (const f of ['read-recipe.mjs', 'refresh-unkernel-meta.mjs']) copyFileSync(join(scripts, f), join(dir, 'scripts', f));
    const stale = rel.stale();
    for (const [f, text] of Object.entries(stale)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), text);
    }
    if (edit) edit(dir);
    const was = read(dir);
    const r = meta(dir, rel);
    assert.equal(r.status, 1, `${label}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, new RegExp(`^unkernel-meta: FAIL .*${why.source}.*Nothing was written\\.$`, 'm'), label);
    assert.deepEqual(read(dir), was, `${label}: wrote nothing`);
  }
});

test('only a bump of unkernel, slicc-alpine or slicc-debian runs the metadata refresh or may write cert/meta.json and LICENSE', () => {
  assert.equal(touchesUnkernel(['fx']), false);
  assert.equal(touchesUnkernel(['fx', 'slicc-debian']), true);
  assert.deepEqual(writes('fx'), []);
  assert.deepEqual(strayPaths(['packages/fx/cert/meta.json', 'packages/fx/package/LICENSE', 'packages/fx/package/package.json'], ['fx']), ['packages/fx/cert/meta.json', 'packages/fx/package/LICENSE']);
  assert.deepEqual(strayPaths(META, RECIPES), []);
  assert.deepEqual(strayPaths(META, ['slicc-alpine']), META.filter((p) => !p.startsWith('packages/slicc-alpine/')));
  assert.ok(!allowedPaths(['unkernel']).has('packages/unkernel/cert/NEGATIVE.md'));
  assert.ok(!allowedPaths(['unkernel']).has('packages/unkernel/package/LICENSE'), "wasm-unkernel's LICENSE is upstream's, not ours to rewrite");
});

test('the text rewrites keep their boundaries and layout, or refuse', () => {
  assert.equal(replaceToken(`\`unkernel@${A}\`, @ai-ecoverse/wasm-unkernel@${A}-1, unkernel@${A}-1 and unkernel@${A}.`, `unkernel@${A}`, `unkernel@${B}`), `\`unkernel@${B}\`, @ai-ecoverse/wasm-unkernel@${A}-1, unkernel@${A}-1 and unkernel@${B}.`);
  assert.equal(inlineJson({ abi: 4, base: 'b' }), '{ "abi": 4, "base": "b" }');
  assert.equal(replaceJsonBlock('x\n```json\n{ "a": 1 }\n```\n', { a: 2 }, 'R'), 'x\n```json\n{ "a": 2 }\n```\n');
  assert.equal(replaceJsonBlock('```json\n{\n  "a": 1\n}\n```', { a: 2 }, 'R'), '```json\n{\n  "a": 2\n}\n```');
  assert.throws(() => replaceJsonBlock('```json\n{"a": 1}\n```', { a: 2 }, 'R'), /R's json block is not laid out/);
  assert.throws(() => replaceJsonBlock('```json\n{ "b": 1 }\n```', { a: 2 }, 'R'), /R's json block has the keys b, not a/);
  assert.throws(() => replaceJsonBlock('```json\n{ "a": 1 }\n```\n```json\n{ "a": 1 }\n```', { a: 2 }, 'R'), /R has 2 json blocks/);
  assert.throws(() => replaceJsonBlock('```json\nnope\n```', { a: 2 }, 'R'), /R's json block is not JSON/);
  assert.equal(replaceSizeLine('| The image, 77,819,904 bytes (78 MB, 216 MB of files) |', 77819904, 4046848, 'R'), '| The image, 4,046,848 bytes (4 MB, 216 MB of files) |');
  assert.throws(() => replaceSizeLine('The image, 77,819,904 bytes (74 MB)', 77819904, 1, 'R'), /R gives 77,819,904 bytes as 74 MB, not 78/);
});
