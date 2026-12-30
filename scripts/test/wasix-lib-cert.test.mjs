import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeContext } from '../wasix-lib-cert-context.mjs';
import { forkPass, probeLdflags, probeLink } from '../wasix-lib-cert-link.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const harness = readFileSync(join(root, 'scripts/wasix-lib-cert.mjs'), 'utf8');
const LINK = { src: '/repo/packages/p/test/probe.c', lib: '/work/package/lib-pic', flags: ['-I/work/package/include', '-L/work/package/lib-pic', '-lp', '-lm'], out: '/work/probes/bin/probe-pic.wasm' };
const WHOLE = ['-Wl,--whole-archive', '{lib}/libopenblas.a', '-Wl,--no-whole-archive'];

function certMetas() {
  return readdirSync(join(root, 'packages'))
    .map((p) => [p, join(root, 'packages', p, 'cert/meta.json')])
    .filter(([, f]) => existsSync(f))
    .map(([p, f]) => [p, JSON.parse(readFileSync(f, 'utf8'))])
    .filter(([, m]) => Array.isArray(m.ci) && m.ci.some((c) => typeof c === 'string' && c.includes('scripts/wasix-lib-cert.mjs')));
}

test('a probe without ldflags links exactly as before: source, pkg-config flags, --fatal-warnings', () => {
  assert.deepEqual(probeLdflags({ name: 'probe' }, LINK.lib), []);
  assert.deepEqual(probeLink({ name: 'probe' }, LINK), ['-O2', LINK.src, ...LINK.flags, '-Wl,--fatal-warnings', '-o', LINK.out]);
});

test("a probe's ldflags reach the link after the source and before the pkg-config flags, {lib} as the flavour's lib dir", () => {
  const p = { name: 'probe', ldflags: WHOLE };
  assert.deepEqual(probeLdflags(p, LINK.lib), ['-Wl,--whole-archive', '/work/package/lib-pic/libopenblas.a', '-Wl,--no-whole-archive']);
  assert.deepEqual(probeLink(p, LINK), [
    '-O2',
    LINK.src,
    '-Wl,--whole-archive',
    '/work/package/lib-pic/libopenblas.a',
    '-Wl,--no-whole-archive',
    ...LINK.flags,
    '-Wl,--fatal-warnings',
    '-o',
    LINK.out,
  ]);
  assert.deepEqual(probeLdflags({ name: 'probe', ldflags: ['-lm', '-Wl,--export=f'] }, LINK.lib), ['-lm', '-Wl,--export=f']);
});

test('a bad ldflags value is rejected, naming the probe', () => {
  const bad = [
    ['-Wl,--whole-archive', /must be a non-empty array of strings/],
    [[], /must be a non-empty array of strings/],
    [null, /must be a non-empty array of strings/],
    [[3], /3 is not one argument/],
    [[''], /"" is not one argument/],
    [['-Wl,--whole-archive {lib}/libopenblas.a'], /is not one argument/],
    [['-Wl,--no-fatal-warnings'], /would let a bad link pass: a warning, an unresolved symbol or a duplicate/],
    [['-Wl,--whole-archive,--no-fatal-warnings'], /would let a bad link pass/],
    [['-Wl,--allow-undefined'], /would let a bad link pass/],
    [['-Wl,--allow-undefined-file=syms.txt'], /would let a bad link pass/],
    [['-Wl,--import-undefined'], /would let a bad link pass/],
    [['-Wl,--unresolved-symbols=ignore-all'], /would let a bad link pass/],
    [['-Wl,--warn-unresolved-symbols'], /would let a bad link pass/],
    [['-Wl,--allow-multiple-definition'], /would let a bad link pass/],
    [['-DNDEBUG'], /-DNDEBUG is not -Wl,<options> without a path, -l<name> or \{lib\}\/<file>/],
    [['-O0'], /is not -Wl,<options>/],
    [['-l'], /is not -Wl,<options>/],
    [['-l:/usr/lib/libx.a'], /is not -Wl,<options>/],
    [['/usr/lib/libopenblas.a'], /is not -Wl,<options>/],
    [['-Wl,/usr/lib/libopenblas.a'], /is not -Wl,<options> without a path/],
    [['-Wl,-L/usr/lib'], /is not -Wl,<options> without a path/],
    [['-Wl,@link.rsp'], /is not -Wl,<options> without a path/],
    [['{pkg}/lib/libopenblas.a'], /is not -Wl,<options>/],
    [['{lib}/../../etc/libx.a'], /is not -Wl,<options>/],
    [['-Wl,--whole-archive,{lib}/libopenblas.a'], /is not -Wl,<options>/],
  ];
  for (const [ldflags, why] of bad) {
    for (const call of [() => probeLdflags({ name: 'obprobe', ldflags }, LINK.lib), () => probeLink({ name: 'obprobe', ldflags }, LINK)]) {
      assert.throws(call, (e) => /^cert\/meta\.json probe obprobe: ldflags /.test(e.message) && why.test(e.message), JSON.stringify(ldflags));
    }
  }
});

test('the harness links every probe through probeLink and checks every probe\'s ldflags before it installs anything', () => {
  assert.match(harness, /import \{ forkPass, probeLdflags, probeLink \} from '\.\/wasix-lib-cert-link\.mjs';/);
  assert.match(harness, /sh\(p\.cc \? join\(pkg, p\.cc\) : 'wasixcc', probeLink\(p, \{ src, lib: join\(pkg, f\.lib\), flags, out: /);
  assert.doesNotMatch(harness, /'-Wl,--fatal-warnings'/);
  assert.ok(harness.indexOf('for (const p of meta.probes) probeLdflags(p,') < harness.indexOf('install-wasixcc.sh'));
});

test('a probe with "fork": true goes through wasm-opt --asyncify in place, and no other probe does', () => {
  const pass = forkPass('p.wasm');
  assert.equal(pass[0], '--asyncify');
  assert.ok(pass.includes('--pass-arg=asyncify-imports@wasix_32v1.proc_fork'));
  assert.deepEqual(pass.slice(-3), ['p.wasm', '-o', 'p.wasm']);
  assert.match(harness, /if \(p\.fork\) \{\n.*\n.*wasm-opt'\), forkPass\(out\)/);
  assert.equal(harness.match(/forkPass\(/g).length, 1);
  const probe = Object.fromEntries(certMetas())['wasix-libsodium'].probes[0];
  assert.equal(probe.fork, true, "wasix-libsodium's probe forks");
});

test("every wasix-lib-cert package's probes have valid ldflags, and wasix-openblas's obprobe links the whole archive (#2646)", () => {
  const metas = certMetas();
  assert.ok(metas.some(([p]) => p === 'wasix-openblas'), 'wasix-openblas runs scripts/wasix-lib-cert.mjs');
  for (const [p, meta] of metas) {
    for (const probe of meta.probes) assert.doesNotThrow(() => probeLdflags(probe, 'lib'), `${p} ${probe.name}`);
  }
  const ob = Object.fromEntries(metas)['wasix-openblas'].probes;
  assert.deepEqual(ob.find((x) => x.name === 'obprobe').ldflags, WHOLE);
  assert.equal(ob.find((x) => x.name === 'obblock').ldflags, undefined, 'obblock links as a consumer would: pkg-config flags only');
});

test('a spec runs a command as root or as a user it adds (#1876)', async () => {
  const calls = [];
  const kernel = {
    run: async (argv, o) => (calls.push([argv, o]), { status: 0, stdout: '', stderr: '' }),
    users: { add: async (user) => ({ uid: 1000, gid: 1000, home: `/home/${user.name}`, ...user }) },
  };
  const ctx = probeContext(kernel);
  assert.equal(ctx.assert, assert);
  assert.deepEqual(await ctx.addUser({ name: 'fio' }), { uid: 1000, gid: 1000, home: '/home/fio', name: 'fio' });
  assert.deepEqual(await ctx.run(['p']), { status: 0, stdout: '', stderr: '' });
  await ctx.run(['p', 'x'], { cwd: '/home/fio', env: { A: '1' }, stdin: 'in', user: 'fio' });
  await ctx.run(['p'], { user: 0 });
  assert.deepEqual(calls, [
    [['p'], { cwd: '/home', env: {}, stdin: undefined }],
    [['p', 'x'], { cwd: '/home/fio', env: { A: '1' }, stdin: 'in', user: 'fio' }],
    [['p'], { cwd: '/home', env: {}, stdin: undefined, user: 0 }],
  ]);
  assert.match(harness, /const ctx = probeContext\(kernel\);/);
});
