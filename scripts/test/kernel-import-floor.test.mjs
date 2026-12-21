import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { admitsBelow, check, loadTable, parseTable, wasmImports, wasmKind } from '../kernel-import-floor.mjs';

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
});

test('the import reader agrees with V8 on a hand-built module with function, table, memory and global imports', () => {
  const extra = [
    [...str('env'), ...str('table'), 1, 0x70, 0, 0],
    [...str('env'), ...str('memory'), 2, 0x03, 1, 2],
    [...str('env'), ...str('g'), 3, 0x7f, 0],
  ];
  const buf = wasm([WRITE, SPAWN], extra);
  const v8 = WebAssembly.Module.imports(new WebAssembly.Module(buf)).map((i) => ({ module: i.module, name: i.name }));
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

const FILES = ['host-run.sh', 'build-common.sh', 'read-recipe.mjs', 'recipe-env.mjs', 'check-exact-pins.mjs', 'gate.mjs', 'sync-package-version.mjs', 'check-package-meta.mjs', 'shim-notice.mjs', 'upstream-version-text.mjs', 'npm-tag.mjs', 'package-meta-versions.json', 'check-no-debug.mjs', 'check-no-debug-allowlist.txt', 'check-slicc-cred.mjs', 'command-modes.mjs', 'kernel-import-floor.mjs', 'kernel-import-floors.json', 'cert-kernel-floor.mjs'];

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
});

test('host-run.sh runs the gate on package.tgz in the repack path too, before it reports the tarball', () => {
  const text = readFileSync(join(scripts, 'host-run.sh'), 'utf8');
  const call = 'node "$ROOT/scripts/gate.mjs" kernel-import-floor -- node "$ROOT/scripts/kernel-import-floor.mjs" "$OUT/package.tgz"';
  const repack = text.slice(text.indexOf('if [[ -n "$repack_from" ]]; then'), text.indexOf('  exit 0\nfi'));
  assert.ok(repack.includes('repack-published.mjs') && repack.indexOf(call) > repack.indexOf('repack-published.mjs'), 'the repack path checks its package.tgz');
  const build = text.slice(text.indexOf('  exit 0\nfi'));
  assert.ok(build.indexOf(call) > build.indexOf('npm pack "$PKG/package"'), 'the build path checks its package.tgz');
});
