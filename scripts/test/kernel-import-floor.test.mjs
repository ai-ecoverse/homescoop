import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { admitsBelow, check, legsBelow, loadCert, loadTable, parseTable, wasmImports, wasmKind } from '../kernel-import-floor.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const scripts = join(root, 'scripts');
const cli = join(scripts, 'kernel-import-floor.mjs');
const gate = join(scripts, 'gate.mjs');
const node = process.execPath;
const SPAWN = ['slicc', 'posix_spawn1'];
const PRLIMIT = ['env', '__syscall_prlimit64'];
const SIGACTION = ['env', 'slicc_sigaction_js'];
const WRITE = ['wasi_snapshot_preview1', 'fd_write'];

const leb = (n) => {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
};
const str = (s) => {
  const b = [...Buffer.from(s, 'utf8')];
  return [...leb(b.length), ...b];
};
const section = (id, body) => [id, ...leb(body.length), ...body];

function wasm(imports, extra = []) {
  const funcs = imports.map(([m, n]) => [...str(m), ...str(n), 0, 0]);
  const body = [...leb(funcs.length + extra.length), ...funcs.flat(), ...extra.flat()];
  return Buffer.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...section(0, [...str('note'), 1, 2, 3]), ...section(1, [1, 0x60, 0, 0]), ...section(2, body)]);
}

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kernel-import-floor-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function stage(dir, { engines, imports }) {
  const pkg = join(dir, 'package');
  mkdirSync(join(pkg, 'bin'), { recursive: true });
  mkdirSync(join(pkg, 'lib'), { recursive: true });
  const manifest = { name: '@ai-ecoverse/wasix-demo', version: '1.0.0-1' };
  if (engines !== undefined) manifest.engines = { 'slicc-kernel': engines };
  writeFileSync(join(pkg, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(pkg, 'bin', 'demo'), wasm(imports));
  writeFileSync(join(pkg, 'lib', 'other.wasm'), wasm([WRITE]));
  writeFileSync(join(pkg, 'bin', 'demo.sh'), '#!/bin/sh\nexec demo "$@"\n');
  return pkg;
}

const run = (target) => spawnSync(node, [gate, 'kernel-import-floor', '--', node, cli, target], { encoding: 'utf8' });

function tgz(dir) {
  const out = join(dir, 'package.tgz');
  const r = spawnSync('tar', ['-czf', out, 'package'], { cwd: dir, encoding: 'utf8', env: { ...process.env, COPYFILE_DISABLE: '1' } });
  assert.equal(r.status, 0, r.stderr);
  return out;
}

test('the committed table: slicc.posix_spawn1 needs slicc-kernel 1.195.29, and the table is data the check validates', () => {
  const table = loadTable();
  assert.deepEqual(
    table.map(({ module, name, kernel }) => ({ module, name, kernel })).find((e) => e.module === 'slicc' && e.name === 'posix_spawn1'),
    { module: 'slicc', name: 'posix_spawn1', kernel: '1.195.29' },
  );
  const row = { module: 'slicc', name: 'x', kernel: '1.2.3', why: 'w' };
  assert.equal(parseTable(JSON.stringify([row])).length, 1);
  assert.throws(() => parseTable('[]'), /non-empty JSON array/);
  assert.throws(() => parseTable(JSON.stringify([row, row])), /slicc\.x is listed twice/);
  assert.throws(() => parseTable(JSON.stringify([{ ...row, kernel: '1.2' }])), /not a release version/);
  assert.throws(() => parseTable(JSON.stringify([{ ...row, kernel: '1.2.3-1' }])), /not a release version/);
  assert.throws(() => parseTable(JSON.stringify([{ ...row, why: '' }])), /why must be a non-empty string/);
  assert.throws(() => parseTable(JSON.stringify([{ ...row, issue: 1 }])), /has the keys/);
  assert.deepEqual(parseTable(JSON.stringify([{ ...row, mode: 'kernel' }])), [{ ...row, mode: 'kernel' }]);
  assert.throws(() => parseTable(JSON.stringify([{ ...row, mode: 'glue' }])), /mode is "glue", not "kernel"/);
});

test('the import reader agrees with V8 on a hand-built module with function, table, memory and global imports', () => {
  const extra = [
    [...str('env'), ...str('table'), 1, 0x70, 0, 0],
    [...str('env'), ...str('memory'), 2, 0x03, 1, 2],
    [...str('env'), ...str('g'), 3, 0x7f, 0],
  ];
  const buf = wasm([WRITE, SPAWN], extra);
  const v8 = WebAssembly.Module.imports(new WebAssembly.Module(buf)).map(({ module, name, kind }) => ({ module, name, kind }));
  assert.deepEqual(wasmImports(buf), v8);
  assert.equal(v8.length, 5);
  assert.equal(wasmKind(buf), 'module');
  assert.equal(wasmKind(Buffer.from('#!/bin/sh\nexit 0\n')), null);
  assert.equal(wasmKind(Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01, 0x00])), 'other');
  assert.throws(() => wasmImports(buf.subarray(0, buf.length - 3)), /runs past the end/);
  assert.deepEqual(wasmImports(Buffer.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0])), []);
});

test('a range passes only if it admits no kernel below the floor', () => {
  const cases = [
    ['>=1.195.28', true],
    ['>=1.195.29', false],
    ['>=1.196.0', false],
    ['>=1.195.0 <2', true],
    ['>=1.195.0 <2.0.0', true],
    ['>= 1.195.29', false],
    ['^1.196.0', false],
    ['~1.195.29', false],
    ['1.195.29', false],
    ['>1.195.29', false],
    ['>1.195.28', true],
    ['>=1.0.0 >=1.196.0', false],
    ['>=1.195.29 || >=1.0.0', true],
    ['>=1.195.29-0', true],
    ['<2.0.0', true],
    ['*', true],
    ['', true],
    ['1.x', true],
    ['>=1.195', true],
    ['>=1.196', false],
    ['^1.196', false],
    ['1.195.29 - 2', false],
    ['1.195.0 - 2', true],
  ];
  for (const [range, below] of cases) assert.equal(admitsBelow(range, '1.195.29'), below, range);
  assert.throws(() => admitsBelow('latest', '1.195.29'), /not a range this check reads/);
  assert.throws(() => admitsBelow('>=1.195.29.1', '1.195.29'), /not a range this check reads/);
});

test('NEGATIVE: an extensionless command importing slicc.posix_spawn1 fails with engines >=1.195.28, with no engines, with >=1.195.0 <2, and with a range the check cannot read', (t) => {
  for (const [engines, why] of [
    ['>=1.195.28', /engines\.slicc-kernel ">=1\.195\.28" admits kernels below 1\.195\.29/],
    [undefined, /package\.json has no engines\.slicc-kernel/],
    ['>=1.195.0 <2', /engines\.slicc-kernel ">=1\.195\.0 <2" admits kernels below 1\.195\.29/],
    ['latest', /engines\.slicc-kernel: "latest" is not a range this check reads/],
  ]) {
    const r = run(stage(join(scratch(t), 'x'), { engines, imports: [WRITE, SPAWN] }));
    assert.equal(r.status, 1, `${engines}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /^kernel-import-floor: FAIL @ai-ecoverse\/wasix-demo@1\.0\.0-1: 1 problem$/m, String(engines));
    assert.match(r.stderr, /bin\/demo imports slicc\.posix_spawn1 \(wasix-sysroot 2025\.9\.30-45/, String(engines));
    assert.match(r.stderr, why, String(engines));
    assert.match(r.stderr, /declare "engines": \{ "slicc-kernel": ">=1\.195\.29" \}/, String(engines));
  }
});

test('the same command passes with engines >=1.195.29 and >=1.196.0', (t) => {
  for (const engines of ['>=1.195.29', '>=1.196.0']) {
    const r = run(stage(join(scratch(t), 'x'), { engines, imports: [WRITE, SPAWN] }));
    assert.equal(r.status, 0, `${engines}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, new RegExp(`^kernel-import-floor: PASS @ai-ecoverse/wasix-demo@1\\.0\\.0-1: of 2 wasm module\\(s\\), 1 import slicc\\.posix_spawn1 \\(floor 1\\.195\\.29\\); engines\\.slicc-kernel "${engines.replace(/[.]/g, '\\.')}" admits no older kernel$`, 'm'));
  }
});

test('NEGATIVE: env.__syscall_prlimit64 needs slicc-kernel 1.206.0: wasm-bash 5.3.0-25\'s >=1.130.2 fails, 5.3.0-26\'s >=1.206.0 passes', (t) => {
  assert.deepEqual(
    loadTable().map(({ module, name, kernel }) => ({ module, name, kernel })).find((e) => e.module === 'env' && e.name === '__syscall_prlimit64'),
    { module: 'env', name: '__syscall_prlimit64', kernel: '1.206.0' },
  );
  for (const [engines, status] of [['>=1.130.2', 1], ['>=1.205.13', 1], ['>=1.206.0', 0]]) {
    const r = run(stage(join(scratch(t), 'x'), { engines, imports: [WRITE, PRLIMIT] }));
    assert.equal(r.status, status, `${engines}: ${r.stdout}${r.stderr}`);
    if (status) {
      assert.match(r.stderr, /bin\/demo imports env\.__syscall_prlimit64 \(wasm-bash 5\.3\.0-26 keeps its resource limits in the kernel/, engines);
      assert.match(r.stderr, /declare "engines": \{ "slicc-kernel": ">=1\.206\.0" \}/, engines);
    } else {
      assert.match(r.stdout, /^kernel-import-floor: PASS @ai-ecoverse\/wasix-demo@1\.0\.0-1: of 2 wasm module\(s\), 1 import env\.__syscall_prlimit64 \(floor 1\.206\.0\); engines\.slicc-kernel ">=1\.206\.0" admits no older kernel$/m);
    }
  }
});

test('NEGATIVE: env.slicc_sigaction_js needs slicc-kernel 1.206.2: >=1.206.0 and 5.3.0-25\'s >=1.130.2 fail, >=1.206.2 passes with both of wasm-bash 5.3.0-26\'s imports', (t) => {
  assert.deepEqual(
    loadTable().map(({ module, name, kernel }) => ({ module, name, kernel })).find((e) => e.module === 'env' && e.name === 'slicc_sigaction_js'),
    { module: 'env', name: 'slicc_sigaction_js', kernel: '1.206.2' },
  );
  for (const [engines, status] of [['>=1.130.2', 1], ['>=1.206.0', 1], ['>=1.206.1', 1], ['>=1.206.2', 0]]) {
    const r = run(stage(join(scratch(t), 'x'), { engines, imports: [WRITE, PRLIMIT, SIGACTION] }));
    assert.equal(r.status, status, `${engines}: ${r.stdout}${r.stderr}`);
    if (status) {
      assert.match(r.stderr, /bin\/demo imports env\.slicc_sigaction_js \(wasm-bash 5\.3\.0-26 reports each sigaction to the kernel/, engines);
      assert.match(r.stderr, /declare "engines": \{ "slicc-kernel": ">=1\.206\.2" \}/, engines);
    } else {
      assert.match(r.stdout, /^kernel-import-floor: PASS @ai-ecoverse\/wasix-demo@1\.0\.0-1: of 2 wasm module\(s\), 1 import env\.__syscall_prlimit64 \(floor 1\.206\.0\), 1 import env\.slicc_sigaction_js \(floor 1\.206\.2\); engines\.slicc-kernel ">=1\.206\.2" admits no older kernel$/m);
    }
  }
});

const WHY = { 'env.__syscall_prlimit64': 'an older kernel answers ENOSYS and each bash keeps its own limits', 'env.slicc_sigaction_js': 'an older kernel answers -52 and reads the disposition at the next kernel call' };
const leg = (kernel, runs = { specs: true }) => ({ kernel: `@ai-ecoverse/slicc-kernel@${kernel}`, why: 'w', ...runs });

function runBelow(t, { meta, engines = '>=1.130.2', imports = [WRITE, PRLIMIT, SIGACTION], recipe = 'demo' }) {
  const dir = scratch(t);
  mkdirSync(join(dir, 'scripts'));
  for (const f of ['kernel-import-floor.mjs', 'kernel-import-floors.json', 'cert-kernel-floor.mjs', 'npm-tag.mjs']) copyFileSync(join(scripts, f), join(dir, 'scripts', f));
  if (meta !== undefined) {
    mkdirSync(join(dir, 'packages', 'demo', 'cert'), { recursive: true });
    writeFileSync(join(dir, 'packages', 'demo', 'cert', 'meta.json'), typeof meta === 'string' ? meta : JSON.stringify(meta));
  }
  const pkg = stage(join(dir, 'x'), { engines: engines ?? undefined, imports });
  const file = join(pkg, 'package.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), homescoop: { recipe } }));
  return spawnSync(node, [gate, 'kernel-import-floor', '--', node, join(dir, 'scripts', 'kernel-import-floor.mjs'), pkg], { encoding: 'utf8' });
}

const failed = (r, count, name) => {
  assert.equal(r.status, 1, `${name}: ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, new RegExp(`^kernel-import-floor: FAIL @ai-ecoverse/wasix-demo@1\\.0\\.0-1: ${count} problems?$`, 'm'), `${name}: ${r.stderr}`);
};

test('a package stays below an import floor when its cert/meta.json belowImportFloor gives the reason and an extra_kernels leg runs on an older kernel its engines admits', (t) => {
  for (const [legs, on] of [
    [[leg('1.205.13'), leg('1.130.2'), leg('1.205.13')], '1.205.13, 1.130.2'],
    [['@ai-ecoverse/slicc-kernel@1.150.0 (by hand)', leg('1.130.1'), leg('1.130.2', { ci: ['node x.mjs'] }), leg('1.206.2')], '1.130.2'],
  ]) {
    const r = runBelow(t, { meta: { belowImportFloor: WHY, extra_kernels: legs } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    for (const [key, floor] of [['env.__syscall_prlimit64', '1.206.0'], ['env.slicc_sigaction_js', '1.206.2']]) {
      assert.ok(r.stdout.includes(`kernel-import-floor: below the floor: ${key} (${floor}), certified on slicc-kernel ${on}: ${WHY[key]}\n`), r.stdout);
    }
    assert.match(r.stdout, /^kernel-import-floor: PASS @ai-ecoverse\/wasix-demo@1\.0\.0-1: .*; engines\.slicc-kernel ">=1\.130\.2" admits older kernels, as cert\/meta\.json belowImportFloor allows for env\.__syscall_prlimit64, env\.slicc_sigaction_js$/m);
  }
});

test('NEGATIVE: belowImportFloor fails without a leg on an admitted kernel below the floor: none, a note, a leg at the floor, a leg below engines, a leg that runs nothing', (t) => {
  for (const [name, extra_kernels] of [
    ['none', undefined],
    ['a note', ['@ai-ecoverse/slicc-kernel@1.205.13 (by hand)']],
    ['at the floor', [leg('1.206.2')]],
    ['below engines', [leg('1.130.1')]],
    ['runs nothing', [leg('1.205.13', { specs: [] }), leg('1.205.13', {})]],
  ]) {
    const r = runBelow(t, { meta: { belowImportFloor: WHY, extra_kernels } });
    failed(r, 2, name);
    assert.match(r.stderr, /bin\/demo imports env\.__syscall_prlimit64, and packages\/demo\/cert\/meta\.json belowImportFloor keeps the package below 1\.206\.0, but no extra_kernels entry runs specs or ci on a kernel below 1\.206\.0 that engines\.slicc-kernel ">=1\.130\.2" admits: add one/, name);
  }
  assert.deepEqual(legsBelow({ extra_kernels: [leg('1.206.0')] }, '>= 1.130.2', '1.206.2'), ['1.206.0']);
  assert.deepEqual(legsBelow({ extra_kernels: [leg('1.206.0')] }, '>= 1.130.2', '1.206.0'), []);
});

test('NEGATIVE: every package that does not declare an import, with a reason, keeps the rule, and the declaration never replaces engines', (t) => {
  const extra_kernels = [leg('1.205.13')];
  const prlimitOnly = { 'env.__syscall_prlimit64': WHY['env.__syscall_prlimit64'] };
  const declare = /imports env\.slicc_sigaction_js \(.*declare "engines": \{ "slicc-kernel": ">=1\.206\.2" \}/;
  for (const [name, o, count, why] of [
    ['no cert/meta.json', {}, 2, declare],
    ['a leg but no declaration', { meta: { extra_kernels } }, 2, declare],
    ['only the other import declared', { meta: { belowImportFloor: prlimitOnly, extra_kernels } }, 1, declare],
    ['an empty reason', { meta: { belowImportFloor: { ...prlimitOnly, 'env.slicc_sigaction_js': ' ' }, extra_kernels } }, 2, /cert\/meta\.json: belowImportFloor lists env\.slicc_sigaction_js without a reason/],
    ['a list', { meta: { belowImportFloor: Object.keys(WHY), extra_kernels } }, 3, /cert\/meta\.json: belowImportFloor is not an object of/],
    ['another recipe', { meta: { belowImportFloor: WHY, extra_kernels }, recipe: 'other' }, 2, declare],
    ['a path as the recipe', { meta: { belowImportFloor: WHY, extra_kernels }, recipe: '../packages/demo' }, 2, declare],
    ['no engines', { meta: { belowImportFloor: WHY, extra_kernels }, engines: null }, 2, /package\.json has no engines\.slicc-kernel/],
    ['a range the check cannot read', { meta: { belowImportFloor: WHY, extra_kernels }, engines: 'latest' }, 2, /"latest" is not a range this check reads/],
  ]) {
    const r = runBelow(t, o);
    failed(r, count, name);
    assert.match(r.stderr, why, name);
  }
  for (const [meta, why] of [['{', /cert\/meta\.json is not readable JSON/], ['[]', /cert\/meta\.json is not a JSON object/]]) {
    const r = runBelow(t, { meta });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, why);
  }
});

test('NEGATIVE: a declaration that is no longer needed fails: engines at the floor, or an import the package or the table does not have', (t) => {
  const extra_kernels = [leg('1.205.13')];
  for (const [name, o] of [
    ['engines at the floor', { engines: '>=1.206.2', meta: { belowImportFloor: { 'env.slicc_sigaction_js': 'w' }, extra_kernels } }],
    ['not imported', { imports: [WRITE], meta: { belowImportFloor: { 'env.slicc_sigaction_js': 'w' }, extra_kernels } }],
    ['not in the table', { imports: [WRITE, ['env', 'other']], meta: { belowImportFloor: { 'env.other': 'w' }, extra_kernels } }],
  ]) {
    const r = runBelow(t, o);
    failed(r, 1, name);
    assert.match(r.stderr, /cert\/meta\.json: belowImportFloor lists env\.\w+, but no wasm module here imports it with a floor in scripts\/kernel-import-floors\.json above engines\.slicc-kernel ">=1\.\d+\.2": drop it/, name);
  }
});

test('wasm-bash declares both imports it can run without, and its cert runs it on older kernels its engines admits', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'packages/bash/package/package.json'), 'utf8'));
  const imports = [PRLIMIT, SIGACTION].map(([module, name]) => ({ module, name }));
  const run = (cert) => check({ manifest, modules: [{ file: 'bin/bash.wasm', imports }], table: loadTable(), cert });
  const cert = loadCert(manifest);
  assert.equal(cert.file, 'packages/bash/cert/meta.json');
  assert.deepEqual(run(cert).problems, []);
  assert.deepEqual(run(cert).needs.map((n) => n.below?.legs), [['1.205.13', '1.130.2'], ['1.205.13', '1.130.2']]);
  assert.equal(run(null).problems.length, 2);
});

test('an import with a floor in kernel mode only, env.__syscall_pipe2, asks nothing of engines.slicc-kernel', (t) => {
  assert.deepEqual(
    loadTable().filter((e) => e.mode).map(({ name, kernel, mode }) => ({ name, kernel, mode })),
    [{ name: '__syscall_pipe2', kernel: '1.209.3', mode: 'kernel' }],
  );
  for (const engines of [undefined, '>=1.130.2']) {
    const r = run(stage(join(scratch(t), 'x'), { engines, imports: [WRITE, ['env', '__syscall_pipe2']] }));
    assert.equal(r.status, 0, `${engines}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /^kernel-import-floor: PASS .* none imports a pair in scripts\/kernel-import-floors\.json$/m);
  }
});

test('a package with no listed import passes whatever its engines', (t) => {
  for (const engines of [undefined, '>=1.0.0', '*', '>=1.195.0 <2', 'latest']) {
    const r = run(stage(join(scratch(t), 'x'), { engines, imports: [WRITE] }));
    assert.equal(r.status, 0, `${engines}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /^kernel-import-floor: PASS @ai-ecoverse\/wasix-demo@1\.0\.0-1: 2 wasm module\(s\), none imports a pair in scripts\/kernel-import-floors\.json$/m);
  }
});

test('NEGATIVE: the packed tarball is read the same way, and a module whose imports cannot be read fails', (t) => {
  const bad = scratch(t);
  stage(bad, { engines: '>=1.195.28', imports: [SPAWN] });
  const fail = run(tgz(bad));
  assert.equal(fail.status, 1, fail.stdout + fail.stderr);
  assert.match(fail.stderr, /bin\/demo imports slicc\.posix_spawn1/);
  const good = scratch(t);
  stage(good, { engines: '>=1.195.29', imports: [SPAWN] });
  const pass = run(tgz(good));
  assert.equal(pass.status, 0, pass.stdout + pass.stderr);
  assert.match(pass.stdout, /^kernel-import-floor: PASS @ai-ecoverse\/wasix-demo@1\.0\.0-1: of 2 wasm module\(s\), 1 import slicc\.posix_spawn1/m);
  const cut = scratch(t);
  const pkg = stage(cut, { engines: '>=1.0.0', imports: [WRITE] });
  const whole = wasm([SPAWN]);
  writeFileSync(join(pkg, 'bin', 'cut'), whole.subarray(0, whole.length - 4));
  const unread = run(tgz(cut));
  assert.equal(unread.status, 1, unread.stdout + unread.stderr);
  assert.match(unread.stderr, /bin\/cut: has the wasm magic, but its import section can't be read/);
  assert.deepEqual(check({ manifest: {}, modules: [], table: loadTable() }).problems, []);
});

const FILES = ['host-run.sh', 'build-common.sh', 'read-recipe.mjs', 'recipe-env.mjs', 'check-exact-pins.mjs', 'gate.mjs', 'sync-package-version.mjs', 'check-package-meta.mjs', 'shim-notice.mjs', 'upstream-version-text.mjs', 'npm-tag.mjs', 'package-meta-versions.json', 'check-no-debug.mjs', 'check-no-debug-allowlist.txt', 'check-slicc-cred.mjs', 'command-modes.mjs', 'kernel-import-floor.mjs', 'kernel-import-floors.json', 'kernel-mode-imports.mjs', 'kernel-mode-imports.json', 'cert-kernel-floor.mjs'];

function hostRun(t, engines) {
  const dir = scratch(t);
  mkdirSync(join(dir, 'scripts'));
  for (const f of FILES) copyFileSync(join(scripts, f), join(dir, 'scripts', f));
  const recipe = join(dir, 'packages', 'tool');
  const pkg = join(recipe, 'package');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(recipe, 'recipe.yaml'), `name: tool\nbuilder: host\nemsdk: false\nversion: "1.2.3"\nnpm: "@ai-ecoverse/homescoop-test-not-published"\nsummary: "tool"\nsource:\n  url: "https://example.invalid/tool-{{version}}.tar.gz"\n  sha256: "${'0'.repeat(64)}"\nabout:\n  license: MIT\n`);
  writeFileSync(join(recipe, 'tool.wasm'), wasm([WRITE, SPAWN]));
  writeFileSync(join(recipe, 'build.sh'), 'set -euo pipefail\nsource "$HOMESCOOP_ROOT/scripts/build-common.sh"\nhomescoop_load_recipe tool\nmkdir -p "$HOMESCOOP_PKG/package/bin"\ncp "$HOMESCOOP_PKG/tool.wasm" "$HOMESCOOP_PKG/package/bin/tool"\n');
  const manifest = { name: '@ai-ecoverse/homescoop-test-not-published', version: '1.2.3-1', description: 'tool', license: 'MIT', repository: { type: 'git', url: 'git+https://github.com/ai-ecoverse/homescoop.git', directory: 'packages/tool/package' }, files: ['README.md', 'LICENSE', 'bin'], homescoop: { recipe: 'tool', upstream: '1.2.3' } };
  if (engines) manifest.engines = { 'slicc-kernel': engines };
  writeFileSync(join(pkg, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(pkg, 'LICENSE'), 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software.\n');
  writeFileSync(join(pkg, 'README.md'), '# tool\n\ntool 1.2.3 for slicc.\n');
  const env = { ...process.env, HOMESCOOP_OUT: join(dir, 'out'), HOMESCOOP_WORK: join(dir, 'work') };
  delete env.HOMESCOOP_EMSDK_ROOT;
  const r = spawnSync('bash', [join(dir, 'scripts', 'host-run.sh'), 'tool'], { encoding: 'utf8', cwd: dir, env });
  return { ...r, packed: existsSync(join(dir, 'out', 'package.tgz')) };
}

test('NEGATIVE: host-run.sh fails a build whose packed command imports slicc.posix_spawn1 without the floor, and passes it with >=1.195.29', (t) => {
  const bad = hostRun(t, null);
  assert.notEqual(bad.status, 0, bad.stdout + bad.stderr);
  assert.ok(bad.packed, 'the check reads the packed out/package.tgz');
  assert.match(bad.stdout, /^kernel-import-floor: FAIL @ai-ecoverse\/homescoop-test-not-published@1\.2\.3-1: 1 problem$/m);
  assert.match(bad.stderr, /bin\/tool imports slicc\.posix_spawn1 .*package\.json has no engines\.slicc-kernel/);
  const good = hostRun(t, '>=1.195.29');
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /^kernel-import-floor: PASS @ai-ecoverse\/homescoop-test-not-published@1\.2\.3-1: of 1 wasm module\(s\), 1 import slicc\.posix_spawn1/m);
  assert.match(good.stdout, /^kernel-mode-imports: PASS @ai-ecoverse\/homescoop-test-not-published@1\.2\.3-1: no Emscripten programs$/m);
});

test('host-run.sh runs the gate on package.tgz in the repack path too, before it reports the tarball', () => {
  const text = readFileSync(join(scripts, 'host-run.sh'), 'utf8');
  const call = 'node "$ROOT/scripts/gate.mjs" kernel-import-floor -- node "$ROOT/scripts/kernel-import-floor.mjs" "$OUT/package.tgz"';
  const repack = text.slice(text.indexOf('if [[ -n "$repack_from" ]]; then'), text.indexOf('  exit 0\nfi'));
  assert.ok(repack.includes('repack-published.mjs') && repack.indexOf(call) > repack.indexOf('repack-published.mjs'), 'the repack path checks its package.tgz');
  const build = text.slice(text.indexOf('  exit 0\nfi'));
  assert.ok(build.indexOf(call) > build.indexOf('npm pack "$PKG/package"'), 'the build path checks its package.tgz');
});
