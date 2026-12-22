import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandFiles, emscriptenPackages, formatState, loadList, main, ownSource, parseList, parseState, programsOf, record } from '../kernel-mode-imports.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const scripts = join(root, 'scripts');
const KERNEL = '@ai-ecoverse/slicc-kernel';
const DEMO = '@ai-ecoverse/wasm-demo';
const STATE = 'scripts/kernel-mode-imports.json';
const LIST = {
  env: ['__pthread_create_js', '__syscall_openat', '__syscall_pipe2', 'exit'],
  wasi_snapshot_preview1: ['fd_write', 'proc_exit'],
  prefixes: { env: ['invoke_'] },
  unsupported: { env: ['__pthread_create_js'] },
};
const FLOORS = [
  { module: 'env', name: '__syscall_pipe2', kernel: '1.209.3', mode: 'kernel', why: 'w' },
  { module: 'env', name: '__syscall_later', kernel: '1.211.0', mode: 'kernel', why: 'w' },
];
const WRITE = 'wasi_snapshot_preview1.fd_write';
const OPEN = 'env.__syscall_openat';
const NEW = 'env.__syscall_new';

const str = (s) => [s.length, ...Buffer.from(s, 'latin1')];
const section = (id, body) => {
  assert.ok(body.length < 128 * 128);
  return [id, (body.length & 0x7f) | 0x80, body.length >> 7, ...body];
};

function wasm(keys, { main: name = 'main', memory = false } = {}) {
  const imports = keys.map((k) => [...str(k.slice(0, k.indexOf('.'))), ...str(k.slice(k.indexOf('.') + 1)), 0, 0]);
  if (memory) imports.push([...str('env'), ...str('memory'), 2, 0, 1]);
  const exported = name ? section(7, [1, ...str(name), 0, keys.length]) : [];
  return Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...section(1, [1, 0x60, 0, 0]), ...section(2, [imports.length, ...imports.flat()]), ...section(3, [1, 0]), ...exported, ...section(10, [1, 2, 0, 0x0b])]);
}

function put(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content));
}

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kernel-mode-imports-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function repo(t, { state = {}, list = LIST, files = {} } = {}) {
  const dir = scratch(t);
  for (const f of ['kernel-mode-imports.mjs', 'kernel-import-floor.mjs', 'cert-kernel-floor.mjs', 'npm-tag.mjs', 'gate.mjs']) {
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    copyFileSync(join(scripts, f), join(dir, 'scripts', f));
  }
  put(join(dir, 'scripts/kernel-import-floors.json'), FLOORS);
  put(join(dir, STATE), formatState(state));
  put(join(dir, 'package.json'), { devDependencies: { [KERNEL]: '1.210.0' } });
  put(join(dir, 'node_modules', KERNEL, 'package.json'), { name: KERNEL, version: '1.210.0' });
  put(join(dir, 'node_modules', KERNEL, 'dist/emscripten-imports.json'), list);
  for (const [file, content] of Object.entries(files)) put(join(dir, file), content);
  return dir;
}

function pack(dir, programs, { name = DEMO, slicc, files = {} } = {}) {
  const pkg = join(dir, 'out', 'package');
  rmSync(pkg, { recursive: true, force: true });
  const commands = Object.fromEntries(Object.keys(programs).map((p) => [p, { glue: `bin/${p}`, wasm: `bin/${p}.wasm` }]));
  put(join(pkg, 'package.json'), { name, version: '1.0.0-1', slicc: slicc ?? { abi: 'emscripten', commands }, homescoop: { recipe: 'demo' } });
  for (const [p, keys] of Object.entries(programs)) put(join(pkg, `bin/${p}.wasm`), Buffer.isBuffer(keys) ? keys : wasm(keys));
  for (const [file, content] of Object.entries(files)) put(join(pkg, file), content);
  return pkg;
}

function tar(pkg) {
  const out = `${pkg}.tgz`;
  const r = spawnSync('tar', ['-czf', out, '-C', dirname(pkg), 'package'], { encoding: 'utf8', env: { ...process.env, COPYFILE_DISABLE: '1' } });
  assert.equal(r.status, 0, r.stderr);
  return out;
}

function run(dir, target, { actions = false } = {}) {
  const env = { ...process.env };
  delete env.GITHUB_ACTIONS;
  if (actions) env.GITHUB_ACTIONS = 'true';
  const r = spawnSync(process.execPath, [join(dir, 'scripts/gate.mjs'), 'kernel-mode-imports', '--', process.execPath, join(dir, 'scripts/kernel-mode-imports.mjs'), target], { encoding: 'utf8', env });
  return { ...r, all: r.stdout + r.stderr };
}

const passed = (r, text) => {
  assert.equal(r.status, 0, r.all);
  assert.ok(r.stdout.includes(`kernel-mode-imports: PASS ${DEMO}@1.0.0-1 on slicc-kernel 1.210.0: ${text}\n`), r.all);
};
const failed = (r, text = '1 problem') => {
  assert.equal(r.status, 1, r.all);
  assert.ok(r.stdout.includes(`kernel-mode-imports: FAIL ${DEMO}@1.0.0-1 on slicc-kernel 1.210.0: ${text}\n`), r.all);
};

test('a program whose imports the kernel all has passes without a warning: listed names, a prefix, and an imported memory', (t) => {
  const dir = repo(t, { state: { [DEMO]: {} } });
  const r = run(dir, tar(pack(dir, { demo: wasm([WRITE, OPEN, 'env.invoke_viii'], { memory: true }) })));
  passed(r, '1 Emscripten program, 1 with every import');
  assert.doesNotMatch(r.all, /warning/);
});

test('NEGATIVE: a new missing import fails a package recorded as starting in kernel mode, and names the import, the program and the command that records it', (t) => {
  const dir = repo(t, { state: { [DEMO]: {} } });
  for (const [name, imports, lacks] of [
    ['a syscall', [WRITE, NEW], NEW],
    ['a WASI function', [WRITE, 'wasi_snapshot_preview1.fd_tell'], 'wasi_snapshot_preview1.fd_tell'],
    ['the start of a prefix', ['env.invok', 'env.invoke_v'], 'env.invok'],
    ['another module', [WRITE, 'other.exit'], 'other.exit'],
    ['two names, sorted', ['env.b', 'env.a', OPEN], 'env.a, env.b'],
  ]) {
    const r = run(dir, tar(pack(dir, { demo: imports })));
    failed(r);
    assert.ok(r.stderr.includes(`  - bin/demo.wasm: starts in kernel mode today (${STATE}), but this build can't: slicc-kernel 1.210.0 lacks ${lacks}\n`), `${name}: ${r.all}`);
    assert.match(r.stdout, /record it with node scripts\/kernel-mode-imports\.mjs --record <package\.tgz> and say why/, name);
  }
});

test('a package recorded as lacking imports only warns, also when it lacks one more, and the warning is an annotation in Actions', (t) => {
  const dir = repo(t, { state: { [DEMO]: { 'bin/demo.wasm': ['env.__cxa_throw'] } } });
  const text = "bin/demo.wasm: can't start in slicc-kernel 1.210.0's own Emscripten mode, which lacks env.__cxa_throw, env.__syscall_new\n";
  const pkg = pack(dir, { demo: [WRITE, NEW, 'env.__cxa_throw'] });
  const local = run(dir, pkg);
  passed(local, '1 Emscripten program, 0 with every import, 1 without (see the warnings)');
  assert.ok(local.stdout.includes(`  warning: ${text}`), local.all);
  const ci = run(dir, pkg, { actions: true });
  passed(ci, '1 Emscripten program, 0 with every import, 1 without (see the warnings)');
  assert.ok(ci.stdout.includes(`::warning title=kernel-mode-imports::${DEMO}@1.0.0-1: ${text}`), ci.all);
});

test('a package that is not recorded warns, with the missing names, and says how to record it', (t) => {
  const dir = repo(t);
  const lacking = run(dir, pack(dir, { demo: [NEW] }));
  passed(lacking, '1 Emscripten program, 0 with every import, 1 without (see the warnings)');
  assert.match(lacking.stdout, /warning: bin\/demo\.wasm: can't start in .* lacks env\.__syscall_new\n/);
  const complete = run(dir, pack(dir, { demo: [WRITE] }));
  passed(complete, '1 Emscripten program, 1 with every import');
  for (const r of [lacking, complete]) assert.match(r.stdout, /warning: not in scripts\/kernel-mode-imports\.json yet, .*: record it with node scripts\/kernel-mode-imports\.mjs --record <package\.tgz>\n/);
});

test('an import the kernel marks unsupported warns and does not fail, since the program still starts', (t) => {
  const dir = repo(t, { state: { [DEMO]: {} } });
  const r = run(dir, pack(dir, { demo: [WRITE, 'env.__pthread_create_js'] }));
  passed(r, '1 Emscripten program, 1 with every import');
  assert.match(r.stdout, /warning: bin\/demo\.wasm: imports env\.__pthread_create_js, which slicc-kernel 1\.210\.0's own Emscripten mode has, but which always fails there\n/);
});

test("a missing import from the package's own JS library, or from an EM_JS shim, is named with its source", (t) => {
  const files = {
    'packages/demo/lib.js': "addToLibrary({\n  demo_js__sig: 'ii',\n  demo_js: (a) => a,\n  demo_method(a) { return a; },\n});\n",
    'packages/demo/plain.js': 'const table = { plain_js: 1 };\n',
    'packages/demo/uses.c': 'int demo_use(void) { return slicc_other_js(1); }\n',
    'shims/slicc/slicc_mount.c': 'EM_JS(int, slicc_mount_js,\n      (const char *source), {\n  return 0;\n});\n',
  };
  const dir = repo(t, { state: { [DEMO]: {} }, files });
  assert.equal(ownSource('env.demo_js', 'demo', dir), 'packages/demo/lib.js');
  assert.equal(ownSource('env.demo_method', 'demo', dir), 'packages/demo/lib.js');
  assert.equal(ownSource('env.slicc_mount_js', 'demo', dir), 'shims/slicc/slicc_mount.c');
  for (const key of ['env.plain_js', 'env.slicc_other_js', 'env.demo', 'other.demo_js']) assert.equal(ownSource(key, 'demo', dir), null, key);
  assert.equal(ownSource('env.demo_js', '../packages/demo', dir), null);
  assert.equal(ownSource('env.slicc_mount_js', undefined, root), 'shims/slicc/slicc_mount.c');
  const r = run(dir, pack(dir, { demo: ['env.demo_js', 'env.slicc_mount_js', NEW] }));
  failed(r);
  assert.ok(r.stderr.includes("lacks env.__syscall_new, env.demo_js (the package's own function from packages/demo/lib.js, which kernel mode doesn't run), env.slicc_mount_js (the package's own function from shims/slicc/slicc_mount.c, which kernel mode doesn't run)\n"), r.all);
});

test('it names the first kernel with an import, where kernel-import-floors.json has it: for one the pinned kernel has, and for one it lacks', (t) => {
  const dir = repo(t, { state: { [DEMO]: {} } });
  const has = run(dir, pack(dir, { demo: [WRITE, 'env.__syscall_pipe2'] }));
  passed(has, '1 Emscripten program, 1 with every import');
  assert.match(has.stdout, /^ {2}in kernel mode this build needs slicc-kernel 1\.209\.3 or later, for env\.__syscall_pipe2 \(scripts\/kernel-import-floors\.json\)$/m);
  const lacks = run(dir, pack(dir, { demo: [WRITE, 'env.__syscall_later'] }));
  failed(lacks);
  assert.match(lacks.stderr, /lacks env\.__syscall_later \(first in slicc-kernel 1\.211\.0\)\n/);
});

test('NEGATIVE: once the kernel has every import a program was recorded as lacking, the program starts today, so a new missing one fails', (t) => {
  const dir = repo(t, { state: { [DEMO]: { 'bin/demo.wasm': [OPEN] } } });
  failed(run(dir, pack(dir, { demo: [OPEN, NEW] })));
  const same = run(dir, pack(dir, { demo: [OPEN] }));
  passed(same, '1 Emscripten program, 1 with every import');
  assert.doesNotMatch(same.all, /warning/);
});

test('a program that stopped lacking imports asks to be recorded, since losing one again would only warn', (t) => {
  const dir = repo(t, { state: { [DEMO]: { 'bin/demo.wasm': [NEW] } } });
  const r = run(dir, pack(dir, { demo: [OPEN] }));
  passed(r, '1 Emscripten program, 1 with every import');
  assert.match(r.stdout, /warning: bin\/demo\.wasm: has every import now, but scripts\/kernel-mode-imports\.json still lists what it lacked, .*--record <package\.tgz>\n/);
});

test('NEGATIVE: programs count one by one: the one that starts may not stop, beside others that never did, and programs with the same gap share a line', (t) => {
  const dir = repo(t, { state: { [DEMO]: { 'bin/tput.wasm': ['env._emscripten_system'], 'bin/tset.wasm': ['env._emscripten_system'] } } });
  const system = [WRITE, 'env._emscripten_system'];
  const same = run(dir, pack(dir, { clear: [WRITE], tput: system, tset: system }));
  passed(same, '3 Emscripten programs, 1 with every import, 2 without (see the warnings)');
  assert.match(same.stdout, /warning: bin\/tput\.wasm, bin\/tset\.wasm: can't start in .* lacks env\._emscripten_system\n/);
  const lost = run(dir, pack(dir, { clear: system, tput: system, tset: system }));
  failed(lost);
  assert.match(lost.stderr, /^ {2}- bin\/clear\.wasm: starts in kernel mode today/m);
  assert.match(lost.stdout, /warning: bin\/tput\.wasm, bin\/tset\.wasm: can't start/);
});

test('NEGATIVE: a program outside slicc.commands counts when its glue is beside it, a module without glue or main does not, and a command without a readable module fails', (t) => {
  const dir = repo(t, { state: { [DEMO]: {} } });
  const bare = {
    'lib/noglue.wasm': wasm(['wasi_snapshot_preview1.fd_tell']),
    'lib/shim.o': wasm(['env.sigaction'], { main: null }),
    'lib/library': 'glue',
    'lib/library.wasm': wasm([NEW], { main: null }),
    'lib/broken': 'glue',
    'lib/broken.wasm': wasm([NEW]).subarray(0, 40),
  };
  const beside = run(dir, tar(pack(dir, { demo: [WRITE] }, { files: bare })));
  passed(beside, '1 Emscripten program, 1 with every import');
  assert.doesNotMatch(beside.all, /warning/);
  const other = run(dir, pack(dir, { demo: [WRITE] }, { files: { 'libexec/tool.js': 'glue', 'libexec/tool.wasm': wasm([NEW]) } }));
  failed(other);
  assert.match(other.stderr, /^ {2}- libexec\/tool\.wasm: starts in kernel mode today/m);
  const files = { ...bare, 'libexec/helper': 'glue', 'libexec/helper.wasm': wasm([NEW], { main: '__main_argc_argv' }) };
  const helper = run(dir, tar(pack(dir, { demo: [WRITE] }, { files })));
  failed(helper);
  assert.match(helper.stderr, /^ {2}- libexec\/helper\.wasm: starts in kernel mode today.* lacks env\.__syscall_new$/m);
  assert.doesNotMatch(helper.all, /lib\//);
  for (const [bin, why] of [
    [wasm([WRITE]).subarray(0, 24), /^ {2}- bin\/demo\.wasm: its imports can't be read \(/m],
    [Buffer.from([0, 0x61, 0x73, 0x6d, 0x0d, 0, 1, 0]), /^ {2}- bin\/demo\.wasm: its imports can't be read \(not a core wasm module\)$/m],
    [Buffer.from('not wasm at all'), /^ {2}- slicc\.commands names bin\/demo\.wasm, but the package has no such wasm module$/m],
  ]) {
    const r = run(dir, pack(dir, { demo: bin }));
    failed(r);
    assert.match(r.stderr, why);
    assert.doesNotMatch(r.all, /If that is meant/);
  }
});

test('a package without Emscripten commands passes without reading the kernel list', (t) => {
  const dir = repo(t, { list: {} });
  for (const slicc of [{ abi: 'wasi', commands: { demo: { wasm: 'bin/demo.wasm' } } }, { abi: 'emscripten', commands: { demo: { script: 'bin/demo' } } }, { abi: 'emscripten' }, { commands: { demo: { abi: 'js', module: 'x.mjs' } } }]) {
    const r = run(dir, pack(dir, { demo: [NEW] }, { slicc }));
    assert.equal(r.status, 0, r.all);
    assert.match(r.stdout, /^kernel-mode-imports: PASS @ai-ecoverse\/wasm-demo@1\.0\.0-1: no Emscripten programs$/m);
  }
  const broken = run(dir, pack(dir, { demo: [WRITE] }));
  assert.equal(broken.status, 1, broken.all);
  assert.match(broken.stdout, /^kernel-mode-imports: FAIL .*: @ai-ecoverse\/slicc-kernel@1\.210\.0 dist\/emscripten-imports\.json lists no env names$/m);
});

test('commandFiles: the wasm of each command with glue, its variants, and paths written with ${package} or ./', () => {
  const commands = {
    a: { glue: 'bin/a', wasm: 'bin/a.wasm', variants: [{ env: { X: '1' }, wasm: './bin/a-x.wasm' }] },
    b: { glue: '${package}/bin/b', wasm: '${package}/bin/b.wasm' },
    c: { abi: 'wasi', wasm: 'bin/c.wasm' },
    d: { script: 'bin/d' },
  };
  assert.deepEqual([...commandFiles({ slicc: { abi: 'emscripten', commands } })], ['bin/a.wasm', 'bin/a-x.wasm', 'bin/b.wasm']);
  assert.deepEqual([...commandFiles({ slicc: { commands } })], ['bin/a.wasm', 'bin/a-x.wasm', 'bin/b.wasm']);
  assert.deepEqual([...commandFiles({})], []);
});

function kernelTarball(dir, files) {
  for (const [file, content] of Object.entries(files)) put(join(dir, 'kernel/package', file), content);
  const tgz = tar(join(dir, 'kernel/package'));
  return { tgz, integrity: `sha512-${createHash('sha512').update(readFileSync(tgz)).digest('base64')}` };
}

test('NEGATIVE: without the pinned kernel in node_modules the list comes from npm, and a tarball package-lock.json does not know is refused', (t) => {
  const dir = scratch(t);
  const pin = (version, integrity) => {
    put(join(dir, 'package.json'), { devDependencies: { [KERNEL]: version } });
    put(join(dir, 'package-lock.json'), { packages: { [`node_modules/${KERNEL}`]: { version, integrity } } });
  };
  const { tgz, integrity } = kernelTarball(dir, { 'package.json': { version: '1.210.0' }, 'dist/emscripten-imports.json': LIST });
  const asked = [];
  const fake = (spec, work) => {
    asked.push(spec);
    copyFileSync(tgz, join(work, 'k.tgz'));
    return join(work, 'k.tgz');
  };
  put(join(dir, 'node_modules', KERNEL, 'package.json'), { version: '1.209.2' });
  pin('1.210.0', integrity);
  const list = loadList(dir, fake);
  assert.deepEqual([list.kernel, list.has(OPEN), list.has('env.invoke_x'), list.has(NEW), list.fails('env.__pthread_create_js'), list.fails(OPEN)], ['1.210.0', true, true, false, true, false]);
  assert.deepEqual(asked, [`${KERNEL}@1.210.0`]);
  pin('1.210.0', 'sha512-other');
  assert.throws(() => loadList(dir, fake), /from npm has the integrity sha512-.*, but package-lock\.json has sha512-other/);
  pin('^1.210.0', integrity);
  assert.throws(() => loadList(dir, fake), /pins @ai-ecoverse\/slicc-kernel to "\^1\.210\.0", not an exact version/);
  pin('1.209.2', integrity);
  assert.throws(() => loadList(dir, fake), /slicc-kernel@1\.209\.2 has no dist\/emscripten-imports\.json; 1\.210\.0 is the first release with it/);
  assert.throws(() => parseList('{"env":["a"]}', '1.210.0'), /lists no wasi_snapshot_preview1 names/);
});

test('--record writes the row of one tarball and leaves the others, and npm latest of every Emscripten package without arguments', (t) => {
  const state = { '@ai-ecoverse/wasm-old': {}, [DEMO]: {} };
  const recipe = (name, slicc, extra = {}) => ({ name, version: '1.0.0-1', slicc, ...extra });
  const slicc = { abi: 'emscripten', commands: { demo: { glue: 'bin/demo', wasm: 'bin/demo.wasm' } } };
  const dir = repo(t, {
    state,
    files: {
      'packages/demo/package/package.json': recipe(DEMO, slicc),
      'packages/new/package/package.json': recipe('@ai-ecoverse/wasm-new', slicc),
      'packages/private/package/package.json': recipe('@ai-ecoverse/wasm-private', slicc, { private: true }),
      'packages/wasi/package/package.json': recipe('@ai-ecoverse/wasi-demo', { abi: 'wasi', commands: { demo: { wasm: 'bin/demo.wasm' } } }),
      'packages/README.md': 'x',
    },
  });
  const read = () => JSON.parse(readFileSync(join(dir, STATE), 'utf8'));
  assert.deepEqual(emscriptenPackages(dir), [DEMO, '@ai-ecoverse/wasm-new']);
  const tgz = tar(pack(dir, { demo: [NEW, WRITE, 'env.a'], other: [WRITE] }));
  failed(run(dir, tgz));
  const log = [];
  assert.equal(record([tgz], { dir, log: (l) => log.push(l) }), undefined);
  assert.deepEqual(read(), { [DEMO]: { 'bin/demo.wasm': [NEW, 'env.a'] }, '@ai-ecoverse/wasm-old': {} });
  assert.deepEqual(log, [`${DEMO}@1.0.0-1: 2 Emscripten programs, 1 without every import`, `${STATE}: 2 packages on slicc-kernel 1.210.0`]);
  passed(run(dir, tgz), '2 Emscripten programs, 1 with every import, 1 without (see the warnings)');

  const asked = [];
  const npm = (spec, work) => {
    asked.push(spec);
    if (spec.includes('wasm-new')) throw new Error(`npm pack ${spec} failed: npm error code E404`);
    copyFileSync(tgz, join(work, 'p.tgz'));
    return join(work, 'p.tgz');
  };
  record([], { dir, pack: npm, log: (l) => log.push(l) });
  assert.deepEqual(asked, [`${DEMO}@latest`, '@ai-ecoverse/wasm-new@latest']);
  assert.deepEqual(read(), { [DEMO]: { 'bin/demo.wasm': [NEW, 'env.a'] } });
  assert.ok(log.includes('@ai-ecoverse/wasm-new: not on npm yet, left out'));

  const before = readFileSync(join(dir, STATE), 'utf8');
  assert.throws(() => record(['@ai-ecoverse/wasm-new'], { dir, pack: npm, log: () => {} }), /E404/);
  assert.throws(() => record([pack(dir, { demo: Buffer.from('not wasm at all') })], { dir, log: () => {} }), /names bin\/demo\.wasm, but the package has no such wasm module/);
  assert.equal(readFileSync(join(dir, STATE), 'utf8'), before);
  record([pack(dir, {}, { slicc: { abi: 'wasi' } })], { dir, log: () => {} });
  assert.deepEqual(read(), {});
});

test('the committed state is what --record writes, names only packages of this repository, and has bash and curl starting', () => {
  const text = readFileSync(join(root, STATE), 'utf8');
  const state = parseState(text);
  assert.equal(formatState(state), text);
  const here = new Set(emscriptenPackages());
  assert.deepEqual(Object.keys(state).filter((name) => !here.has(name)), []);
  for (const name of ['@ai-ecoverse/wasm-bash', '@ai-ecoverse/wasm-curl']) assert.deepEqual(state[name], {}, name);
  for (const [bad, why] of [['[]', /not a JSON object/], ['{"demo":{}}', /not an @ai-ecoverse package/], [`{"${DEMO}":[]}`, /not an object of/], [`{"${DEMO}":{"bin/demo.wasm":[]}}`, /not a non-empty list/], [`{"${DEMO}":{"bin/demo.wasm":["exit"]}}`, /not a non-empty list/]]) {
    assert.throws(() => parseState(bad), why);
  }
});

test('usage: one package, or --record', (t) => {
  const errors = [];
  t.mock.method(console, 'error', (l) => errors.push(l));
  for (const argv of [[], ['a', 'b'], ['--help']]) assert.equal(main(argv), 2);
  assert.match(errors[0], /^usage: kernel-mode-imports\.mjs <package\.tgz \| package dir>/);
  const dir = repo(t);
  t.mock.method(console, 'log', () => {});
  assert.equal(main(['--record', pack(dir, { demo: [WRITE] })], dir), 0);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, STATE), 'utf8')), { [DEMO]: {} });
  assert.equal(main([join(dir, 'missing.tgz')], dir), 1);
  assert.deepEqual(programsOf(dir, {}), { programs: [], problems: [] });
});

test('host-run.sh runs the gate on package.tgz in the build path and in the repack path', () => {
  const text = readFileSync(join(scripts, 'host-run.sh'), 'utf8');
  const call = 'node "$ROOT/scripts/gate.mjs" kernel-mode-imports -- node "$ROOT/scripts/kernel-mode-imports.mjs" "$OUT/package.tgz"';
  const end = text.indexOf('  exit 0\nfi');
  assert.ok(text.slice(0, end).indexOf(call) > text.indexOf('repack-published.mjs" "$name"'));
  assert.ok(text.slice(end).indexOf(call) > text.slice(end).indexOf('npm pack "$PKG/package"'));
});
