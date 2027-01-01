import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildScripts, toolchainInputs } from '../list-touched-packages.mjs';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(scripts, '..');

const MEMBERS = { preopens: ['__wasilibc_find_abspath'], getcwd: ['getcwd', '__wasilibc_cwd'], chdir: ['chdir'], posix: ['open', 'stat'] };
const lookup = (n) => `int f${n}() {\n  // If we can't find a preopen for it, fail as if we can't find the path.\n  if (dirfd == -1) {\n    errno = ENOENT;\n    return -1;\n  }\n}\n`;
const posix = (n) => `${Array.from({ length: n }, (_, i) => lookup(i)).join('')}int other() { errno = ENOENT; }\n`;

function patch(t, { places = 24, members = MEMBERS, libc = 'wasi-sdk-33', stillUsed = '', down = [], prefix = 'wasi-libc-paths-', flags = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  const sdk = join(dir, 'sdk/bin');
  mkdirSync(bin);
  mkdirSync(sdk, { recursive: true });
  const tool = (at, name, body) => writeFileSync(join(at, name), `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`, { mode: 0o755 });
  writeFileSync(join(dir, 'posix.c'), posix(places));
  writeFileSync(join(dir, 'libc.a'), 'archive');
  const source = join(dir, `wasi-libc-${libc}/libc-bottom-half/sources`);
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, 'posix.c'), posix(places));
  spawnSync('tar', ['-czf', join(dir, 'archive.tgz'), '-C', dir, `wasi-libc-${libc}`]);
  tool(
    bin,
    'curl',
    `url="\${@: -1}"; echo "$url" >> '${dir}/urls'; ${down.map((host) => `[[ "$url" != https://${host}/* ]] || exit 22;`).join(' ')} case "$url" in *.c) cat '${dir}/posix.c';; *) cat '${dir}/archive.tgz';; esac`,
  );
  tool(bin, 'shasum', `if [[ " $* " == *" -c "* ]]; then cat >/dev/null; echo OK; else echo "${'0'.repeat(64)}  x"; fi`);
  tool(sdk, 'clang', `echo "$*" >> '${dir}/clang'; src= out=; while (($#)); do case "$1" in -c) src="$2";; -o) out="$2";; esac; shift; done; cp "$src" "$out"; cp "$src" '${dir}/'compiled-"$(basename "$src")"`);
  const names = Object.keys(members).map((m) => `${m}.c.obj`);
  tool(sdk, 'llvm-ar', `case "$1" in t) printf '%s\\n' ${names.map((n) => `'${n}'`).join(' ')} memcpy.c.obj;; x) shift 2; touch "$@";; *) echo "$*" >> '${dir}/ar';; esac`);
  const symbols = Object.entries(members).map(([m, list]) => `*/old/${m}.c.obj) printf '0001 T %s\\n' ${list.join(' ')};;`).join(' ');
  tool(
    sdk,
    'llvm-nm',
    `kind="$2"; shift 2; for f in "$@"; do case "$kind:$f" in --undefined-only:*) printf '%s\\n' '${stillUsed && `U ${stillUsed}`}';; ${symbols.replaceAll('*/old', '--defined-only:*/old')} *wasi-libc-paths.o) printf '0001 T %s\\n' __wasilibc_find_abspath getcwd chdir;; *posix.o) printf '0001 T %s\\n' open stat;; esac; done`,
  );
  const r = spawnSync('bash', [join(scripts, 'wasi-libc-paths.sh'), join(dir, 'sdk'), 'wasm32-wasip1', join(dir, 'libc.a'), libc, join(dir, 'out'), ...flags], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);
  return { status: r.status, out: r.stdout + r.stderr, urls: read('urls'), posix: read('compiled-posix.c'), ar: read('ar'), clang: read('clang'), libc: read('out/libc.a') };
}

test('wasi-libc-paths.sh replaces the four path objects and keeps the lookup error in posix.c', (t) => {
  const r = patch(t);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^wasi-libc-paths: PASS wasm32-wasip1 wasi-sdk-33 0{64} /m);
  assert.equal(r.urls, 'https://raw.githubusercontent.com/WebAssembly/wasi-libc/wasi-sdk-33/libc-bottom-half/sources/posix.c\n');
  assert.equal(r.posix.match(/errno = ENOENT/g).length, 1, 'only the assignment that is not about a preopen stays');
  assert.match(r.ar, /^dD \S+ preopens\.c\.obj getcwd\.c\.obj chdir\.c\.obj posix\.c\.obj$/m);
  assert.equal(r.libc, 'archive');
});

test('wasi-libc-paths.sh takes posix.c from the source archive when the first host fails', (t) => {
  const r = patch(t, { down: ['raw.githubusercontent.com'] });
  assert.equal(r.status, 0, r.out);
  assert.match(r.urls, /\nhttps:\/\/codeload\.github\.com\/WebAssembly\/wasi-libc\/tar\.gz\/refs\/tags\/wasi-sdk-33\n$/);
  assert.equal(r.posix.match(/errno = ENOENT/g).length, 1);
});

test("wasi-libc-paths.sh knows wasi-sdk 35's posix.c, and an SDK's own report-error.h comes before ours", (t) => {
  const r = patch(t, { libc: 'wasi-sdk-35' });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.urls, 'https://raw.githubusercontent.com/WebAssembly/wasi-libc/wasi-sdk-35/libc-bottom-half/sources/posix.c\n');
  assert.match(r.clang, /^(?=.* -idirafter \S+\/include )(?=.*posix\.c ).*$/m);
  assert.doesNotMatch(r.clang, / -I/);
});

test('wasi-libc-paths.sh --for-programs builds the variant that follows upstream on other hosts, and nothing else does', (t) => {
  const variant = /^(?=.* -DWASI_LIBC_PATHS_FOR_PROGRAMS )(?=.*wasi-libc-paths\.c ).*$/m;
  const programs = patch(t, { flags: ['--for-programs'] });
  assert.equal(programs.status, 0, programs.out);
  assert.match(programs.clang, variant);
  const tools = patch(t);
  assert.equal(tools.status, 0, tools.out);
  assert.doesNotMatch(tools.clang, /WASI_LIBC_PATHS_FOR_PROGRAMS/);
  assert.match(readFileSync(join(scripts, 'wasi-libc-paths.c'), 'utf8'), /#ifdef WASI_LIBC_PATHS_FOR_PROGRAMS/);
  const typo = patch(t, { flags: ['--for-program'] });
  assert.equal(typo.status, 2, typo.out);
  assert.match(typo.out, /^usage: wasi-libc-paths\.sh /m);
  assert.equal(typo.libc, null);
});

test('the fake shasum checks only when -c is an argument, not when a folder name has -c in it', (t) => {
  const r = patch(t, { prefix: 'wasi-libc-paths-c' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^wasi-libc-paths: PASS wasm32-wasip1 wasi-sdk-33 0{64} /m);
});

test('wasi-libc-paths.sh fails on a libc it does not know, and writes nothing', (t) => {
  for (const [options, why] of [
    [{ libc: 'wasi-sdk-99' }, /FAIL no sha256 pin for wasi-sdk-99's/],
    [{ down: ['raw.githubusercontent.com', 'codeload.github.com'] }, /FAIL no posix\.c for wasi-sdk-33 with sha256 [0-9a-f]{64}/],
    [{ places: 23 }, /FAIL posix\.c turns a missing preopen into ENOENT in 23 places, not 24/],
    [{ members: { ...MEMBERS, posix: ['open', 'stat', 'newcall'] } }, /FAIL \S+ also defines newcall/],
    [{ members: { preopens: [], getcwd: [], posix: [] } }, /FAIL \S+ has not exactly one chdir member: none/],
    [{ stillUsed: '__wasilibc_cwd' }, /FAIL another member of \S+ uses __wasilibc_cwd/],
  ]) {
    const r = patch(t, options);
    assert.notEqual(r.status, 0, `${why}: ${r.out}`);
    assert.match(r.out, why);
    assert.doesNotMatch(r.out, /PASS/);
    assert.equal(r.libc, null);
  }
});

test('check-rust-wasi-sdk.mjs --print names the wasi-sdk a Rust release builds its libc from', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rust-wasi-sdk-print-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'Dockerfile'), 'ENV WASI_SDK_PATH=/tmp/wasi-sdk-33.0-x86_64-linux\n');
  const r = spawnSync(process.execPath, [join(scripts, 'check-rust-wasi-sdk.mjs'), '1.98.1', '--print', '--dockerfile', join(dir, 'Dockerfile')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'wasi-sdk-33\n');
});

test("zig-wasi-libc-paths.sh refuses sources that aren't the Zig release it was written for, and an unknown option", (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zig-wasi-libc-paths-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sources = join(dir, 'libc/wasi/libc-bottom-half/sources');
  mkdirSync(sources, { recursive: true });
  for (const f of ['preopens.c', 'getcwd.c', 'chdir.c', 'posix.c']) writeFileSync(join(sources, f), 'int x;\n');
  const run = (...args) => spawnSync('bash', [join(scripts, 'zig-wasi-libc-paths.sh'), dir, ...args], { encoding: 'utf8' });
  const other = run('--for-programs');
  assert.equal(other.status, 1, other.stdout);
  assert.match(other.stderr, /FAIL the files in \S+ are not Zig 0\.17\.1's/);
  assert.equal(readFileSync(join(sources, 'preopens.c'), 'utf8'), 'int x;\n');
  const typo = run('--for-program');
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /^usage: /);
});

test('only the packages that call wasi-libc-paths.sh rebuild when it or its C file changes', () => {
  const users = [];
  for (const name of readdirSync(join(root, 'packages')).filter((p) => existsSync(join(root, 'packages', p, 'recipe.yaml')))) {
    const builds = buildScripts(name).filter((s) => s.path.startsWith('packages/')).map((s) => s.text).join('\n');
    const calls = /(?<!zig-)\bwasi-libc-paths\.sh\b/.test(builds);
    const zig = /\bzig-wasi-libc-paths\.sh\b/.test(builds);
    const lists = /^inputs:\n(?: {2}- .*\n)*? {2}- scripts\/wasi-libc-paths\.c$/m.test(readFileSync(join(root, 'packages', name, 'recipe.yaml'), 'utf8'));
    assert.equal(lists, calls || zig, `packages/${name}/recipe.yaml: inputs lists scripts/wasi-libc-paths.c exactly when build.sh uses it`);
    if (!calls) continue;
    users.push(name);
    assert.ok(toolchainInputs(name).includes('scripts/wasi-libc-paths.sh'), name);
  }
  assert.ok(users.includes('wasi-ripgrep'));
  assert.doesNotMatch(readFileSync(join(scripts, 'build-common.sh'), 'utf8'), /wasi-libc-paths/);
});

test('a package that ships the --for-programs library compares it with the stock one in its build, and rebuilds when the check changes', () => {
  const ships = readdirSync(join(root, 'packages')).filter((p) => existsSync(join(root, 'packages', p, 'build.sh')) && / --for-programs$/m.test(readFileSync(join(root, 'packages', p, 'build.sh'), 'utf8')));
  assert.deepEqual(ships, ['wasi-rustc', 'wasi-zig', 'wasi-zig-libc-src']);
  for (const name of ships.filter((n) => n !== 'wasi-zig-libc-src')) {
    const build = readFileSync(join(root, 'packages', name, 'build.sh'), 'utf8');
    assert.ok(build.indexOf('scripts/wasi-libc-paths-check.mjs') > build.indexOf(' --for-programs'), `${name}: the check runs after the library is built`);
    const recipe = readFileSync(join(root, 'packages', name, 'recipe.yaml'), 'utf8');
    for (const input of ['wasi-libc-paths.c', 'wasi-libc-paths-check.mjs', 'wasi-libc-paths-probe.c']) assert.ok(recipe.includes(`\n  - scripts/${input}\n`), `${name}: ${input}`);
  }
});
