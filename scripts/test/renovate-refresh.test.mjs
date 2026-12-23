// scripts/renovate-refresh.mjs: which Renovate PRs get the mechanical refresh,
// and the refresh itself against a local origin (no network, no gh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { AUTHOR, MARKER, dropRepack, handComment, movedIn, packagesOf, recipeSha, refresh, repackBump, reportedFor, skipReason, strayPaths, unrepack } from '../renovate-refresh.mjs';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const RENOVATE = { email: '29139614+renovate[bot]@users.noreply.github.com', login: 'renovate[bot]' };
const git = (cwd, ...a) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', env }).trim();

const pr = (over = {}) => ({
  number: 7,
  author: { login: 'app/renovate' },
  isDraft: false,
  isCrossRepository: false,
  headRefName: 'renovate/fx-1.x',
  headRefOid: 'a'.repeat(40),
  files: [{ path: 'packages/fx/recipe.yaml' }],
  commits: [{ authors: [RENOVATE] }],
  statusCheckRollup: [{ name: 'detect', status: 'COMPLETED', conclusion: 'SUCCESS' }, { name: 'recipe-sha', status: 'COMPLETED', conclusion: 'FAILURE' }],
  comments: [],
  ...over,
});

test('a Renovate recipe PR whose recipe-sha failed on its own head is refreshed', () => {
  assert.equal(skipReason(pr()), null);
});

test('anything else is left alone, with the reason', () => {
  const cases = [
    [{ author: { login: 'lars' } }, /not a Renovate PR/],
    [{ isDraft: true }, /draft/],
    [{ isCrossRepository: true }, /fork/],
    [{ headRefName: 'bb/thing' }, /renovate\/ branch/],
    [{ files: [{ path: 'packages/fx/recipe.yaml' }, { path: 'packages/fx/build-lib.sh' }] }, /hand work/],
    [{ files: [{ path: 'package.json' }] }, /hand work/],
    [{ commits: [{ authors: [RENOVATE] }, { authors: [{ email: 'renovate-refresh@homescoop.invalid' }] }] }, /not by Renovate/],
    [{ statusCheckRollup: [{ name: 'recipe-sha', status: 'IN_PROGRESS', conclusion: null }] }, /PENDING/],
    [{ statusCheckRollup: [{ name: 'recipe-sha', status: 'COMPLETED', conclusion: 'SUCCESS' }] }, /SUCCESS/],
    [{ statusCheckRollup: [] }, /missing/],
    [{ comments: [{ body: `${MARKER}\n**renovate-refresh: needs a hand** on head ${'a'.repeat(40)}` }] }, /already reported/],
  ];
  for (const [over, why] of cases) assert.match(skipReason(pr(over)) ?? 'null', why, JSON.stringify(over));
});

test('a needs-hand comment for an older head does not block a new one', () => {
  assert.ok(!reportedFor([{ body: handComment('b'.repeat(40), 'x') }], 'a'.repeat(40)));
  assert.ok(reportedFor([{ body: handComment('a'.repeat(40), 'x', 'log') }], 'a'.repeat(40)));
});

test('packagesOf, strayPaths and recipeSha', () => {
  assert.deepEqual(packagesOf(['packages/b/recipe.yaml', 'packages/a/recipe.yaml']), ['a', 'b']);
  assert.deepEqual(packagesOf(['packages/a/build.sh']), ['a'], 'some bundled sources are pinned in build.sh');
  assert.deepEqual(packagesOf(['packages/a/Cargo.lock', 'packages/a/Cargo.toml']), ['a']);
  assert.equal(packagesOf(['crates/Cargo.lock']), null, 'the shared crates are no package');
  assert.equal(packagesOf([]), null);
  assert.deepEqual(strayPaths(['README.md', 'packages/a/recipe.yaml', 'packages/a/package/package.json', 'packages/a/package/README.md', 'packages/a/build.sh', 'packages/b/recipe.yaml'], ['a']), ['packages/a/build.sh', 'packages/b/recipe.yaml']);
  assert.deepEqual(strayPaths(['packages/a/cert/x.mjs'], ['a']), ['packages/a/cert/x.mjs'], 'a spec is written only by the version refresh');
  assert.deepEqual([...movedIn(["cert-version: moved packages/a/cert/x.mjs:12: '1:2: 3'", 'cert-version: left packages/a/cert/y.mjs:1 (unsure): 1', 'cert-version: PASS a: 1 → 2: 1 mention moved in 1 file'])], ['packages/a/cert/x.mjs']);
  assert.equal(recipeSha([{ name: 'recipe-sha', status: 'COMPLETED', conclusion: 'FAILURE' }]), 'FAILURE');
});

/** origin (bare) with main carrying packages/fx 1.2.0 and a later commit, and renovate/fx-1.x bumping version: to `bump`. */
function fixture(bump, { extra = [], published = '1.2.0-1', files = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'renovate-refresh-'));
  for (const v of ['1.2.0', '1.3.0']) {
    mkdirSync(join(dir, 'src', `fx-${v}`), { recursive: true });
    writeFileSync(join(dir, 'src', `fx-${v}`, 'f.txt'), `fx ${v}\n`);
    execFileSync('tar', ['-czf', join(dir, `fx-${v}.tar.gz`), '-C', join(dir, 'src'), `fx-${v}`]);
  }
  const sha = (v) => createHash('sha256').update(readFileSync(join(dir, `fx-${v}.tar.gz`))).digest('hex');
  const seed = join(dir, 'seed');
  mkdirSync(join(seed, 'scripts'), { recursive: true });
  for (const f of readdirSync(scripts)) if (statSync(join(scripts, f)).isFile()) copyFileSync(join(scripts, f), join(seed, 'scripts', f));
  mkdirSync(join(seed, 'packages/fx/package'), { recursive: true });
  const recipe = (v) =>
    ['name: fx', 'builder: host', `version: "${v}"`, 'npm: "@x/fx"', 'summary: "fx 1.2.0 for tests"', 'source:', `  url: "file://${dir}/fx-{{version}}.tar.gz"`, `  sha256: "${sha('1.2.0')}"`, ...extra, ''].join('\n');
  writeFileSync(join(seed, 'packages/fx/recipe.yaml'), recipe('1.2.0'));
  writeFileSync(join(seed, 'packages/fx/package/package.json'), `${JSON.stringify({ name: '@x/fx', version: published, description: 'fx.', license: 'MIT', homescoop: { recipe: 'fx', upstream: '1.2.0' } }, null, 2)}\n`);
  writeFileSync(join(seed, 'packages/fx/package/README.md'), '# fx\n\nfx 1.2.0, for tests.\n');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(seed, 'packages/fx', path)), { recursive: true });
    writeFileSync(join(seed, 'packages/fx', path), text);
  }
  writeFileSync(join(seed, 'README.md'), '# r\n\n<!-- packages:start (generated by scripts/readme-table.mjs --write; do not edit) -->\n<!-- packages:end -->\n');
  git(seed, 'init', '-q');
  execFileSync(process.execPath, ['scripts/readme-table.mjs', '--write'], { cwd: seed, stdio: 'ignore' });
  copyFileSync(join(scripts, '../renovate.json'), join(seed, 'renovate.json'));
  git(seed, 'add', '--', 'scripts', 'packages', 'README.md', 'renovate.json');
  git(seed, 'commit', '-qm', 'base');
  git(seed, 'checkout', '-qb', 'renovate/fx-1.x');
  writeFileSync(join(seed, 'packages/fx/recipe.yaml'), recipe(bump));
  git(seed, 'add', '--', 'packages/fx/recipe.yaml');
  execFileSync('git', ['-c', 'user.name=renovate[bot]', '-c', `user.email=${RENOVATE.email}`, 'commit', '-qm', `chore(deps): update fx to v${bump}`], { cwd: seed, env });
  git(seed, 'checkout', '-q', 'main');
  writeFileSync(join(seed, 'NOTES.md'), 'later on main\n');
  git(seed, 'add', '--', 'NOTES.md');
  git(seed, 'commit', '-qm', 'later');
  const origin = join(dir, 'origin.git');
  git(dir, 'clone', '-q', '--bare', seed, origin);
  const clone = join(dir, 'clone');
  git(dir, 'clone', '-q', origin, clone);
  const head = git(origin, 'rev-parse', 'renovate/fx-1.x');
  return { dir, origin, clone, head, sha, recipe, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('refresh rebases onto main, writes sha256, version and README, and pushes one commit as renovate-refresh', () => {
  const f = fixture('1.3.0');
  try {
    const r = refresh(f.clone, pr({ headRefOid: f.head }), { dryRun: false });
    assert.equal(r.pushed, true, JSON.stringify(r));
    const tip = git(f.origin, 'rev-parse', 'renovate/fx-1.x');
    assert.equal(tip, r.sha);
    assert.equal(git(f.origin, 'log', '-1', '--format=%an <%ae>', tip), `${AUTHOR.name} <${AUTHOR.email}>`);
    assert.equal(git(f.origin, 'merge-base', '--is-ancestor', 'main', tip), '');
    assert.equal(git(f.origin, 'rev-list', '--count', `main..${tip}`), '2');
    assert.deepEqual(git(f.origin, 'diff', '--name-only', `${tip}~1`, tip).split('\n').sort(), ['packages/fx/package/README.md', 'packages/fx/package/package.json', 'packages/fx/recipe.yaml']);
    const show = (p) => git(f.origin, 'show', `${tip}:${p}`);
    assert.ok(show('packages/fx/recipe.yaml').includes(`sha256: "${f.sha('1.3.0')}"`));
    assert.ok(show('packages/fx/recipe.yaml').includes('summary: "fx 1.3.0 for tests"'));
    assert.equal(JSON.parse(show('packages/fx/package/package.json')).version, '1.3.0-1');
    assert.match(show('packages/fx/package/README.md'), /fx 1\.3\.0, for tests/);
    assert.doesNotMatch(git(f.origin, 'log', '-1', '--format=%B', tip), /refresh-unkernel-meta/, 'only an unkernel bump runs the metadata refresh');
    assert.equal(git(f.clone, 'worktree', 'list').split('\n').length, 1, 'worktree left behind');
  } finally {
    f.cleanup();
  }
});

test('the refresh moves the version in the specs and tests, and passes on what it moved and left (#2813)', () => {
  const files = { 'cert/checklist.mjs': "assert.equal(v.stdout, 'fx 1.2.0\\n');\n", 'cert/NEGATIVE.md': 'fx 1.2.0\n', 'test/run.sh': 'fx 1.2.0\n' };
  const f = fixture('1.3.0', { files });
  try {
    const r = refresh(f.clone, pr({ headRefOid: f.head }), { dryRun: false });
    assert.equal(r.pushed, true, JSON.stringify(r));
    assert.deepEqual(r.notes, [
      "cert-version: moved packages/fx/cert/checklist.mjs:1: assert.equal(v.stdout, 'fx 1.2.0\\n');",
      'cert-version: left packages/fx/test/run.sh:1 (file type): fx 1.2.0',
      'cert-version: PASS fx: 1.2.0 → 1.3.0: 1 mention moved in 1 file, 1 mention left (above)',
    ]);
    const tip = git(f.origin, 'rev-parse', 'renovate/fx-1.x');
    assert.deepEqual(git(f.origin, 'diff', '--name-only', `${tip}~1`, tip).split('\n').sort(), ['packages/fx/cert/checklist.mjs', 'packages/fx/package/README.md', 'packages/fx/package/package.json', 'packages/fx/recipe.yaml']);
    assert.equal(git(f.origin, 'show', `${tip}:packages/fx/cert/checklist.mjs`), "assert.equal(v.stdout, 'fx 1.3.0\\n');");
    const message = git(f.origin, 'log', '-1', '--format=%B', tip);
    assert.match(message, /^ {2}node scripts\/refresh-cert-version\.mjs fx$/m);
    assert.ok(message.includes(`\n${r.notes.at(-1)}\n`), message);
  } finally {
    f.cleanup();
  }
});

test('a version that the refresh leaves everywhere is in its notes and in the commit message, not only in a red cert (#2813)', () => {
  const f = fixture('1.3.0', { files: { 'test/run.sh': 'fx 1.2.0\n' } });
  try {
    const r = refresh(f.clone, pr({ headRefOid: f.head }), { dryRun: true });
    assert.match(r.notes.at(-1), /^cert-version: PASS fx: 1\.2\.0 → 1\.3\.0: NOTHING CHANGED, although cert\/ or test\/ has 1 mention of 1\.2\.0/);
    assert.ok(git(f.clone, 'log', '-1', '--format=%B', r.sha).includes(r.notes.at(-1)));
  } finally {
    f.cleanup();
  }
});

test('a refresh that fails pushes nothing and says why', () => {
  const f = fixture('1.4.0');
  try {
    const r = refresh(f.clone, pr({ headRefOid: f.head }), { dryRun: false });
    assert.equal(r.pushed, undefined);
    assert.match(r.hand, /refresh-recipe-sha\.mjs fx failed/);
    assert.match(r.log, /fx-1\.4\.0\.tar\.gz/);
    assert.equal(git(f.origin, 'rev-parse', 'renovate/fx-1.x'), f.head);
  } finally {
    f.cleanup();
  }
});

test('a head that moved since the PR was read is skipped', () => {
  const f = fixture('1.3.0');
  try {
    const r = refresh(f.clone, pr({ headRefOid: 'c'.repeat(40) }), { dryRun: false });
    assert.match(r.error, /the head moved/);
    assert.equal(git(f.origin, 'rev-parse', 'renovate/fx-1.x'), f.head);
  } finally {
    f.cleanup();
  }
});

const REPACK = ['# Packaging-only: 1.2.0-2 is 1.2.0-1 with a new README.', 'repack:', '  from: "1.2.0-1"', '  files:', '    - README.md'];
const DEPS = ['dependencies:', '  run: []'];

const rebuildProblems = (recipe, sha) => [
  ...(/^repack:/m.test(recipe) ? ['repack: kept'] : []),
  ...(recipe.includes(`sha256: "${sha}"`) ? [] : ['source.sha256 not refreshed']),
];

test('an upstream bump on a repack recipe drops repack: and refreshes source.sha256, so the PR rebuilds', () => {
  const f = fixture('1.3.0', { extra: [...REPACK, ...DEPS], published: '1.2.0-2' });
  try {
    const r = refresh(f.clone, pr({ headRefOid: f.head }), { dryRun: false });
    assert.equal(r.pushed, true, JSON.stringify(r));
    const tip = git(f.origin, 'rev-parse', 'renovate/fx-1.x');
    assert.equal(tip, r.sha);
    const show = (p) => git(f.origin, 'show', `${tip}:${p}`);
    const recipe = show('packages/fx/recipe.yaml');
    assert.deepEqual(rebuildProblems(recipe, f.sha('1.3.0')), []);
    const want = f.recipe('1.3.0').replace(f.sha('1.2.0'), f.sha('1.3.0')).replace('fx 1.2.0 for tests', 'fx 1.3.0 for tests').replace(`${REPACK.join('\n')}\n`, '');
    assert.equal(recipe, want.trim(), 'only the version, sha256 and summary change, and the repack: block and its comment go');
    assert.deepEqual(git(f.origin, 'diff', '--name-only', `${tip}~1`, tip).split('\n').sort(), ['packages/fx/package/README.md', 'packages/fx/package/package.json', 'packages/fx/recipe.yaml']);
    const pkg = JSON.parse(show('packages/fx/package/package.json'));
    assert.equal(pkg.version, '1.3.0-1');
    assert.equal(pkg.homescoop.upstream, '1.3.0');
    assert.match(git(f.origin, 'log', '-1', '--format=%B', tip), /^ {2}dropped repack: \(from 1\.2\.0-1\) from packages\/fx\/recipe\.yaml: the upstream moved 1\.2\.0 → 1\.3\.0, so it rebuilds$/m);
  } finally {
    f.cleanup();
  }
});

test('NEGATIVE: before #2469 the refresh kept a bumped repack recipe\'s old source.sha256 and repack.from (#2468)', () => {
  const f = fixture('1.3.0', { extra: [...REPACK, ...DEPS], published: '1.2.0-2' });
  try {
    git(f.clone, 'checkout', '-q', '--detach', f.head);
    execFileSync(process.execPath, ['scripts/refresh-recipe-sha.mjs', 'fx'], { cwd: f.clone, env: { ...env, RECIPE_SHA_BASE: 'origin/main' }, stdio: 'ignore' });
    execFileSync(process.execPath, ['scripts/sync-package-version.mjs', 'fx', '--write'], { cwd: f.clone, env, stdio: 'ignore' });
    const recipe = readFileSync(join(f.clone, 'packages/fx/recipe.yaml'), 'utf8');
    assert.deepEqual(rebuildProblems(recipe, f.sha('1.3.0')), ['repack: kept', 'source.sha256 not refreshed']);
    assert.match(recipe, /^ {2}from: "1\.2\.0-1"$/m);
    assert.ok(recipe.includes(`sha256: "${f.sha('1.2.0')}"`));
    assert.equal(JSON.parse(readFileSync(join(f.clone, 'packages/fx/package/package.json'), 'utf8')).version, '1.3.0-1', 'the version moved without its pins');
  } finally {
    f.cleanup();
  }
});

test('an upstream bump on a repack that carries more than README.md fails closed and pushes nothing', () => {
  const f = fixture('1.3.0', { extra: ['repack:', '  from: "1.2.0-1"', '  patches:', '    - glue-fix', ...DEPS], published: '1.2.0-2' });
  try {
    const r = refresh(f.clone, pr({ headRefOid: f.head }), { dryRun: false });
    assert.equal(r.pushed, undefined);
    assert.match(r.hand, /^fx's upstream moved \(1\.2\.0 → 1\.3\.0\), so the repack of 1\.2\.0-1 can't stand, but its repack: block carries repack\.patches, more than a README-only release/);
    assert.equal(git(f.origin, 'rev-parse', 'renovate/fx-1.x'), f.head);
  } finally {
    f.cleanup();
  }
});

test('a packaging-only repack (the same upstream, a new -N) keeps its repack: block', () => {
  const dir = mkdtempSync(join(tmpdir(), 'renovate-refresh-'));
  try {
    mkdirSync(join(dir, 'packages/fx'), { recursive: true });
    const text = ['name: fx', 'version: "1.2.0"', 'repack:', '  from: "1.2.0-2"', '  files:', '    - README.md', ...DEPS, ''].join('\n');
    writeFileSync(join(dir, 'packages/fx/recipe.yaml'), text);
    for (const base of [['name: fx', 'version: "1.2.0"', ...DEPS, ''].join('\n'), text.replace('1.2.0-2', '1.2.0-1'), null]) {
      assert.equal(unrepack(dir, 'fx', base), null, String(base));
      assert.equal(readFileSync(join(dir, 'packages/fx/recipe.yaml'), 'utf8'), text);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a repack: block that does not come out cleanly fails closed and writes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'renovate-refresh-'));
  try {
    mkdirSync(join(dir, 'packages/fx'), { recursive: true });
    const text = ['name: fx', 'version: "1.3.0"', 'source:', '  sha256: "x"', 'repack:', '  from: "1.2.0-1"', '# README only', '  files:', '    - README.md', ''].join('\n');
    writeFileSync(join(dir, 'packages/fx/recipe.yaml'), text);
    const r = unrepack(dir, 'fx', text.replace('1.3.0', '1.2.0'));
    assert.match(r.hand, /^fx's upstream moved \(1\.2\.0 → 1\.3\.0\), but its repack: block can't be dropped from recipe\.yaml cleanly/);
    assert.equal(readFileSync(join(dir, 'packages/fx/recipe.yaml'), 'utf8'), text);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('repackBump: only a README-only repack whose upstream moved is dropped; anything more is refused', () => {
  const at = (repack, version = '1.3.0') => repackBump('fx', { version, repack }, { version: '1.2.0' });
  const drop = { from: '1.2.0-1', was: '1.2.0', now: '1.3.0' };
  assert.deepEqual(at({ from: '1.2.0-1', files: ['README.md'] }), drop);
  assert.deepEqual(at({ from: '1.2.0-1', files: [] }), drop);
  assert.deepEqual(at({ from: '1.2.0-1' }), drop);
  assert.equal(at({ from: '1.2.0-1', files: ['README.md'] }, '1.2.0'), null);
  assert.equal(at(undefined), null);
  assert.equal(repackBump('fx', { version: '1.3.0', repack: { from: '1.2.0-1' } }, null), null);
  for (const [repack, what] of [
    [{ from: '1.2.0-1', files: ['README.md', 'bin/cc=drivers/cc.sh'] }, /carries repack\.files bin\/cc=drivers\/cc\.sh,/],
    [{ from: '1.2.0-1', fields: ['engines'] }, /carries repack\.fields,/],
    [{ from: '1.2.0-1', inputs_changed: 'docs only' }, /carries repack\.inputs_changed,/],
    [{ from: '1.2.0-1', files: '[README.md]' }, /carries repack\.files "\[README\.md\]",/],
  ]) {
    assert.match(at(repack)?.hand ?? '', what, JSON.stringify(repack));
  }
});

test('dropRepack takes out the top-level block and the comment lines right above it, and nothing else', () => {
  const head = ['name: fx', 'version: "1.3.0"', 'source:', '  sha256: "x"'];
  const tail = [...DEPS, ''];
  assert.equal(dropRepack([...head, '# why', '# more', 'repack:', '  from: "1"', '  files:', '', '    - README.md', '', ...tail].join('\n')), [...head, '', ...tail].join('\n'));
  assert.equal(dropRepack([...head, 'repack:', '  from: "1"', ''].join('\n')), `${head.join('\n')}\n`);
  assert.equal(dropRepack([...head, ...tail].join('\n')), null);
  assert.equal(dropRepack([...head, 'repack: { from: "1" }', ...tail].join('\n')), null);
  assert.equal(dropRepack([...head, 'repack:', '  from: "1"', 'repack:', '  from: "2"', ...tail].join('\n')), null);
});

test("ladder-build's renovate-refresh job runs main's script with the App's token, outside ci, never on a merge group or a push", () => {
  const yaml = readFileSync(join(scripts, '..', '.github/workflows/ladder-build.yml'), 'utf8');
  const jobs = yaml.slice(yaml.indexOf('\njobs:\n')).split(/\n(?= {2}[a-z][a-z0-9-]*:\n)/).slice(1);
  const job = jobs.find((j) => j.startsWith('  renovate-refresh:\n'));
  assert.ok(job, 'no renovate-refresh job');
  const cond = job.match(/^ {4}if: (.+)$/m)[1];
  assert.match(cond, /github\.event_name == 'pull_request' && needs\.recipe-sha\.result == 'failure' && startsWith\(github\.head_ref, 'renovate\/'\) && github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.doesNotMatch(cond, /merge_group|'push'|workflow_dispatch/);
  assert.doesNotMatch(job, /id-token|npm publish|oidc-publish|upload-artifact/);
  assert.match(job, /^ {6}contents: read$/m, 'GITHUB_TOKEN stays read-only');
  assert.match(job, /uses: actions\/create-github-app-token@/);
  assert.match(job, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/, "checks out main, never the head");
  assert.match(job, /run: node scripts\/renovate-refresh\.mjs /);
  const ci = jobs.find((j) => j.startsWith('  ci:\n'));
  assert.doesNotMatch(ci.match(/^ {4}needs: (.+)$/m)[1], /renovate-refresh/, 'ci does not wait on the refresh');
});

function pipelineRenovateBots(yaml) {
  const jobs = yaml.slice(yaml.indexOf('\njobs:\n')).split(/\n(?= {2}[a-z][a-z0-9-]*:\n)/).slice(1);
  const job = jobs.find((j) => j.startsWith('  pipeline:\n'));
  assert.ok(job, 'no pipeline job');
  const pin = job.match(/^ {4}uses: ai-ecoverse\/slicc-shared-web\/\.github\/workflows\/pipeline\.yml@v(\d+)\.(\d+)\.(\d+)$/m);
  assert.ok(pin, 'pipeline.yml pinned to a vX.Y.Z tag');
  const [major, minor] = pin.slice(1).map(Number);
  assert.ok(major > 2 || (major === 2 && minor >= 16), `pipeline.yml@v${pin.slice(1).join('.')} has no renovate-bots input (v2.16.0+)`);
  const line = job.match(/^ {6}renovate-bots: (.+)$/m);
  assert.ok(line, 'pipeline gets no renovate-bots');
  return line[1].split(',').map((bot) => bot.trim().replace(/\[bot\]$/, '').toLowerCase());
}

test("the pipeline counts the refresh App's pushes to renovate/ branches as Renovate's, so both reviewers accept them", () => {
  const yaml = readFileSync(join(scripts, '..', '.github/workflows/ladder-build.yml'), 'utf8');
  assert.ok(pipelineRenovateBots(yaml).includes('homescoop-renovate-refresh'));
});

test('NEGATIVE: main before this change (pipeline.yml@v2.14.4, no renovate-bots) fails the spec', () => {
  const yaml = readFileSync(join(scripts, '..', '.github/workflows/ladder-build.yml'), 'utf8');
  const old = yaml.replace(/pipeline\.yml@v\d+\.\d+\.\d+$/m, 'pipeline.yml@v2.14.4').replace(/^ {6}renovate-bots: .+\n/m, '');
  assert.throws(() => pipelineRenovateBots(old), /no renovate-bots input/);
  assert.throws(() => pipelineRenovateBots(yaml.replace(/^ {6}renovate-bots: .+\n/m, '')), /gets no renovate-bots/);
  assert.throws(() => pipelineRenovateBots(old.replace(/pipeline\.yml@v2\.14\.4/, 'pipeline.yml@v2.16.0')), /gets no renovate-bots/);
});
