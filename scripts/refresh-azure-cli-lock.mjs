#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RECIPE = 'azure-cli';
export const UV_VERSION = '0.6.6';
export const MANIFEST = `packages/${RECIPE}/package/package.json`;
export const LOCK = `packages/${RECIPE}/wheels.lock`;
export const LOCK_PY = `packages/${RECIPE}/src/lock.py`;
const PY = /^@ai-ecoverse\/py-/;
const DROP = /^(UV_|PIP_|PYTHON)|TOKEN|SECRET|PASSWORD|CREDENTIAL|(^|_)KEY$/i;

export const writes = (name) => (name === RECIPE ? ['wheels.lock'] : []);

export function pyPins(text) {
  if (text == null) return {};
  const deps = JSON.parse(text).dependencies || {};
  return Object.fromEntries(Object.keys(deps).filter((k) => PY.test(k)).sort().map((k) => [k, deps[k]]));
}

export function lockNeeded(pkgs, before, after) {
  if (pkgs.includes(RECIPE)) return true;
  try {
    return JSON.stringify(pyPins(before)) !== JSON.stringify(pyPins(after));
  } catch {
    return true;
  }
}

export const GUARD = `#!/bin/sh
for a in "$@"; do
  case "$a" in
    --build|--build=*) echo "azure-cli-lock: refused uv $*: --build" >&2; exit 97 ;;
  esac
done
for a in "$@"; do
  if [ "$a" = --no-build ]; then exec "$HOMESCOOP_REAL_UV" "$@"; fi
done
echo "azure-cli-lock: refused uv $*: no --no-build, so uv could run an sdist's build backend" >&2
exit 97
`;

const fail = (m) => {
  throw new Error(m);
};

function which(cmd, path) {
  for (const d of String(path || '').split(delimiter)) {
    if (!d) continue;
    const p = join(d, cmd);
    try {
      if (statSync(p).isFile()) return p;
    } catch {}
  }
  return null;
}

export function uvVersion(text) {
  return /^uv (\S+)/.exec(String(text || '').trim())?.[1] ?? null;
}

function recipeJson(root) {
  const r = spawnSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), RECIPE, '--json'], { encoding: 'utf8', cwd: root });
  if (r.status !== 0) fail(`read-recipe.mjs ${RECIPE}: ${(r.stderr || '').trim()}`);
  return JSON.parse(r.stdout);
}

export function checkLock(text, recipe, manifest) {
  const head = {};
  for (const line of text.split('\n')) {
    let m;
    if ((m = /^# azure-cli (\S+)$/.exec(line))) head.version = m[1];
    else if ((m = /^# requirements ([0-9a-f]{64}) (\S+)$/.exec(line))) head.sha = m[1];
    else if ((m = /^# homescoop \S+ \S+ (@ai-ecoverse\/py-[^@\s]+)@(\S+) /.exec(line))) (head.pins ||= {})[m[1]] = m[2];
  }
  if (head.version !== String(recipe.version)) fail(`lock.py wrote a wheels.lock for azure-cli ${head.version ?? '(none)'}, the recipe is ${recipe.version}`);
  if (!head.sha || head.sha !== recipe.source?.sha256) fail(`lock.py wrote a wheels.lock made from requirements ${head.sha ?? '(none)'}, the recipe pins ${recipe.source?.sha256}`);
  const want = pyPins(manifest);
  if (JSON.stringify(Object.fromEntries(Object.entries(head.pins || {}).sort())) !== JSON.stringify(want)) fail(`lock.py wrote a wheels.lock with the py-* pins ${JSON.stringify(head.pins || {})}, ${MANIFEST} has ${JSON.stringify(want)}`);
}

const lastLine = (s) => String(s || '').trim().split('\n').filter(Boolean).pop() || '';

export function refreshLock(root, { log = console.log, out = process.stdout, err = process.stderr } = {}) {
  const lockPath = join(root, LOCK);
  const before = existsSync(lockPath) ? readFileSync(lockPath) : null;
  const restore = () => {
    if (before === null) rmSync(lockPath, { force: true });
    else if (!existsSync(lockPath) || !readFileSync(lockPath).equals(before)) writeFileSync(lockPath, before);
  };
  const dir = mkdtempSync(join(tmpdir(), 'azure-cli-lock-'));
  try {
    if (!existsSync(join(root, LOCK_PY))) fail(`${LOCK_PY} is missing`);
    const real = which('uv', process.env.PATH);
    if (!real) fail(`no uv on PATH (lock.py needs uv ${UV_VERSION})`);
    const v = spawnSync(real, ['--version'], { encoding: 'utf8' });
    const got = v.status === 0 ? uvVersion(v.stdout) : null;
    if (got !== UV_VERSION) fail(`${real} is uv ${got ?? `that won't say its version (${lastLine(v.stderr || v.error?.message)})`}, not ${UV_VERSION}, the uv wheels.lock is made with`);
    const guard = join(dir, 'bin');
    mkdirSync(guard);
    writeFileSync(join(guard, 'uv'), GUARD);
    chmodSync(join(guard, 'uv'), 0o755);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !DROP.test(k)));
    Object.assign(env, {
      PATH: `${guard}${delimiter}${process.env.PATH}`,
      HOMESCOOP_REAL_UV: real,
      UV_NO_CONFIG: '1',
      UV_CACHE_DIR: join(dir, 'cache'),
      UV_PYTHON_DOWNLOADS: 'never',
    });
    log(`   python3 -I ${LOCK_PY} --no-build, with uv ${got} (${real}); a uv call without --no-build is refused`);
    const r = spawnSync('python3', ['-I', LOCK_PY, '--no-build'], { cwd: root, env, encoding: 'utf8', maxBuffer: 1 << 26, timeout: 8 * 60_000 });
    out.write(r.stdout || '');
    err.write(r.stderr || '');
    if (r.error || r.status !== 0) fail(`lock.py ${r.error ? `did not finish (${r.error.message})` : `exited ${r.status}`}: ${lastLine(r.stderr || r.stdout) || 'no output'}`);
    if (!existsSync(lockPath)) fail(`lock.py exited 0 but wrote no ${LOCK}`);
    const text = readFileSync(lockPath, 'utf8');
    const recipe = recipeJson(root);
    checkLock(text, recipe, readFileSync(join(root, MANIFEST), 'utf8'));
    return { version: String(recipe.version), changed: before === null || !Buffer.from(text).equals(before) };
  } catch (e) {
    restore();
    throw e;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  if (process.argv.length > 2) {
    console.error('usage: refresh-azure-cli-lock.mjs');
    process.exit(2);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  let r;
  try {
    r = refreshLock(root);
  } catch (e) {
    console.log(`azure-cli-lock: FAIL ${e instanceof Error ? e.message : e}. Nothing was written.`);
    process.exit(1);
  }
  console.log(`azure-cli-lock: PASS azure-cli ${r.version}: ${r.changed ? `${LOCK} refreshed` : `${LOCK} is current`}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
