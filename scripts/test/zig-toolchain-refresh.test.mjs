import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const NEXT = '0.99.1';
const PATHS = Object.fromEntries(['wasi-zig', 'wasi-zig-libc-src'].map((n) => [n, `packages/${n}/recipe.yaml`]));
const KEYS = { zig_sha256_linux_x64: 'x86_64-linux', zig_sha256_macos_arm64: 'aarch64-macos' };
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8', env }).trim();
const sha = (url) => createHash('sha256').update(`\xfd7zXZ\0the bytes of ${url}`, 'latin1').digest('hex');
const archive = (arch) => `https://ziglang.org/download/${NEXT}/zig-${arch}-${NEXT}.tar.xz`;
const INDEX = { [NEXT]: Object.fromEntries(Object.values(KEYS).map((arch) => [arch, { tarball: archive(arch), shasum: sha(archive(arch)) }])) };
const pinOf = (text, key) => new RegExp(`^  ${key}: "([^"]+)"`, 'm').exec(text)[1];

const curl = (index) => `#!/bin/sh
out=
url=
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out=$2; shift 2 ;;
    --connect-timeout|--retry|--retry-delay|-H|-w) shift 2 ;;
    -*) shift ;;
    *) url=$1; shift ;;
  esac
done
case "$url" in
  *index.json) printf '%s' '${JSON.stringify(index)}' > "$out" ;;
  *) printf '\\3757zXZ\\000the bytes of %s' "$url" > "$out" ;;
esac
`;

function repo(t, name, { index = INDEX, bump = (s) => s.replace(/^version: "[^"]+"/m, `version: "${NEXT}"`) } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'zig-refresh-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'scripts'));
  for (const f of readdirSync(join(root, 'scripts'))) if (statSync(join(root, 'scripts', f)).isFile()) copyFileSync(join(root, 'scripts', f), join(dir, 'scripts', f));
  const p = join(dir, PATHS[name]);
  mkdirSync(dirname(p), { recursive: true });
  const { version, source, sources = {} } = JSON.parse(execFileSync(process.execPath, ['scripts/read-recipe.mjs', name, '--json'], { cwd: root, encoding: 'utf8' }));
  let main = readFileSync(join(root, PATHS[name]), 'utf8').replace(/^repack:\n(?: .*\n)+/m, '');
  for (const s of [source, ...Object.values(sources)].filter((s) => s?.url)) main = main.replace(s.sha256, sha(s.url.replaceAll('{{version}}', s.version ?? version)));
  writeFileSync(p, main);
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin/curl'), curl(index));
  chmodSync(join(dir, 'bin/curl'), 0o755);
  git(dir, 'init', '-q');
  git(dir, 'add', '--', 'scripts', 'packages');
  git(dir, 'commit', '-qm', 'base');
  git(dir, 'checkout', '-qb', 'bump');
  const bumped = bump(main);
  assert.notEqual(bumped, main);
  writeFileSync(p, bumped);
  const run = () => spawnSync(process.execPath, ['scripts/refresh-recipe-sha.mjs', name], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, RECIPE_SHA_BASE: 'main' } });
  return { main, bumped, run, read: () => readFileSync(p, 'utf8') };
}

for (const name of ['wasi-zig', 'wasi-zig-libc-src']) {
  test(`a bump of ${name}'s version: takes the host Zig's checksums from ziglang.org, once (#2938)`, (t) => {
    const r = repo(t, name);
    const x = r.run();
    assert.equal(x.status, 0, x.stdout + x.stderr);
    const after = r.read();
    for (const [key, arch] of Object.entries(KEYS)) {
      assert.notEqual(pinOf(after, key), pinOf(r.main, key), key);
      assert.equal(pinOf(after, key), sha(archive(arch)), key);
    }
    assert.equal(r.run().status, 0);
    assert.equal(r.read(), after);
  });
}

test('a checksum that ziglang.org does not list, or that its archive does not have, writes nothing', (t) => {
  const wrong = structuredClone(INDEX);
  wrong[NEXT]['x86_64-linux'].shasum = 'a'.repeat(64);
  const moved = structuredClone(INDEX);
  moved[NEXT]['x86_64-linux'].tarball = 'https://example.org/zig.tar.xz';
  for (const [index, why] of [[{}, /lists no 0\.99\.1/], [{ [NEXT]: {} }, /lists no sha256 for .*zig-x86_64-linux-0\.99\.1/], [moved, /lists no sha256 for/], [wrong, /hashes to [0-9a-f]{64}, but https:\/\/ziglang\.org\/download\/index\.json lists a{64}/]]) {
    const r = repo(t, 'wasi-zig', { index });
    const x = r.run();
    assert.equal(x.status, 1, x.stdout);
    assert.match(x.stdout + x.stderr, why);
    assert.equal(r.read(), r.bumped);
  }
  const own = repo(t, 'wasi-zig', { bump: (s) => s.replace(/^version: "[^"]+"/m, `version: "${NEXT}"`).replace(/(zig_sha256_linux_x64: ")[^"]+/, `$1${'b'.repeat(64)}`) });
  const x = own.run();
  assert.equal(x.status, 1);
  assert.match(x.stdout, /which this branch set/);
  assert.equal(own.read(), own.bumped);
});
