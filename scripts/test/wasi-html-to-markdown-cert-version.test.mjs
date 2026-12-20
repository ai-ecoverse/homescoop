import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recipePins, versionStdout } from '../../packages/wasi-html-to-markdown/cert/lib/version.mjs';
import { checkBuildDate, committerDate, isoSeconds } from '../../packages/wasi-html-to-markdown/test/build-date.mjs';

const pkg = new URL('../../packages/wasi-html-to-markdown/', import.meta.url);
const read = (f) => readFileSync(new URL(f, pkg), 'utf8');
const recipe = read('recipe.yaml');
const published = 'html2markdown\n\nGitVersion:  2.5.2\nGitCommit:   290df46a279e3d7d9011dbbb199658dfcb5ec272\nBuildDate:   2026-06-07T12:48:53Z\n';
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const listed = (sub, keep) => readdirSync(new URL(sub, pkg)).filter(keep).map((f) => `${sub}${f}`);
const pinnable = [
  ...listed('cert/', (f) => f.endsWith('.mjs') || f === 'meta.json'),
  ...listed('cert/lib/', (f) => f.endsWith('.mjs')),
  ...listed('test/', (f) => f.endsWith('.mjs')),
];

const bump = (text, { version, commit, date }) => {
  const was = recipePins(text);
  return text
    .replace(`version: "${was.version}"`, `version: "${version}"`)
    .split(was.commit).join(commit)
    .replace(`date: "${was.date}"`, `date: "${date}"`);
};

function upstream () {
  const dir = mkdtempSync(join(tmpdir(), 'wasi-html-to-markdown-up-'));
  const git = (when, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...env, GIT_AUTHOR_DATE: when.author, GIT_COMMITTER_DATE: when.committer },
  }).trim();
  const at = { author: '2026-06-01T00:00:00Z', committer: '2026-06-07T12:48:53Z' };
  git(at, 'init', '-q');
  writeFileSync(join(dir, 'a'), '1\n');
  git(at, 'add', 'a');
  git(at, 'commit', '-qm', 'v2.5.2');
  const v252 = git(at, 'rev-parse', 'HEAD');
  writeFileSync(join(dir, 'a'), '2\n');
  git({ author: '2026-12-01T00:00:00Z', committer: '2026-12-19T18:02:49Z' }, 'commit', '-qam', 'v2.5.3');
  const v253 = git(at, 'rev-parse', 'HEAD');
  return { dir, repo: `file://${dir}`, v252, v253 };
}

test("the --version row expects recipe.yaml's version, source.commit and build.date", () => {
  const pins = recipePins();
  assert.equal(pins.version, /^version: "(.*)"$/m.exec(recipe)[1]);
  assert.equal(pins.commit, /^ {2}commit: "(.*)"$/m.exec(recipe)[1]);
  assert.equal(pins.date, /^ {2}date: "(.*)"$/m.exec(recipe)[1]);
  assert.ok(recipe.includes(`/archive/${pins.commit}.tar.gz"`), 'source.url names source.commit');
  assert.equal(versionStdout(), `html2markdown\n\nGitVersion:  ${pins.version}\nGitCommit:   ${pins.commit}\nBuildDate:   ${pins.date}\n`);
  assert.equal(versionStdout(recipePins(recipe)), versionStdout());
});

test('NEGATIVE: no cert spec, cert/meta.json or test helper pins the version, commit or date, so a Renovate bump needs no spec edit (#2666)', () => {
  const { version, commit, date } = recipePins();
  assert.ok(pinnable.includes('cert/checklist.mjs') && pinnable.includes('cert/meta.json') && pinnable.includes('cert/lib/version.mjs'), pinnable.join(' '));
  for (const f of pinnable) {
    const text = read(f);
    for (const pin of [`GitVersion:  ${version}`, `are ${version}`, commit, commit.slice(0, 7), date]) assert.ok(!text.includes(pin), `${f} pins ${pin}`);
  }
  const spec = read('cert/checklist.mjs');
  assert.match(spec, /import \{ recipePins, versionStdout \} from '\.\/lib\/version\.mjs';/);
  assert.match(spec, /assert\.equal\(r\.stdout, versionStdout\(\), /);
});

test("NEGATIVE: after a bump, 2.5.2-1's --version output fails the row", () => {
  const next = { version: '2.5.3', commit: '9bb19d5ea52ee34ec6c3d954b9e7ec9943c2d03b', date: '2026-12-19T18:02:49Z' };
  const bumped = bump(recipe, next);
  assert.deepEqual(recipePins(bumped), next);
  assert.equal(versionStdout(recipePins(bumped)), `html2markdown\n\nGitVersion:  2.5.3\nGitCommit:   ${next.commit}\nBuildDate:   ${next.date}\n`);
  assert.notEqual(published, versionStdout(recipePins(bumped)));
  for (const half of [{ ...next, commit: recipePins().commit }, { ...next, date: recipePins().date }]) {
    assert.notEqual(versionStdout(recipePins(bump(recipe, half))), versionStdout(recipePins(bumped)));
  }
});

test('recipePins fails on a recipe without a usable version, source.commit or build.date', () => {
  const { version, commit, date } = recipePins();
  const cases = [
    [recipe.replace(`version: "${version}"`, 'version: "2.5"'), /names no X\.Y\.Z version/],
    [recipe.replace(`  commit: "${commit}"`, `  commit: "${commit.slice(0, 7)}"`), /source\.commit is "[0-9a-f]{7}", not/],
    [recipe.replace(`  commit: "${commit}"\n`, ''), /source\.commit is missing/],
    [recipe.replace(`  date: "${date}"`, '  date: "2026-06-07"'), /build\.date is "2026-06-07", not/],
    [recipe.replace(`  date: "${date}"`, '  date: 1780836533'), /build\.date is missing/],
    [recipe.replace(/^build:\n {2}date: .*\n/m, ''), /build\.date is missing/],
    [recipe.replace(/^build:\n {2}date: .*\n/m, '').replace('toolchain:\n', `toolchain:\n  date: "${date}"\n`), /build\.date is missing/],
  ];
  for (const [text, err] of cases) assert.throws(() => recipePins(text), err);
});

test("test/build-date.mjs reads the commit's committer date, not its author date", () => {
  const up = upstream();
  try {
    assert.equal(committerDate(up.repo, up.v252), '2026-06-07T12:48:53Z');
    assert.deepEqual(checkBuildDate(up.repo, up.v252, '2026-06-07T12:48:53Z'), { ok: true, line: `build-date: PASS build.date 2026-06-07T12:48:53Z is the committer date of ${up.v252}` });
    assert.equal(checkBuildDate(up.repo, up.v252, '2026-06-01T00:00:00Z').ok, false);
    assert.equal(isoSeconds(1780836533), '2026-06-07T12:48:53Z');
  } finally {
    rmSync(up.dir, { recursive: true, force: true });
  }
});

test("NEGATIVE: build-date.mjs fails a bump that kept the old release's build.date, and a commit upstream doesn't have", () => {
  const up = upstream();
  const script = fileURLToPath(new URL('test/build-date.mjs', pkg));
  const run = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env });
  try {
    const stale = run(up.repo, up.v253, '2026-06-07T12:48:53Z');
    assert.equal(stale.status, 1, stale.stdout + stale.stderr);
    assert.equal(stale.stderr, `build-date: FAIL build.date is 2026-06-07T12:48:53Z, the committer date of ${up.v253} is 2026-12-19T18:02:49Z; set build.date to 2026-12-19T18:02:49Z\n`);
    assert.doesNotMatch(stale.stdout, /PASS/);
    const empty = run(up.repo, up.v253, '');
    assert.equal(empty.status, 1);
    assert.match(empty.stderr, /^build-date: FAIL build\.date is \(empty\), /);
    const ok = run(up.repo, up.v253, '2026-12-19T18:02:49Z');
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout, `build-date: PASS build.date 2026-12-19T18:02:49Z is the committer date of ${up.v253}\n`);
    const missing = run(up.repo, 'f'.repeat(40), '2026-12-19T18:02:49Z');
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /^build-date: FAIL can't read the committer date of f{40} from file:/);
    assert.doesNotMatch(missing.stdout, /PASS/);
  } finally {
    rmSync(up.dir, { recursive: true, force: true });
  }
});

test('build-date.mjs prints its verdict when run through a symlinked checkout, as on CI\'s build root', () => {
  const up = upstream();
  const link = mkdtempSync(join(tmpdir(), 'wasi-html-to-markdown-link-'));
  try {
    const packages = join(link, 'packages');
    symlinkSync(fileURLToPath(new URL('../', pkg)), packages, 'dir');
    const script = join(packages, 'wasi-html-to-markdown', 'test', 'build-date.mjs');
    const ok = spawnSync(process.execPath, [script, up.repo, up.v252, '2026-06-07T12:48:53Z'], { encoding: 'utf8', env });
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.equal(ok.stdout, `build-date: PASS build.date 2026-06-07T12:48:53Z is the committer date of ${up.v252}\n`);
    const stale = spawnSync(process.execPath, [script, up.repo, up.v253, '2026-06-07T12:48:53Z'], { encoding: 'utf8', env });
    assert.equal(stale.status, 1, stale.stdout + stale.stderr);
    assert.match(stale.stderr, /^build-date: FAIL build\.date is 2026-06-07T12:48:53Z, /);
  } finally {
    rmSync(link, { recursive: true, force: true });
    rmSync(up.dir, { recursive: true, force: true });
  }
});

test('NEGATIVE: build.sh checks build.date against the pinned commit and needs the PASS verdict (#2666)', () => {
  const sh = read('build.sh');
  const check = sh.indexOf('node "$HOMESCOOP_PKG/test/build-date.mjs" "$REPO" "$COMMIT" "$BUILD_DATE"');
  assert.ok(check > 0, 'build.sh runs test/build-date.mjs on the recipe\'s repo, commit and build.date');
  assert.ok(sh.indexOf('BUILD_DATE="$(field build.date)"') < check);
  assert.ok(check < sh.indexOf('go build'), 'before it builds');
  assert.match(sh, /grep -q '\^build-date: PASS ' "\$WORK\/wasi-html-to-markdown-build-date\.log" \|\| \{ echo "homescoop: no build-date PASS verdict" >&2; exit 1; \}/);
  assert.match(sh, /^set -euo pipefail$/m);
  assert.match(sh, /-X main\.date=\$BUILD_DATE"/);
});

test('build.sh stops when build-date.mjs fails or prints no verdict', () => {
  const sh = read('build.sh');
  const lines = sh.split('\n');
  const at = lines.findIndex((l) => l.startsWith('node "$HOMESCOOP_PKG/test/build-date.mjs"'));
  const snippet = lines.slice(at, at + 2).join('\n');
  const dir = mkdtempSync(join(tmpdir(), 'wasi-html-to-markdown-sh-'));
  try {
    for (const [body, rc, out] of [
      ["console.log('build-date: PASS ok')", 0, /reached/],
      ["console.error('build-date: FAIL stale'); process.exit(1)", 1, /^(?![\s\S]*reached)/],
      ['', 1, /no build-date PASS verdict/],
    ]) {
      mkdirSync(join(dir, 'test'), { recursive: true });
      writeFileSync(join(dir, 'test', 'build-date.mjs'), body);
      const r = spawnSync('bash', ['-c', `set -euo pipefail\n${snippet}\necho reached`], {
        encoding: 'utf8',
        env: { ...env, HOMESCOOP_PKG: dir, WORK: dir, REPO: 'r', COMMIT: 'c', BUILD_DATE: 'd' },
      });
      assert.equal(r.status, rc, body + r.stdout + r.stderr);
      assert.match(r.stdout + r.stderr, out, body);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
