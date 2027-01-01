import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { MARKER, allowedPaths, handComment, refresh, strayPaths } from '../renovate-refresh.mjs';
import { GUARD, UV_VERSION, checkLock, lockNeeded, pyPins, uvVersion, writes } from '../refresh-azure-cli-lock.mjs';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(scripts, '..');
const RENOVATE = { email: '29139614+renovate[bot]@users.noreply.github.com', login: 'renovate[bot]' };
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', env }).trim();
const sha = (b) => createHash('sha256').update(b).digest('hex');
const PINS = {
  '@ai-ecoverse/py-bcrypt': '5.0.0-1',
  '@ai-ecoverse/py-cffi': '2.1.1-2',
  '@ai-ecoverse/py-cryptography': '50.0.2-1',
  '@ai-ecoverse/py-pycparser': '3.12.0-1',
  '@ai-ecoverse/py-pynacl': '1.6.2-1',
  '@ai-ecoverse/py-pyopenssl': '26.4.0-1',
};

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'azure-cli-lock-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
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

const UV = `#!/bin/sh
if [ "$1" = --version ]; then echo "uv \${STUB_UV_VERSION:-${UV_VERSION}} (stub)"; exit 0; fi
printf '%s\\n' "$@" --- >> "$STUB_UV_LOG"
out=
in=$3
while [ $# -gt 0 ]; do
  if [ "$1" = -o ]; then out=$2; fi
  shift
done
if [ -n "$STUB_UV_IN" ]; then cp "$in" "$STUB_UV_IN"; fi
if [ -n "$STUB_UV_OUT" ]; then cp "$STUB_UV_OUT" "$out"; fi
`;

const STUB_LOCK = `import json, os, re, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.dirname(HERE)
LOCK = os.path.join(PKG, "wheels.lock")
text = open(os.path.join(PKG, "recipe.yaml"), encoding="utf-8").read()
version = re.search(r'^version:\\s*"([^"]+)"', text, re.M).group(1)
digest = re.search(r'^  sha256:\\s*"([0-9a-f]{64})"', text, re.M).group(1)
deps = json.load(open(os.path.join(PKG, "package", "package.json"), encoding="utf-8"))["dependencies"]
with open(os.environ["STUB_LOCK_LOG"], "a", encoding="utf-8") as f:
    f.write(json.dumps({"argv": sys.argv[1:], "isolated": sys.flags.isolated, "secrets": sorted(k for k in os.environ if k in ("GH_TOKEN", "GITHUB_TOKEN", "RENOVATE_REFRESH_APP_KEY")), "uv": {k: v for k, v in os.environ.items() if k.startswith("UV_")}}) + "\\n")
subprocess.run(["uv", "pip", "compile", "in.txt", *os.environ.get("STUB_LOCK_UV_ARGS", " ".join(sys.argv[1:])).split(), "-o", os.devnull], check=True)
if os.environ.get("STUB_LOCK_FAIL"):
    open(LOCK, "w", encoding="utf-8").write("half a lock\\n")
    sys.exit("lock.py: the closure doesn't take cffi==9.9.9 (@ai-ecoverse/py-cffi@9.9.9-1)")
rows = [f"# homescoop {n[16:]} 1.0 {n}@{p} upstream -" for n, p in sorted(deps.items()) if n.startswith("@ai-ecoverse/py-")]
open(LOCK, "w", encoding="utf-8").write("\\n".join([f"# azure-cli {version}", f"# requirements {digest} stub", *rows, f"azure-cli {version} pin wheel {'0' * 64} stub"]) + "\\n")
`;

function fixture(t) {
  const dir = scratch(t);
  const www = join(dir, 'www');
  mkdirSync(www);
  const reqs = (v) => `azure-cli==${v}\nazure-cli-core==${v}\nknack~=0.14.0\n`;
  for (const v of ['2.93.0', '2.94.0']) writeFileSync(join(www, `requirements-${v}.txt`), reqs(v));
  for (const v of ['1.2.0', '1.3.0']) writeFileSync(join(www, `fx-${v}.txt`), `fx ${v}\n`);
  const shaOf = (f) => sha(readFileSync(join(www, f)));
  const seed = join(dir, 'seed');
  mkdirSync(join(seed, 'scripts'), { recursive: true });
  for (const f of readdirSync(scripts)) if (statSync(join(scripts, f)).isFile()) copyFileSync(join(scripts, f), join(seed, 'scripts', f));
  const az = join(seed, 'packages/azure-cli');
  mkdirSync(join(az, 'package'), { recursive: true });
  mkdirSync(join(az, 'src'));
  const azRecipe = (v) =>
    ['name: azure-cli', 'builder: host', `version: "${v}"`, 'npm: "@ai-ecoverse/azure-cli"', 'summary: "The Azure CLI, for tests."', 'source:', `  url: "file://${www}/requirements-{{version}}.txt"`, `  sha256: "${shaOf('requirements-2.93.0.txt')}"`, ''].join('\n');
  writeFileSync(join(az, 'recipe.yaml'), azRecipe('2.93.0'));
  writeFileSync(join(az, 'package/package.json'), `${JSON.stringify({ name: '@ai-ecoverse/azure-cli', version: '2.93.0-2', description: 'The Azure CLI.', license: 'MIT', dependencies: { ...PINS, '@ai-ecoverse/wasix-python': '3.15.0-10' }, homescoop: { recipe: 'azure-cli', upstream: '2.93.0' } }, null, 2)}\n`);
  writeFileSync(join(az, 'package/README.md'), '# azure-cli\n\nThe Azure CLI, for tests.\n');
  writeFileSync(join(az, 'src/lock.py'), STUB_LOCK);
  const staleLock = [`# azure-cli 2.93.0`, `# requirements ${shaOf('requirements-2.93.0.txt')} stub`, ...Object.entries(PINS).map(([n, p]) => `# homescoop ${n.slice(16)} 1.0 ${n}@${p} upstream -`), `azure-cli 2.93.0 pin wheel ${'0'.repeat(64)} stub`, ''].join('\n');
  writeFileSync(join(az, 'wheels.lock'), staleLock);
  mkdirSync(join(seed, 'packages/fx/package'), { recursive: true });
  const fxRecipe = (v) => ['name: fx', 'builder: host', `version: "${v}"`, 'npm: "@x/fx"', 'summary: "fx for tests"', 'source:', `  url: "file://${www}/fx-{{version}}.txt"`, `  sha256: "${shaOf('fx-1.2.0.txt')}"`, ''].join('\n');
  writeFileSync(join(seed, 'packages/fx/recipe.yaml'), fxRecipe('1.2.0'));
  writeFileSync(join(seed, 'packages/fx/package/package.json'), `${JSON.stringify({ name: '@x/fx', version: '1.2.0-1', description: 'fx.', license: 'MIT', homescoop: { recipe: 'fx', upstream: '1.2.0' } }, null, 2)}\n`);
  writeFileSync(join(seed, 'packages/fx/package/README.md'), '# fx\n\nfx, for tests.\n');
  writeFileSync(join(seed, 'README.md'), '# r\n\n<!-- packages:start (generated by scripts/readme-table.mjs --write; do not edit) -->\n<!-- packages:end -->\n');
  git(seed, 'init', '-q');
  execFileSync(process.execPath, ['scripts/readme-table.mjs', '--write'], { cwd: seed, stdio: 'ignore' });
  copyFileSync(join(scripts, '../renovate.json'), join(seed, 'renovate.json'));
  git(seed, 'add', '--', 'scripts', 'packages', 'README.md', 'renovate.json');
  git(seed, 'commit', '-qm', 'base');
  const bump = (branch, file, text, msg) => {
    git(seed, 'checkout', '-qb', branch, 'main');
    writeFileSync(join(seed, file), text);
    git(seed, 'add', '--', file);
    execFileSync('git', ['-c', 'user.name=renovate[bot]', '-c', `user.email=${RENOVATE.email}`, 'commit', '-qm', msg], { cwd: seed, env });
  };
  bump('renovate/azure-cli-2.x', 'packages/azure-cli/recipe.yaml', azRecipe('2.94.0'), 'fix(deps): update dependency azure-cli to v2.94.0');
  bump('renovate/fx-1.x', 'packages/fx/recipe.yaml', fxRecipe('1.3.0'), 'chore(deps): update fx to v1.3.0');
  git(seed, 'checkout', '-q', 'main');
  writeFileSync(join(seed, 'NOTES.md'), 'later on main\n');
  git(seed, 'add', '--', 'NOTES.md');
  git(seed, 'commit', '-qm', 'later');
  const origin = join(dir, 'origin.git');
  git(dir, 'clone', '-q', '--bare', seed, origin);
  const clone = join(dir, 'clone');
  git(dir, 'clone', '-q', origin, clone);
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'uv'), UV);
  chmodSync(join(bin, 'uv'), 0o755);
  const lockLog = join(dir, 'lock.log');
  const uvLog = join(dir, 'uv.log');
  writeFileSync(lockLog, '');
  writeFileSync(uvLog, '');
  return {
    origin,
    clone,
    staleLock,
    newSha: shaOf('requirements-2.94.0.txt'),
    head: (b) => git(origin, 'rev-parse', b),
    env: (over = {}) => ({ PATH: `${bin}:${process.env.PATH}`, STUB_LOCK_LOG: lockLog, STUB_UV_LOG: uvLog, HOMESCOOP_FETCH_RETRY: '0', ...over }),
    lockRuns: () => readFileSync(lockLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    uvCalls: () => readFileSync(uvLog, 'utf8').split('---\n').map((c) => c.split('\n').filter(Boolean)).filter((c) => c.length),
  };
}

const pr = (head, pkg) => ({
  number: 2452,
  author: { login: 'app/renovate' },
  isDraft: false,
  isCrossRepository: false,
  headRefName: `renovate/${pkg}-${pkg === 'fx' ? 1 : 2}.x`,
  headRefOid: head,
  files: [{ path: `packages/${pkg}/recipe.yaml` }],
  commits: [{ authors: [RENOVATE] }],
  statusCheckRollup: [{ name: 'recipe-sha', status: 'COMPLETED', conclusion: 'FAILURE' }],
  comments: [],
});

const AZ = 'renovate/azure-cli-2.x';
const show = (f, rev, p) => execFileSync('git', ['show', `${rev}:${p}`], { cwd: f.origin, encoding: 'utf8', env });

function today(cwd, f) {
  for (const a of [['scripts/refresh-recipe-sha.mjs', 'azure-cli'], ['scripts/sync-package-version.mjs', 'azure-cli', '--write'], ['scripts/readme-table.mjs', '--write']]) {
    const r = spawnSync(process.execPath, a, { cwd, encoding: 'utf8', env: { ...process.env, ...f.env(), RECIPE_SHA_BASE: 'origin/main' } });
    assert.equal(r.status, 0, `${a.join(' ')}\n${r.stdout}${r.stderr}`);
  }
}

const hook = (cwd, f, over) => spawnSync(process.execPath, ['scripts/refresh-azure-cli-lock.mjs'], { cwd, encoding: 'utf8', env: { ...process.env, ...f.env(over) } });
const recipeOf = (cwd) => JSON.parse(execFileSync(process.execPath, ['scripts/read-recipe.mjs', 'azure-cli', '--json'], { cwd, encoding: 'utf8' }));

test('an azure-cli bump: the refresh runs lock.py --no-build with uv 0.6.6 and pushes the regenerated wheels.lock with the recipe', (t) => {
  const f = fixture(t);
  const r = withEnv(f.env({ GH_TOKEN: 'app-token-for-the-test', GITHUB_TOKEN: 'x', UV_INDEX_URL: 'https://elsewhere.invalid/simple' }), () => refresh(f.clone, pr(f.head(AZ), 'azure-cli'), { dryRun: false }));
  assert.equal(r.pushed, true, `${r.hand || r.error}\n${r.log || ''}`);
  const tip = f.head(AZ);
  assert.equal(tip, r.sha);
  assert.deepEqual(git(f.origin, 'diff', '--name-only', `${tip}~1`, tip).split('\n').sort(), ['packages/azure-cli/package/package.json', 'packages/azure-cli/recipe.yaml', 'packages/azure-cli/wheels.lock']);
  const lock = show(f, tip, 'packages/azure-cli/wheels.lock');
  assert.match(lock, /^# azure-cli 2\.94\.0$/m);
  assert.match(lock, new RegExp(`^# requirements ${f.newSha} stub$`, 'm'));
  assert.ok(show(f, tip, 'packages/azure-cli/recipe.yaml').includes(`sha256: "${f.newSha}"`));
  assert.equal(JSON.parse(show(f, tip, 'packages/azure-cli/package/package.json')).version, '2.94.0-1');
  assert.match(git(f.origin, 'log', '-1', '--format=%B', tip), /^ {2}node scripts\/refresh-azure-cli-lock\.mjs$/m);
  const runs = f.lockRuns();
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].argv, ['--no-build']);
  assert.equal(runs[0].isolated, 1, 'python3 -I');
  assert.equal(runs[0].uv.UV_NO_CONFIG, '1');
  assert.equal(runs[0].uv.UV_PYTHON_DOWNLOADS, 'never');
  assert.match(runs[0].uv.UV_CACHE_DIR, /azure-cli-lock-/);
  assert.equal(runs[0].uv.UV_INDEX_URL, undefined, "the caller's UV_* never reach uv");
  assert.deepEqual(runs[0].secrets, [], "the App's token never reaches lock.py or uv");
  const calls = f.uvCalls();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['pip', 'compile']);
  assert.ok(calls[0].includes('--no-build'), `uv ${calls[0].join(' ')}`);
});

test('a bump of any other recipe never runs lock.py and may not write wheels.lock', (t) => {
  const f = fixture(t);
  const r = withEnv(f.env(), () => refresh(f.clone, pr(f.head('renovate/fx-1.x'), 'fx'), { dryRun: false }));
  assert.equal(r.pushed, true, `${r.hand || r.error}\n${r.log || ''}`);
  const tip = f.head('renovate/fx-1.x');
  assert.deepEqual(git(f.origin, 'diff', '--name-only', `${tip}~1`, tip).split('\n').sort(), ['packages/fx/package/package.json', 'packages/fx/recipe.yaml']);
  assert.doesNotMatch(git(f.origin, 'log', '-1', '--format=%B', tip), /refresh-azure-cli-lock/);
  assert.deepEqual(f.lockRuns(), []);
  assert.deepEqual(f.uvCalls(), []);
  assert.equal(show(f, tip, 'packages/azure-cli/wheels.lock'), f.staleLock);
  assert.deepEqual(writes('fx'), []);
  assert.deepEqual(writes('azure-cli'), ['wheels.lock']);
  assert.deepEqual(strayPaths(['packages/fx/wheels.lock', 'packages/azure-cli/wheels.lock'], ['fx']), ['packages/fx/wheels.lock', 'packages/azure-cli/wheels.lock']);
  assert.deepEqual(strayPaths(['packages/azure-cli/wheels.lock', 'packages/azure-cli/src/lock.py'], ['azure-cli']), ['packages/azure-cli/src/lock.py']);
  assert.ok(allowedPaths(['azure-cli']).has('packages/azure-cli/wheels.lock'));
});

test('lock.py runs for an azure-cli recipe, or when the py-* pins in its package.json moved, and for nothing else', () => {
  const manifest = (deps) => JSON.stringify({ name: '@ai-ecoverse/azure-cli', dependencies: deps });
  const was = manifest({ ...PINS, '@ai-ecoverse/wasix-python': '3.15.0-10' });
  assert.equal(lockNeeded(['azure-cli'], was, was), true);
  assert.equal(lockNeeded(['fx', 'azure-cli'], null, null), true);
  assert.equal(lockNeeded(['fx'], was, was), false);
  assert.equal(lockNeeded(['fx'], null, null), false);
  assert.equal(lockNeeded(['fx'], was, manifest({ ...PINS, '@ai-ecoverse/wasix-python': '3.15.0-11' })), false, 'wasix-python is not in the lock');
  assert.equal(lockNeeded(['fx'], was, manifest({ ...PINS, '@ai-ecoverse/py-cffi': '2.1.1-3', '@ai-ecoverse/wasix-python': '3.15.0-10' })), true);
  assert.equal(lockNeeded(['fx'], was, manifest({ ...PINS, '@ai-ecoverse/py-pyyaml': '6.0.4-1' })), true);
  assert.equal(lockNeeded(['fx'], was, '{'), true, 'an unreadable package.json runs the lock, which then fails closed');
  assert.deepEqual(Object.keys(pyPins(was)), Object.keys(PINS).sort());
});

test('a failing lock.py pushes nothing, leaves wheels.lock as it was, and gets the one needs-a-hand comment', (t) => {
  const f = fixture(t);
  const head = f.head(AZ);
  const r = withEnv(f.env({ STUB_LOCK_FAIL: '1' }), () => refresh(f.clone, pr(head, 'azure-cli'), { dryRun: false }));
  assert.equal(r.pushed, undefined);
  assert.equal(r.hand, 'refresh-azure-cli-lock.mjs failed');
  assert.match(r.log, /^azure-cli-lock: FAIL lock\.py exited 1: lock\.py: the closure doesn't take cffi==9\.9\.9 \(@ai-ecoverse\/py-cffi@9\.9\.9-1\)\. Nothing was written\.$/m);
  assert.equal(f.head(AZ), head, 'nothing pushed');
  const body = handComment(head, r.hand, r.log);
  assert.ok(body.startsWith(MARKER));
  assert.match(body, new RegExp(`needs a hand\\*\\* on head ${head}`));
  assert.match(body, /stopped: refresh-azure-cli-lock\.mjs failed\. Nothing was pushed\./);
  assert.match(body, /azure-cli-lock: FAIL lock\.py exited 1/);
  git(f.clone, 'checkout', '-q', AZ);
  today(f.clone, f);
  const recipe = readFileSync(join(f.clone, 'packages/azure-cli/recipe.yaml'), 'utf8');
  const h = hook(f.clone, f, { STUB_LOCK_FAIL: '1' });
  assert.equal(h.status, 1, h.stdout + h.stderr);
  assert.match(h.stdout, /^azure-cli-lock: FAIL lock\.py exited 1: .*\. Nothing was written\.$/m);
  assert.equal(readFileSync(join(f.clone, 'packages/azure-cli/wheels.lock'), 'utf8'), f.staleLock, 'the half-written lock was put back');
  assert.equal(readFileSync(join(f.clone, 'packages/azure-cli/recipe.yaml'), 'utf8'), recipe);
  assert.deepEqual(git(f.clone, 'status', '--porcelain').split('\n').filter(Boolean).map((l) => l.trim().split(/\s+/).pop()).sort(), ['packages/azure-cli/package/package.json', 'packages/azure-cli/recipe.yaml']);
});

test('the hook refuses a uv that is not 0.6.6, and any uv call without --no-build, before uv runs', (t) => {
  const f = fixture(t);
  git(f.clone, 'checkout', '-q', AZ);
  today(f.clone, f);
  const v = hook(f.clone, f, { STUB_UV_VERSION: '0.7.0' });
  assert.equal(v.status, 1, v.stdout + v.stderr);
  assert.match(v.stdout, /^azure-cli-lock: FAIL \S+\/uv is uv 0\.7\.0, not 0\.6\.6, the uv wheels\.lock is made with\. Nothing was written\.$/m);
  assert.deepEqual(f.lockRuns(), [], 'lock.py never ran');
  const none = hook(f.clone, f, { PATH: '/usr/bin:/bin' });
  assert.equal(none.status, 1, none.stdout + none.stderr);
  assert.match(none.stdout, /^azure-cli-lock: FAIL no uv on PATH \(lock\.py needs uv 0\.6\.6\)\. Nothing was written\.$/m);
  for (const args of ['', '--no-build --build', '--build=yes --no-build']) {
    const b = hook(f.clone, f, { STUB_LOCK_UV_ARGS: args });
    assert.equal(b.status, 1, b.stdout + b.stderr);
    assert.match(b.stderr, /azure-cli-lock: refused uv pip compile/);
    assert.match(b.stdout, /^azure-cli-lock: FAIL lock\.py exited 1: .*\. Nothing was written\.$/m);
  }
  assert.deepEqual(f.uvCalls(), [], 'the real uv never ran');
  assert.equal(readFileSync(join(f.clone, 'packages/azure-cli/wheels.lock'), 'utf8'), f.staleLock);
  const ok = hook(f.clone, f);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(f.uvCalls().length, 1);
  assert.match(GUARD, /exec "\$HOMESCOOP_REAL_UV" "\$@"/);
  assert.equal(uvVersion('uv 0.6.6 (Homebrew 2025-03-12)'), '0.6.6');
  assert.equal(uvVersion('uv 0.6.6 (c1a0bb85e 2025-03-12)\n'), '0.6.6');
  assert.equal(uvVersion('pip 24'), null);
});

test('NEGATIVE: today\'s refresh (refresh-recipe-sha, sync-package-version, readme-table) moves the recipe to 2.94.0 and leaves wheels.lock on 2.93.0', (t) => {
  const f = fixture(t);
  git(f.clone, 'checkout', '-q', AZ);
  today(f.clone, f);
  const recipe = recipeOf(f.clone);
  const manifest = readFileSync(join(f.clone, 'packages/azure-cli/package/package.json'), 'utf8');
  assert.equal(recipe.version, '2.94.0');
  assert.equal(recipe.source.sha256, f.newSha);
  const stale = readFileSync(join(f.clone, 'packages/azure-cli/wheels.lock'), 'utf8');
  assert.equal(stale, f.staleLock, 'today\'s refresh never touches wheels.lock');
  assert.throws(() => checkLock(stale, recipe, manifest), /lock\.py wrote a wheels\.lock for azure-cli 2\.93\.0, the recipe is 2\.94\.0/);
  assert.deepEqual(f.lockRuns(), []);
  const h = hook(f.clone, f);
  assert.equal(h.status, 0, h.stdout + h.stderr);
  assert.match(h.stdout, /^azure-cli-lock: PASS azure-cli 2\.94\.0: packages\/azure-cli\/wheels\.lock refreshed$/m);
  checkLock(readFileSync(join(f.clone, 'packages/azure-cli/wheels.lock'), 'utf8'), recipe, manifest);
  const again = hook(f.clone, f);
  assert.match(again.stdout, /^azure-cli-lock: PASS azure-cli 2\.94\.0: packages\/azure-cli\/wheels\.lock is current$/m);
});

test('checkLock holds the lock to what build.sh checks: the release, the requirements sha256 and every py-* pin', () => {
  const recipe = { version: '2.94.0', source: { sha256: 'a'.repeat(64) } };
  const manifest = JSON.stringify({ dependencies: PINS });
  const lock = (over = {}) =>
    [`# azure-cli ${over.version ?? '2.94.0'}`, `# requirements ${over.sha ?? 'a'.repeat(64)} https://x`, ...Object.entries(over.pins ?? PINS).map(([n, p]) => `# homescoop ${n.slice(16)} 1.0 ${n}@${p} upstream -`), ''].join('\n');
  checkLock(lock(), recipe, manifest);
  assert.throws(() => checkLock(lock({ version: '2.93.0' }), recipe, manifest), /for azure-cli 2\.93\.0, the recipe is 2\.94\.0/);
  assert.throws(() => checkLock(lock({ sha: 'b'.repeat(64) }), recipe, manifest), /made from requirements b{64}, the recipe pins a{64}/);
  assert.throws(() => checkLock(lock({ pins: { ...PINS, '@ai-ecoverse/py-cffi': '2.1.1-1' } }), recipe, manifest), /py-\* pins/);
  assert.throws(() => checkLock('', recipe, manifest), /for azure-cli \(none\)/);
});

const NEWEST = '2026-12-01T10:00:00.123456Z';
const RUNNER = `import io, json, runpy, sys, urllib.request
served = json.load(open(sys.argv[1], encoding="utf-8"))
def urlopen(url, *a, **k):
    if url not in served:
        raise OSError("no network in this test: " + url)
    return io.BytesIO(served[url].encode("utf-8"))
urllib.request.urlopen = urlopen
sys.argv = sys.argv[2:]
runpy.run_path(sys.argv[0], run_name="__main__")
`;

function lockPy(t, source, { pins = [], files = {}, resolved = [] } = {}) {
  const dir = scratch(t);
  const pkg = join(dir, 'packages/azure-cli');
  mkdirSync(join(pkg, 'src'), { recursive: true });
  mkdirSync(join(pkg, 'package'));
  writeFileSync(join(pkg, 'src/lock.py'), source);
  const REQ = 'https://example.invalid/azure-cli-9.1.0/requirements.txt';
  const reqs = 'azure-cli==9.1.0\nazure-cli-core==9.1.0\ncryptography==48.0.1\nknack~=0.14.0\npsutil==6.1.0\n' + pins.map((p) => `${p}\n`).join('');
  writeFileSync(join(pkg, 'recipe.yaml'), ['name: azure-cli', 'version: "9.1.0"', 'source:', '  url: "https://example.invalid/azure-cli-{{version}}/requirements.txt"', `  sha256: "${sha(reqs)}"`, ''].join('\n'));
  writeFileSync(join(pkg, 'package/package.json'), `${JSON.stringify({ dependencies: PINS }, null, 2)}\n`);
  const file = (name, kind, at) => ({ packagetype: kind, filename: name, url: `https://files.example.invalid/${name}`, digests: { sha256: sha(name) }, upload_time_iso_8601: at });
  const pypi = {
    'azure-cli/9.1.0': [file('azure_cli-9.1.0-py3-none-any.whl', 'bdist_wheel', '2026-12-01T10:00:00.100000Z'), file('azure_cli-9.1.0.tar.gz', 'sdist', '2026-12-01T09:59:59.000000Z')],
    'azure-cli-core/9.1.0': [file('azure_cli_core-9.1.0-py3-none-any.whl', 'bdist_wheel', NEWEST), file('azure_cli_core-9.1.0.tar.gz', 'sdist', '2026-12-01T09:59:58.000000Z')],
    'cryptography/48.0.1': [file('cryptography-48.0.1.tar.gz', 'sdist', '2026-10-01T00:00:00.000000Z')],
    'psutil/6.1.0': [file('psutil-6.1.0.tar.gz', 'sdist', '2024-10-17T00:00:00.000000Z')],
    'knack/0.14.0': [file('knack-0.14.0-py3-none-any.whl', 'bdist_wheel', '2025-01-01T00:00:00.000000Z')],
    'pyyaml/6.0.4': [file('pyyaml-6.0.4.tar.gz', 'sdist', '2026-09-01T00:00:00.000000Z')],
  };
  for (const [release, [name, kind, at]] of Object.entries(files)) pypi[release] = [file(name, kind, at)];
  const upstream = { bcrypt: '5.0.0', cffi: '2.1.1', cryptography: '50.0.2', pycparser: '3.12', pynacl: '1.6.2', pyopenssl: '26.4.0' };
  const served = {
    [REQ]: reqs,
    ...Object.fromEntries(Object.entries(pypi).map(([k, urls]) => [`https://pypi.org/pypi/${k}/json`, JSON.stringify({ urls })])),
    ...Object.fromEntries(Object.entries(PINS).map(([n, p]) => [`https://registry.npmjs.org/${n}/${p}`, JSON.stringify({ name: n, version: p, homescoop: { upstream: upstream[n.slice(16)] } })])),
  };
  writeFileSync(join(dir, 'served.json'), JSON.stringify(served));
  writeFileSync(join(dir, 'runner.py'), RUNNER);
  writeFileSync(join(dir, 'resolved.txt'), ['azure-cli==9.1.0', 'azure-cli-core==9.1.0', 'bcrypt==5.0.0', 'cffi==2.1.1', 'cryptography==50.0.2', 'knack==0.14.0', 'pycparser==3.12', 'pynacl==1.6.2', 'pyopenssl==26.4.0', 'pyyaml==6.0.4', ...resolved, ''].join('\n'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'uv'), UV);
  chmodSync(join(bin, 'uv'), 0o755);
  writeFileSync(join(dir, 'uv.log'), '');
  return (...args) => {
    const r = spawnSync('python3', [join(dir, 'runner.py'), join(dir, 'served.json'), join(pkg, 'src/lock.py'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_UV_LOG: join(dir, 'uv.log'), STUB_UV_OUT: join(dir, 'resolved.txt'), STUB_UV_IN: join(dir, 'in.txt') },
    });
    const calls = readFileSync(join(dir, 'uv.log'), 'utf8').split('---\n').map((c) => c.split('\n').filter(Boolean)).filter((c) => c.length);
    writeFileSync(join(dir, 'uv.log'), '');
    let lock = null;
    try {
      lock = readFileSync(join(pkg, 'wheels.lock'), 'utf8');
    } catch {}
    rmSync(join(pkg, 'wheels.lock'), { force: true });
    const input = existsSync(join(dir, 'in.txt')) ? readFileSync(join(dir, 'in.txt'), 'utf8').split('\n') : [];
    return { ...r, calls, lock, input };
  };
}

function compileSpec(calls, newest) {
  assert.equal(calls.length, 1, 'one uv call');
  const argv = calls[0];
  assert.deepEqual(argv.slice(0, 2), ['pip', 'compile']);
  assert.ok(argv.includes('--no-build'), `uv ${argv.join(' ')} has no --no-build, so it may run an sdist's build backend`);
  const at = argv.indexOf('--exclude-newer');
  const ms = new Date(new Date(newest).getTime() + 1).toISOString().slice(0, 23);
  assert.equal(argv[at + 1], `${ms}${newest.slice(23)}`, `--exclude-newer ${argv[at + 1]} leaves out the newest pinned file (uploaded ${newest}): uv takes only files uploaded before it, to the millisecond`);
}

test('lock.py --no-build puts --no-build on uv\'s command line, and an --exclude-newer that still takes the release\'s newest file', (t) => {
  const run = lockPy(t, readFileSync(join(root, 'packages/azure-cli/src/lock.py'), 'utf8'));
  const r = run('--no-build');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  compileSpec(r.calls, NEWEST);
  assert.ok(r.calls[0].includes('2026-12-01T10:00:00.124456Z'));
  assert.match(r.lock, new RegExp(`^# exclude-newer ${NEWEST.replace(/\./g, '\\.')}$`, 'm'));
  assert.match(r.lock, /^# homescoop cffi 2\.1\.1 @ai-ecoverse\/py-cffi@2\.1\.1-2 upstream -$/m);
  assert.match(r.lock, /^azure-cli-core 9\.1\.0 pin wheel [0-9a-f]{64} https:\/\/files\.example\.invalid\/azure_cli_core-9\.1\.0-py3-none-any\.whl$/m);
  assert.match(r.lock, /^pyyaml 6\.0\.4 dep sdist:lib\/yaml [0-9a-f]{64} https:\/\/files\.example\.invalid\/pyyaml-6\.0\.4\.tar\.gz$/m);
  const hand = run();
  assert.equal(hand.status, 0, hand.stdout + hand.stderr);
  assert.ok(!hand.calls[0].includes('--no-build'), 'a run by hand without the flag resolves as before');
  assert.equal(hand.lock, r.lock, 'the same lock either way');
  const bad = run('--build');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /usage: lock\.py \[--no-build\]/);
  assert.deepEqual(bad.calls, []);
});

const AFTER = {
  pins: ['urllib3==2.8.0'],
  files: {
    'urllib3/2.8.0': ['urllib3-2.8.0-py3-none-any.whl', 'bdist_wheel', '2026-09-15T00:00:00.000000Z'],
    'urllib3/2.8.1': ['urllib3-2.8.1-py3-none-any.whl', 'bdist_wheel', '2026-12-15T00:00:00.000000Z'],
  },
  resolved: ['urllib3 @ https://files.example.invalid/urllib3-2.8.1-py3-none-any.whl'],
};
const byUrl = (input) => assert.ok(input.includes(AFTER.resolved[0]), `uv gets ${input.find((l) => l.startsWith('urllib3'))}, and leaves out what came after the release`);

test('a version published after the release: uv gets the one we are ahead with by its URL, and --exclude-newer stays the release\'s', (t) => {
  const source = readFileSync(join(root, 'packages/azure-cli/src/lock.py'), 'utf8');
  const r = lockPy(t, source, AFTER)('--no-build');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  compileSpec(r.calls, NEWEST);
  byUrl(r.input);
  assert.match(r.lock, /^# ahead urllib3 2\.8\.1 upstream 2\.8\.0: CVE-/m);
  assert.match(r.lock, /^urllib3 2\.8\.1 pin wheel [0-9a-f]{64} https:\/\/files\.example\.invalid\/urllib3-2\.8\.1-py3-none-any\.whl$/m);

  const now = 'f"{c} @ {pick(c, ahead[c][0])[2]}"';
  assert.equal(source.split(now).length, 2);
  const old = lockPy(t, source.replace(now, 'f"{c}=={ahead[c][0]}"'), AFTER)('--no-build');
  assert.throws(() => byUrl(old.input), /uv gets urllib3==2\.8\.1, and leaves out/);
});

test('NEGATIVE: main\'s lock.py before this change gives uv no --no-build and an --exclude-newer that leaves out azure-cli-core\'s wheel', (t) => {
  let old = readFileSync(join(root, 'packages/azure-cli/src/lock.py'), 'utf8');
  for (const [from, to] of [
    ['    if sys.argv[1:] not in ([], ["--no-build"]):\n        sys.exit("usage: lock.py [--no-build]")\n    build = sys.argv[1:]\n', ''],
    ['"--override", over, *build, "--python-version"', '"--override", over, "--python-version"'],
    ['"--exclude-newer", after(upload),', '"--exclude-newer", upload,'],
  ]) {
    assert.equal(old.split(from).length, 2, from);
    old = old.replace(from, to);
  }
  const r = lockPy(t, old)('--no-build');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.throws(() => compileSpec(r.calls, NEWEST), /has no --no-build/);
  assert.equal(r.calls[0][r.calls[0].indexOf('--exclude-newer') + 1], NEWEST);
  assert.throws(() => compileSpec([[...r.calls[0], '--no-build']], NEWEST), /leaves out the newest pinned file/);
});

test("ladder-build's renovate-refresh job installs uv 0.6.6 from its release tarball, checked against a pinned sha256, and changes nothing else", () => {
  const yaml = readFileSync(join(root, '.github/workflows/ladder-build.yml'), 'utf8');
  const jobs = yaml.slice(yaml.indexOf('\njobs:\n')).split(/\n(?= {2}[a-z][a-z0-9-]*:\n)/).slice(1);
  const job = jobs.find((j) => j.startsWith('  renovate-refresh:\n'));
  assert.ok(job, 'no renovate-refresh job');
  const steps = job.slice(job.indexOf('\n    steps:\n')).split(/\n(?= {6}- )/).slice(1);
  const names = steps.map((s) => s.match(/^ {6}- name: (.+)$/m)?.[1] ?? s.match(/^ {8}uses: (\S+)$/m)?.[1]);
  assert.deepEqual(names, ['The renovate-refresh App is configured', 'actions/create-github-app-token@v3', 'actions/checkout@v7', 'actions/setup-node@v7', "Install uv 0.6.6 for azure-cli's wheels.lock", 'Refresh and push']);
  const install = steps[4];
  assert.match(install, /^ {8}if: steps\.app\.outputs\.ok == 'true'$/m);
  assert.equal(install.match(/^ {10}PIN_UV: (\S+)$/m)?.[1], UV_VERSION, 'the job installs the uv the hook requires');
  assert.match(install, /^ {10}PIN_UV_SHA256: [0-9a-f]{64}$/m);
  const run = install.slice(install.indexOf('run: |'));
  const at = (re) => run.search(re);
  assert.ok(at(/\/releases\/download\/\$PIN_UV\/uv-x86_64-unknown-linux-gnu\.tar\.gz"/) > 0);
  assert.ok(at(/echo "\$PIN_UV_SHA256 {2}\$dir\/uv\.tar\.gz" \| sha256sum -c -/) > 0, 'the tarball is checked');
  assert.ok(at(/sha256sum -c/) < at(/tar -xzf/), 'checked before it is unpacked');
  assert.ok(at(/tar -xzf/) < at(/GITHUB_PATH/));
  assert.match(run, /set -euo pipefail/);
  assert.doesNotMatch(install, /secrets\.|steps\.token|GH_TOKEN|github\.token/, 'the install step gets no token');
  assert.match(job, /^ {4}permissions:\n {6}contents: read\n {4}env:/m, 'GITHUB_TOKEN stays read-only');
  assert.deepEqual([...new Set([...job.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))], ['RENOVATE_REFRESH_APP_KEY'], 'the App key is the only secret, as before');
  assert.doesNotMatch(job, /setup-uv|pip install|install\.sh/, 'uv comes from the checked tarball only');
});
