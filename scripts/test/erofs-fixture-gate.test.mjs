import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { erofsFixtureGate, erofsRecipes } from './erofs-fixture-gate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd, ...a) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', env }).trim();

const TREE = {
  'README.md': 'demo\n',
  'scripts/erofs-layer.sh': 'eval "$(bash "$ROOT/scripts/install-erofs-utils.sh" "$WORK/tools")"\n',
  'scripts/erofs-layer.py': 'print(0)\n',
  'scripts/install-erofs-utils.sh': 'echo tools\n',
  'scripts/unkernel-rootfs.sh': 'eval "$(bash "$ROOT/scripts/install-erofs-utils.sh" "$WORK/tools")"\n',
  'scripts/wrap.sh': 'bash "$ROOT/scripts/erofs-layer.sh" "$@"\n',
  'packages/box/recipe.yaml': 'version: 1\n',
  'packages/box/build.sh': 'read -r size unpacked < <(bash "$ROOT/scripts/erofs-layer.sh" "$IMG" box)\n',
  'packages/wrapped/build.sh': 'bash "$ROOT/scripts/wrap.sh" "$IMG" wrapped\n',
  'packages/rootfs/build.sh': 'bash "$ROOT/scripts/unkernel-rootfs.sh" rootfs alpine\n',
  'packages/mention/build.sh': '# like scripts/erofs-layer.sh\necho hi\n',
  'packages/zlib/recipe.yaml': 'version: 1\n',
};
const INPUTS = [
  'scripts/erofs-layer.sh', 'scripts/erofs-layer.py', 'scripts/install-erofs-utils.sh', 'scripts/test/unkernel-runtime-packages.test.mjs',
  'scripts/test/erofs-fixture-gate.mjs', 'scripts/list-touched-packages.mjs', 'packages/box/recipe.yaml', 'packages/wrapped/build.sh',
];
const UNRELATED = ['README.md', 'packages/zlib/recipe.yaml', 'packages/rootfs/build.sh', 'packages/mention/build.sh', 'scripts/unkernel-rootfs.sh', 'scripts/wrap.sh'];

function write(dir, files) {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'erofs-fixture-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const origin = join(dir, 'origin');
  mkdirSync(origin);
  git(origin, 'init', '-q');
  write(origin, TREE);
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'base');
  const fork = git(origin, 'rev-parse', 'HEAD');
  write(origin, { 'scripts/erofs-layer-extra.sh': 'main moved\n', 'packages/box/build.sh': 'bash "$ROOT/scripts/erofs-layer.sh" "$IMG" box\n' });
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'main moved');
  let n = 0;
  const branch = (paths) => {
    const name = `pr-${++n}`;
    git(origin, 'checkout', '-qb', name, fork);
    write(origin, Object.fromEntries(paths.map((p) => [p, `${TREE[p] ?? ''}echo ${name}\n`])));
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', name);
    return { name, sha: git(origin, 'rev-parse', 'HEAD') };
  };
  const merge = (onto, pr, name) => {
    git(origin, 'checkout', '-qb', name, onto);
    git(origin, 'merge', '-q', '--no-ff', '-m', `merge ${pr.name}`, pr.name);
    return git(origin, 'rev-parse', 'HEAD');
  };
  const clone = (ref, ...flags) => {
    const at = join(dir, `clone-${++n}`);
    git(dir, 'clone', '-q', ...flags, '--branch', ref, `file://${origin}`, at);
    return at;
  };
  const gate = (at, name, event) => {
    const path = join(dir, `event-${++n}.json`);
    writeFileSync(path, JSON.stringify(event));
    return erofsFixtureGate({ ...env, GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: path }, at);
  };
  const pullRequest = (paths) => {
    const pr = branch(paths);
    const ref = `pull/${n}/merge`;
    const head = merge('main', pr, ref);
    return { pr, head, at: clone(ref, '--depth=1') };
  };
  const prGate = (paths) => {
    const { pr, at } = pullRequest(paths);
    return gate(at, 'pull_request', { pull_request: { head: { sha: pr.sha } } });
  };
  return { dir, origin, branch, merge, clone, gate, pullRequest, prGate, main: () => git(origin, 'rev-parse', 'main') };
}

test('NEGATIVE (#2308): a pull request that touches none of the fixture\'s inputs skips it, though main moved two of them under it', (t) => {
  const f = fixture(t);
  const r = f.prGate(UNRELATED);
  assert.equal(r.run, false, r.why);
  assert.match(r.why, /^erofs-layer fixture: skipped, [0-9a-f]{12}\.\.[0-9a-f]{12} touches none of its inputs \(scripts\/erofs-layer\*, scripts\/install-erofs-utils\.sh, scripts\/test\/unkernel-runtime-packages\.test\.mjs, scripts\/test\/erofs-fixture-gate\.mjs, scripts\/list-touched-packages\.mjs, packages\/box\/, packages\/wrapped\/\), so it downloads nothing \(#2308\)$/);
});

test('a pull request that touches any one of its inputs runs it, and says which', (t) => {
  const f = fixture(t);
  for (const path of INPUTS) {
    const r = f.prGate([path, 'README.md']);
    assert.equal(r.run, true, `${path}: ${r.why}`);
    assert.match(r.why, new RegExp(`^erofs-layer fixture: runs, [0-9a-f]{12}\\.\\.[0-9a-f]{12} touches ${path.replace(/[.*]/g, '\\$&')}$`));
  }
  const all = f.prGate([...INPUTS, ...UNRELATED]);
  assert.equal(all.run, true);
  assert.match(all.why, / touches (?:[^ ,]+, ){4}[^ ,]+ and 3 more$/);
});

test('a merge group entry runs it only when its own range (base_sha..head_sha) touches an input, from a shallow or a full checkout', (t) => {
  const f = fixture(t);
  const base = f.main();
  const one = f.merge('main', f.branch(['README.md']), 'gh-readonly-queue/main/pr-1');
  const two = f.merge(one, f.branch(['scripts/erofs-layer.py']), 'gh-readonly-queue/main/pr-2');
  const first = f.gate(f.clone('gh-readonly-queue/main/pr-1', '--depth=1'), 'merge_group', { merge_group: { base_sha: base, head_sha: one } });
  assert.equal(first.run, false, first.why);
  assert.match(first.why, new RegExp(`skipped, ${base.slice(0, 12)}\\.\\.${one.slice(0, 12)} touches none`));
  const second = f.gate(f.clone('gh-readonly-queue/main/pr-2'), 'merge_group', { merge_group: { base_sha: base, head_sha: two } });
  assert.equal(second.run, true, second.why);
  assert.match(second.why, new RegExp(`runs, ${base.slice(0, 12)}\\.\\.${two.slice(0, 12)} touches scripts/erofs-layer\\.py$`));
});

test('NEGATIVE: when the change can\'t be known it runs: no payload, a checkout that isn\'t the merge commit or the group head, a base that can\'t be fetched', (t) => {
  const f = fixture(t);
  const { pr, head, at } = f.pullRequest(['README.md']);
  const missing = erofsFixtureGate({ ...env, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: join(f.dir, 'missing.json') }, at);
  assert.deepEqual(missing, { run: true, why: 'erofs-layer fixture: runs, the change is unknown (no pull_request event payload at GITHUB_EVENT_PATH, or no HEAD)' });
  const tip = f.gate(f.clone(pr.name, '--depth=1'), 'pull_request', { pull_request: { head: { sha: pr.sha } } });
  assert.deepEqual(tip, { run: true, why: `erofs-layer fixture: runs, the change is unknown (HEAD ${pr.sha} is not the pull request's merge commit of ${pr.sha})` });
  const other = f.gate(at, 'pull_request', { pull_request: { head: { sha: f.main() } } });
  assert.match(other.why, new RegExp(`^erofs-layer fixture: runs, the change is unknown \\(HEAD ${head} is not the pull request's merge commit of ${f.main()}\\)$`));
  const group = f.gate(at, 'merge_group', { merge_group: { base_sha: f.main(), head_sha: pr.sha } });
  assert.deepEqual(group, { run: true, why: `erofs-layer fixture: runs, the change is unknown (HEAD ${head} is not the merge group's head ${pr.sha})` });
  assert.equal(f.gate(at, 'merge_group', {}).run, true);
  const bare = join(f.dir, 'not-a-checkout');
  write(bare, { 'packages/box/build.sh': TREE['packages/box/build.sh'] });
  writeFileSync(join(bare, 'event.json'), JSON.stringify({ pull_request: { head: { sha: pr.sha } } }));
  const noHead = erofsFixtureGate({ ...env, GIT_CEILING_DIRECTORIES: f.dir, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: join(bare, 'event.json') }, bare);
  assert.deepEqual(noHead, missing);
  git(at, 'remote', 'set-url', 'origin', `file://${join(f.dir, 'gone')}`);
  const gone = f.gate(at, 'pull_request', { pull_request: { head: { sha: pr.sha } } });
  assert.deepEqual(gone, { run: true, why: `erofs-layer fixture: runs, the change is unknown (the base ${f.main()} could not be fetched or diffed)` });
});

test('outside a pull request or merge group run (a local npm test) it runs', (t) => {
  const f = fixture(t);
  const { at } = f.pullRequest(['README.md']);
  for (const name of ['push', '', undefined]) {
    assert.deepEqual(erofsFixtureGate({ ...env, GITHUB_EVENT_NAME: name }, at), { run: true, why: 'erofs-layer fixture: runs, not a pull request or merge group run' });
  }
});

test('homescoop\'s erofs recipes are the ones whose build runs erofs-layer.sh: slicc-box64 and wine64-fs, not the root images', () => {
  const recipes = erofsRecipes(root);
  for (const name of ['slicc-box64', 'wine64-fs']) assert.ok(recipes.includes(name), `${name} in ${recipes}`);
  for (const name of ['slicc-alpine', 'slicc-debian', 'unkernel']) assert.ok(!recipes.includes(name), `${name} not in ${recipes}`);
});
