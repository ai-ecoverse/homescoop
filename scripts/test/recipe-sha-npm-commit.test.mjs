import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', RECIPE_SHA_BASE: '' };
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', env }).trim();

function upstream(root) {
  const dir = join(root, 'up');
  mkdirSync(dir);
  git(dir, 'init', '-q');
  const release = (version) => {
    writeFileSync(join(dir, 'version.txt'), `${version}\n`);
    git(dir, 'add', '--', 'version.txt');
    git(dir, 'commit', '-qm', version);
    const commit = git(dir, 'rev-parse', 'HEAD');
    const file = join(root, `up-${commit}.tar.gz`);
    writeFileSync(file, execFileSync('gzip', ['-n'], { input: execFileSync('git', ['archive', `--prefix=up-${commit}/`, 'HEAD'], { cwd: dir, env }) }));
    return { commit, tree: git(dir, 'rev-parse', 'HEAD^{tree}'), sha: sha(file) };
  };
  return { dir, old: release('1.0.1'), middle: release('between'), next: release('1.0.2') };
}

function npmTarball(root, release, said) {
  const dir = join(root, 'npm');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'package'), { recursive: true });
  writeFileSync(join(dir, 'package/package.json'), JSON.stringify({ name: 'fx', version: said }));
  const file = join(root, `fx-${release}.tgz`);
  execFileSync('tar', ['-czf', file, '-C', dir, 'package']);
  return sha(file);
}

const recipe = ({ root, up, version, npmSha, pin, from = '    commit_from: "npm"' }) => `name: fx
builder: host
version: "${version}"
source:
  url: "file://${root}/fx-{{version}}.tgz"
  sha256: "${npmSha}"
sources:
  upstream:
    url: "file://${root}/up-${pin.commit}.tar.gz"
    sha256: "${pin.sha}"
    git: "file://${up.dir}"
    commit: "${pin.commit}"
    tree: "${pin.tree}"
${from}
`;

const manifest = (commit) => `${JSON.stringify({ name: 'fx', homescoop: { source: `o/up@${commit}` } }, null, 2)}\n`;

function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), 'recipe-sha-npm-'));
  try {
    const up = upstream(root);
    const repo = join(root, 'repo');
    mkdirSync(join(repo, 'scripts'), { recursive: true });
    mkdirSync(join(repo, 'packages/fx/package'), { recursive: true });
    for (const f of ['refresh-recipe-sha.mjs', 'read-recipe.mjs', 'source-tree.mjs']) copyFileSync(join(scripts, f), join(repo, 'scripts', f));
    const files = { recipe: join(repo, 'packages/fx/recipe.yaml'), manifest: join(repo, 'packages/fx/package/package.json') };
    const npmSha = npmTarball(root, '1.0.1', `1.0.1+g${up.old.commit.slice(0, 7)}`);
    const base = recipe({ root, up, version: '1.0.1', npmSha, pin: up.old });
    const start = (text) => {
      writeFileSync(files.recipe, text);
      writeFileSync(files.manifest, manifest(up.old.commit));
      git(repo, 'init', '-q');
      git(repo, 'add', '--', 'packages');
      git(repo, 'commit', '-qm', 'base');
    };
    const run = (...extra) => {
      const r = spawnSync(process.execPath, [join(repo, 'scripts/refresh-recipe-sha.mjs'), 'fx', '--base', 'main', ...extra], { cwd: repo, encoding: 'utf8', env });
      return { status: r.status, out: r.stdout + r.stderr };
    };
    fn({ root, up, base, npmSha, start, run, files, read: (f) => readFileSync(files[f], 'utf8'), bump: (said, text = base) => {
      npmTarball(root, '1.0.2', said);
      writeFileSync(files.recipe, text.replace('version: "1.0.1"', 'version: "1.0.2"'));
    } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a version-only bump pins the commit that the npm tarball\'s version names', () =>
  fixture(({ root, up, base, start, run, read, bump }) => {
    start(base);
    bump(`1.0.2+g${up.next.commit.slice(0, 7)}`);
    const r = run();
    assert.equal(r.status, 0, r.out);
    assert.ok(r.out.includes(`recipe-sha: REPIN fx/upstream 1.0.2+g${up.next.commit.slice(0, 7)} ${up.old.commit}→${up.next.commit}`), r.out);
    assert.equal(read('recipe'), recipe({ root, up, version: '1.0.2', npmSha: sha(join(root, 'fx-1.0.2.tgz')), pin: up.next }));
    assert.equal(read('manifest'), manifest(up.next.commit));
    const again = run('--check', '--verify-tree');
    assert.equal(again.status, 0, again.out);
    assert.match(again.out, new RegExp(`commit_from 1\\.0\\.2\\+g[0-9a-f]{7}: ${up.next.commit} \\(pinned\\)`));
  }));

test('NEGATIVE: without commit_from the old commit stays', () =>
  fixture(({ up, base, start, run, read, bump }) => {
    const plain = base.replace('    commit_from: "npm"\n', '');
    start(plain);
    bump(`1.0.2+g${up.next.commit.slice(0, 7)}`, plain);
    assert.equal(run().status, 0);
    assert.ok(read('recipe').includes(up.old.commit));
    assert.equal(read('manifest'), manifest(up.old.commit));
  }));

const refused = (name, prepare, message) =>
  test(name, () =>
    fixture((fx) => {
      fx.start(fx.base);
      prepare(fx);
      const before = [fx.read('recipe'), fx.read('manifest')];
      const r = fx.run();
      assert.notEqual(r.status, 0, r.out);
      assert.match(r.out, message);
      assert.deepEqual([fx.read('recipe'), fx.read('manifest')], before);
    }));

refused('an npm version that names no commit is refused', ({ bump }) => bump('1.0.2'), /calls itself 1\.0\.2, not 1\.0\.2\+g<commit>/);
refused('an npm tarball of another release is refused', ({ up, bump }) => bump(`1.0.3+g${up.next.commit.slice(0, 7)}`), /calls itself 1\.0\.3\+g[0-9a-f]{7}, not 1\.0\.2/);
refused('a commit that upstream\'s branches don\'t have is refused', ({ bump }) => bump('1.0.2+g0123456'), /has no single commit 0123456 on a branch/);
refused('new bytes for a version the base already has are refused', ({ root, up }) => npmTarball(root, '1.0.1', `1.0.1+g${up.next.commit.slice(0, 7)}`), /changed bytes for an unchanged URL/);
refused('a commit that the branch set itself is not replaced', ({ up, files, bump }) => {
  bump(`1.0.2+g${up.next.commit.slice(0, 7)}`);
  writeFileSync(files.recipe, readFileSync(files.recipe, 'utf8').replaceAll(up.old.commit, up.middle.commit));
}, /this branch set that commit/);
refused('commit_from with another value is refused', ({ up, files, bump }) => {
  bump(`1.0.2+g${up.next.commit.slice(0, 7)}`);
  writeFileSync(files.recipe, readFileSync(files.recipe, 'utf8').replace('commit_from: "npm"', 'commit_from: "pypi"'));
}, /sources\.upstream\.commit_from must be "npm"/);

test('the same version naming another commit than the base pinned is refused', () =>
  fixture(({ root, up, start, run, read }) => {
    const npmSha = npmTarball(root, '1.0.1', `1.0.1+g${up.next.commit.slice(0, 7)}`);
    const text = recipe({ root, up, version: '1.0.1', npmSha, pin: up.old });
    start(text);
    const r = run();
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /for the same version, so the npm release moved upstream/);
    assert.equal(read('recipe'), text);
  }));
