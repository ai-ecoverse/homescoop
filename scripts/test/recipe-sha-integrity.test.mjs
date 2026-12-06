import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const A = '0.2.0-261127-3b71fa5';
const B = '0.2.0-261128-df6d726';
const TGZ = 'https://registry.npmjs.org/unkernel/-/unkernel-{{version}}.tgz';
const DISTROS = 'https://github.com/pithings/unkernel/releases/download/v{{version}}/distros.json';
const GH_TGZ = 'https://github.com/pithings/unkernel/releases/download/v{{version}}/unkernel-{{version}}.tgz';
const at = (url, v) => url.split('{{version}}').join(v);
const docUrl = (v) => `https://registry.npmjs.org/unkernel/${v}`;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sri = (b) => `sha512-${createHash('sha512').update(b).digest('base64')}`;
const tgz = (v) => gzipSync(Buffer.from(`unkernel ${v} tarball\n`));
const distros = (v) => Buffer.from(`{"abi":1,"release":"v${v}"}\n`);
const doc = (v, dist = { integrity: sri(tgz(v)), tarball: at(TGZ, v) }) => Buffer.from(JSON.stringify({ name: 'unkernel', version: v, dist }));
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', RECIPE_SHA_BASE: '', HOMESCOOP_FETCH_RETRY: '0' };
const git = (cwd, ...a) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', env }).trim();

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

const recipe = ({ version, tgzSha, integrity, distrosSha, url = TGZ, line = (v) => `  integrity: "${v}"`, extra = [] }) =>
  [
    'name: unkernel',
    'builder: host',
    'emsdk: false',
    `version: "${version}"`,
    'npm: "@ai-ecoverse/wasm-unkernel"',
    'source:',
    `  url: "${url}"`,
    `  sha256: "${tgzSha}"`,
    ...(integrity === undefined ? [] : ["  # npm's dist.integrity for this version; build.sh checks it too.", line(integrity)]),
    'sources:',
    '  distros:',
    `    url: "${DISTROS}"`,
    `    sha256: "${distrosSha}"`,
    ...extra,
    'dependencies:',
    '  build: []',
    '',
  ].join('\n');

const atA = (o = {}) => recipe({ version: A, tgzSha: sha(tgz(A)), integrity: sri(tgz(A)), distrosSha: sha(distros(A)), ...o });
const bumped = (o = {}) => atA({ version: B, ...o });
const refreshed = (o = {}) => recipe({ version: B, tgzSha: sha(tgz(B)), integrity: sri(tgz(B)), distrosSha: sha(distros(B)), ...o });
const servedB = (o = {}) => ({ [at(TGZ, B)]: tgz(B), [docUrl(B)]: doc(B), [at(DISTROS, B)]: distros(B), ...o });

function fixture({ base, head, served, allow = '', known = null, script = readFileSync(join(scripts, 'refresh-recipe-sha.mjs'), 'utf8') }) {
  const dir = mkdtempSync(join(tmpdir(), 'recipe-sha-integrity-'));
  const repo = join(dir, 'repo');
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  writeFileSync(join(repo, 'scripts/refresh-recipe-sha.mjs'), script);
  for (const f of ['read-recipe.mjs', 'source-tree.mjs']) copyFileSync(join(scripts, f), join(repo, 'scripts', f));
  if (allow) writeFileSync(join(repo, 'scripts/recipe-sha-allowlist.txt'), allow);
  if (known) writeFileSync(join(dir, 'known.json'), JSON.stringify(known));
  mkdirSync(join(repo, 'packages/unkernel'), { recursive: true });
  const yaml = join(repo, 'packages/unkernel/recipe.yaml');
  git(repo, 'init', '-q');
  writeFileSync(yaml, base);
  git(repo, 'add', '--', 'scripts', 'packages/unkernel/recipe.yaml');
  git(repo, 'commit', '-qm', 'base');
  git(repo, 'checkout', '-qb', 'pr');
  writeFileSync(yaml, head);
  git(repo, 'add', '--', 'packages/unkernel/recipe.yaml');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'head');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'curl'), CURL);
  chmodSync(join(bin, 'curl'), 0o755);
  const www = join(dir, 'www');
  for (const [url, bytes] of Object.entries(served)) {
    const file = join(www, url.replace(/^https:\/\//, ''));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  const log = join(dir, 'curl.log');
  writeFileSync(log, '');
  const run = (...extra) =>
    spawnSync(process.execPath, [join(repo, 'scripts/refresh-recipe-sha.mjs'), 'unkernel', '--base', 'main', ...extra], {
      encoding: 'utf8',
      cwd: repo,
      env: { ...env, PATH: `${bin}:${process.env.PATH}`, STUB_CURL_ROOT: www, STUB_CURL_LOG: log, ...(known ? { RECIPE_SHA_FIXTURES: join(dir, 'known.json') } : {}) },
    });
  return {
    run,
    read: () => readFileSync(yaml, 'utf8'),
    fetched: () => readFileSync(log, 'utf8').split('\n').filter(Boolean),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function withFixture(opts, fn) {
  const f = fixture(opts);
  try {
    fn(f);
  } finally {
    f.cleanup();
  }
}

test('a refresh of an npm tarball source from A to B sets sha256 and integrity, npm\'s dist.integrity checked against the download, keeping the comment and the layout', () => {
  withFixture({ base: atA(), head: bumped(), served: servedB() }, (f) => {
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(f.read(), refreshed());
    assert.ok(r.stdout.includes(`   integrity: ${sri(tgz(A))} → ${sri(tgz(B))} (npm's dist.integrity, matches the download)`), r.stdout);
    assert.match(r.stdout, /recipe-sha: PASS 1 recipe/);
    assert.deepEqual(f.fetched(), [at(TGZ, B), docUrl(B), at(DISTROS, B)]);
  });
});

test('NEGATIVE: npm\'s dist.integrity that the downloaded tarball does not hash to fails closed with both values and writes nothing', () => {
  const bad = sri(Buffer.from('another tarball\n'));
  withFixture({ base: atA(), head: bumped(), served: servedB({ [docUrl(B)]: doc(B, { integrity: bad }) }) }, (f) => {
    const r = f.run();
    assert.notEqual(r.status, 0, r.stdout);
    assert.ok(
      r.stdout.includes(`recipe-sha: FAIL unkernel: unkernel: npm's dist.integrity for unkernel@${B} is ${bad}, but ${at(TGZ, B)} hashes to ${sri(tgz(B))}. Nothing was written.`),
      r.stdout
    );
    assert.equal(f.read(), bumped());
  });
});

test('NEGATIVE: a version document that cannot vouch for the download fails closed and writes nothing', () => {
  const cases = [
    ['no version document', {}, /can't read npm's version document https:\/\/registry\.npmjs\.org\/unkernel\/0\.2\.0-261128-df6d726 \(curl: \(22\)/],
    ['not JSON', { [docUrl(B)]: Buffer.from('<html>') }, /can't read npm's version document .* \(.*JSON/],
    ['another version', { [docUrl(B)]: doc(A) }, new RegExp(`describes unkernel@${A}, not unkernel@${B}`)],
    ['no dist.integrity', { [docUrl(B)]: doc(B, { shasum: 'a'.repeat(40) }) }, new RegExp(`npm's dist.integrity for unkernel@${B} is missing`)],
    ['a sha1 integrity', { [docUrl(B)]: doc(B, { integrity: 'sha1-AAAA' }) }, /is "sha1-AAAA", not one sha256, sha384 or sha512 hash/],
  ];
  for (const [what, served, why] of cases) {
    const files = servedB(served);
    if (!Object.keys(served).length) delete files[docUrl(B)];
    withFixture({ base: atA(), head: bumped(), served: files }, (f) => {
      const r = f.run();
      assert.notEqual(r.status, 0, `${what}: ${r.stdout}`);
      assert.match(r.stdout, new RegExp(`recipe-sha: FAIL unkernel: .*${why.source}`), what);
      assert.equal(f.read(), bumped(), what);
    });
  }
});

test('NEGATIVE: main before this change (no integrity step) leaves A\'s integrity in place, as on #2407', () => {
  const now = readFileSync(join(scripts, 'refresh-recipe-sha.mjs'), 'utf8');
  const step = /^ *text = pinIntegrity\(\{[^}]*\}\);\n/gm;
  assert.equal(now.match(step)?.length, 2);
  withFixture({ base: atA(), head: bumped(), served: servedB(), script: now.replace(step, '') }, (f) => {
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(f.read(), refreshed({ integrity: sri(tgz(A)) }));
    assert.notEqual(f.read(), refreshed());
    assert.ok(!f.fetched().includes(docUrl(B)));
  });
});

test('the sha256 the old refresh wrote with A\'s integrity (#2407): --check fails on the stale integrity, the refresh sets B\'s', () => {
  const stale = refreshed({ integrity: sri(tgz(A)) });
  withFixture({ base: atA(), head: stale, served: servedB() }, (f) => {
    const check = f.run('--check');
    assert.notEqual(check.status, 0, check.stdout);
    assert.ok(check.stdout.includes(`recipe-sha: FAIL unkernel: unkernel: source.integrity ${sri(tgz(A))} != downloaded ${sri(tgz(B))} for ${at(TGZ, B)}.`), check.stdout);
    assert.equal(f.read(), stale);
    assert.ok(!f.fetched().includes(docUrl(B)));
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(f.read(), refreshed());
  });
});

test('an integrity that already matches the download is left alone without asking npm', () => {
  withFixture({ base: atA(), head: refreshed(), served: servedB() }, (f) => {
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`   integrity unchanged: ${sri(tgz(B))}`), r.stdout);
    assert.equal(f.read(), refreshed());
    assert.deepEqual(f.fetched(), [at(TGZ, B), at(DISTROS, B)]);
  });
});

test('an empty integrity is filled from npm, and one whose value also appears elsewhere is rewritten on its own line', () => {
  withFixture({ base: atA({ integrity: '' }), head: bumped({ integrity: '' }), served: servedB() }, (f) => {
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(f.read(), refreshed());
  });
  const twice = (o) => o.replace('dependencies:', `dependencies:\n  run: ["${sri(tgz(A))}"]`);
  withFixture({ base: twice(atA()), head: twice(bumped()), served: servedB() }, (f) => {
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(f.read(), twice(refreshed()));
  });
});

test('NEGATIVE: an integrity line the refresh cannot rewrite fails and writes nothing', () => {
  const bare = (v) => `  integrity: ${v}`;
  const twice = (o) => o.replace('dependencies:', `dependencies:\n  run: ["${sri(tgz(A))}"]`);
  const head = twice(bumped({ line: bare }));
  withFixture({ base: twice(atA({ line: bare })), head, served: servedB() }, (f) => {
    const r = f.run();
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stdout, /recipe-sha: FAIL unkernel: no source\.integrity line to replace/);
    assert.equal(f.read(), head);
  });
});

test('a recipe without integrity, and an integrity on a source that is not an npm tarball, refresh only sha256', () => {
  withFixture({ base: atA({ integrity: undefined }), head: bumped({ integrity: undefined }), served: servedB() }, (f) => {
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(f.read(), refreshed({ integrity: undefined }));
    assert.deepEqual(f.fetched(), [at(TGZ, B), at(DISTROS, B)]);
  });
  const gh = { url: GH_TGZ, tgzSha: sha(tgz(A)) };
  withFixture({ base: atA(gh), head: bumped(gh), served: { [at(GH_TGZ, B)]: tgz(B), [at(DISTROS, B)]: distros(B) } }, (f) => {
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(f.read(), refreshed({ url: GH_TGZ, integrity: sri(tgz(A)) }));
    assert.ok(r.stdout.includes(`   source.integrity left alone: ${at(GH_TGZ, B)} is not an npm registry tarball`), r.stdout);
    assert.deepEqual(f.fetched(), [at(GH_TGZ, B), at(DISTROS, B)]);
  });
});

test('NEGATIVE: a repack (--verify-repack) with a stale integrity fails with the repack reason and is never rewritten', () => {
  const head = refreshed({ integrity: sri(tgz(A)), extra: ['repack:', `  from: "${B}-1"`] });
  withFixture({ base: atA(), head, served: servedB() }, (f) => {
    const r = f.run('--verify-repack');
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stdout, new RegExp(`recipe-sha: FAIL unkernel: unkernel: source\\.integrity ${sri(tgz(A)).replace(/[+/]/g, '\\$&')} != downloaded .* This recipe is a repack`));
    assert.equal(f.read(), head);
    assert.ok(!f.fetched().includes(docUrl(B)));
  });
});

test('an allowlisted repack lists a stale integrity among its known mismatches', () => {
  const head = refreshed({ integrity: sri(tgz(A)), extra: ['repack:', `  from: "${B}-1"`] });
  const allow = 'unkernel #2409 known stale integrity\n';
  withFixture({ base: atA(), head, served: servedB(), allow, known: { issues: { 2409: 'OPEN' }, attested: { unkernel: false } } }, (f) => {
    const r = f.run('--verify-repack');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`known unkernel: repack of ${B}-1, allowlisted (unkernel #2409 known stale integrity): source.integrity ${sri(tgz(A))} != downloaded ${sri(tgz(B))}`), r.stdout);
    assert.equal(f.read(), head);
  });
});
