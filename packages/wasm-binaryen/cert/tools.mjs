#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { arg, boot, meta, unpack } from './boot.mjs';

const expect = arg('--expect') ?? 'current';
if (!arg('--tarball') || !['current', 'old'].includes(expect)) {
  console.error('usage: tools.mjs --tarball <package.tgz | npm spec> [--kernel <npm spec>] [--expect current|old]');
  process.exit(2);
}
const OLD = { row: / follows 40 symlinks, not 41$/, why: /Failed opening '\.\.\/bn-links\/l40\.wa(?:sm|t)'/ };

const ARGS = {
  'wasm-opt': (i, o) => ['-O1', i, '-o', o],
  'wasm-metadce': (i, o) => ['--graph-file', 'graph.json', i, '-o', o],
  'wasm-emscripten-finalize': (i, o) => [i, '-o', o],
  'wasm-ctor-eval': (i, o) => ['--ctors=init', i, '-o', o],
  'wasm-split': (i, o) => ['--split-funcs=mul', i, '-o1', o, '-o2', `${o}.2`],
  wasm2js: (i, o) => [i, '-o', o],
  'wasm-as': (i, o) => [i, '-o', o],
  'wasm-dis': (i, o) => [i, '-o', o],
};
const TOOLS = Object.keys(ARGS);
const passDebug = (tool) => ({ variable: 'BINARYEN_PASS_DEBUG', args: ARGS[tool]('m.wasm', 'out'), prints: /^\[PassRunner\] running passes$/m });
const printFull = (type, args, rest) => ({ variable: 'BINARYEN_PRINT_FULL', args, prints: new RegExp(`\\(; ${type} ;\\)`), ...rest });
const ENV = {
  'wasm-opt': passDebug('wasm-opt'),
  'wasm-metadce': passDebug('wasm-metadce'),
  'wasm-emscripten-finalize': passDebug('wasm-emscripten-finalize'),
  'wasm-ctor-eval': passDebug('wasm-ctor-eval'),
  'wasm-split': printFull('i32', ['-S', '--split-funcs=mul', 'm.wasm', '-o1', 'out', '-o2', 'out.2'], { file: 'out' }),
  wasm2js: passDebug('wasm2js'),
  'wasm-as': printFull('i64', ['ill.wat', '-o', 'out'], { status: 1 }),
  'wasm-dis': printFull('i32', ['m.wasm']),
};
const LINKS = 42;
const ext = (tool) => (tool === 'wasm-as' ? 'wat' : 'wasm');

const ADD = '(func $add (export "add") (param i32 i32) (result i32) (i32.add (local.get 0) (local.get 1)))';
const mul = (exported) => `(func $mul ${exported ? '(export "mul") ' : ''}(param i32 i32) (result i32) (i32.mul (local.get 0) (local.get 1)))`;
const ARITH = `(module ${ADD} ${mul(true)} (func $init (export "init")))`;
const ILL_TYPED = '(module (func (export "init") (result i32) (i64.const 1)))';
const TRUNCATED = Uint8Array.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x63]);
const graph = (reaches) =>
  JSON.stringify([
    { name: 'outside', reaches, root: true },
    { name: 'js-add', export: 'add' },
    { name: 'js-mul', export: 'mul' },
  ]);
const ctorModule = (first) =>
  `(module (import "env" "ext" (func $ext)) (global $g (mut i32) (i32.const 1)) (func (export "init") ${first} (global.set $g (i32.const 42))) (func (export "get") (result i32) (global.get $g)))`;
const NEG64 = '(module (func (export "neg") (param i64) (result i64) (i64.sub (i64.const 0) (local.get 0))))';

const link = (n, tool) => `../bn-links/l${n}.${ext(tool)}`;
const exportsOf = (mod) => WebAssembly.Module.exports(mod).map((e) => e.name).sort();

const rows = [
  {
    name: 'wasm-metadce drops an unreachable export',
    input: ['js-add'],
    controls: [{ input: ['js-add', 'js-mul'], fails: /exports add mul/ }],
    async test(at, reaches) {
      await at.write('graph.json', graph(reaches));
      await at.assemble('m', `(module ${ADD} ${mul(true)})`);
      await at.ok(['wasm-metadce', '--graph-file', 'graph.json', 'm.wasm', '-o', 'out.wasm']);
      const mod = new WebAssembly.Module(await at.read('out.wasm'));
      assert.deepEqual(exportsOf(mod), ['add'], `out.wasm exports ${exportsOf(mod).join(' ')}`);
      assert.equal(new WebAssembly.Instance(mod).exports.add(40, 2), 42);
    },
  },
  {
    name: 'wasm-ctor-eval bakes a global',
    input: '',
    controls: [{ input: '(call $ext)', fails: /get\(\) is 1 before any constructor/ }],
    async test(at, first) {
      await at.assemble('m', ctorModule(first));
      await at.ok(['wasm-ctor-eval', '--ctors=init', 'm.wasm', '-o', 'out.wasm']);
      const mod = new WebAssembly.Module(await at.read('out.wasm'));
      const got = new WebAssembly.Instance(mod, { env: { ext() {} } }).exports.get();
      assert.equal(got, 42, `get() is ${got} before any constructor ran`);
      assert.deepEqual(exportsOf(mod), ['get'], 'the evaluated constructor is still exported');
    },
  },
  {
    name: 'wasm2js emits the exports',
    input: true,
    controls: [{ input: false, fails: /exports add,/ }],
    async test(at, exported) {
      await at.assemble('m', `(module ${ADD} ${mul(exported)})`);
      await at.ok(['wasm2js', 'm.wasm', '-o', 'out.mjs']);
      const js = await import(`data:text/javascript;base64,${Buffer.from(await at.read('out.mjs')).toString('base64')}`);
      assert.deepEqual(Object.keys(js).sort(), ['add', 'mul'], `out.mjs exports ${Object.keys(js).sort().join(' ')}, not add mul`);
      assert.deepEqual([js.add(40, 2), js.mul(65537, 65537)], [42, 131073]);
    },
  },
  {
    name: 'wasm-split splits a module',
    input: 'mul',
    controls: [{ input: 'add', fails: /mul is still in the primary module/ }],
    async test(at, split) {
      await at.assemble('m', `(module ${ADD} ${mul(true)})`);
      await at.ok(['wasm-split', '-g', 'm.wasm', `--split-funcs=${split}`, '-o1', 'one.wasm', '-o2', 'two.wasm']);
      const secondary = new WebAssembly.Module(await at.read('two.wasm'));
      let loads = 0;
      let table;
      const load = (slot) => (...args) => {
        loads++;
        new WebAssembly.Instance(secondary, { primary: primary.exports });
        return table.get(slot)(...args);
      };
      const mod = new WebAssembly.Module(await at.read('one.wasm'));
      const imports = {};
      for (const i of WebAssembly.Module.imports(mod)) (imports[i.module] ??= {})[i.name] = load(Number(i.name));
      const primary = new WebAssembly.Instance(mod, imports);
      table = Object.values(primary.exports).find((e) => e instanceof WebAssembly.Table);
      assert.equal(primary.exports.mul(6, 7), 42);
      assert.equal(loads, 1, 'mul is still in the primary module');
      assert.deepEqual([primary.exports.mul(5, 5), primary.exports.add(40, 2), loads], [25, 42, 1]);
    },
  },
  {
    name: 'wasm-emscripten-finalize legalizes an i64 export for JavaScript',
    input: [],
    controls: [{ input: ['--bigint'], fails: /neg still takes an i64/ }],
    async test(at, flags) {
      await at.assemble('m', NEG64);
      await at.ok(['wasm-emscripten-finalize', ...flags, 'm.wasm', '-o', 'out.wasm']);
      const mod = new WebAssembly.Module(await at.read('out.wasm'));
      assert.deepEqual(WebAssembly.Module.imports(mod).map((i) => `${i.module}.${i.name}`), ['env.setTempRet0'], 'neg still takes an i64');
      let high;
      const { neg } = new WebAssembly.Instance(mod, { env: { setTempRet0: (v) => (high = v) } }).exports;
      assert.deepEqual([neg(5, 0), high], [-5, -1]);
    },
  },
  ...TOOLS.map((tool) => ({
    name: `${tool} rejects invalid input`,
    input: { wat: ILL_TYPED, wasm: TRUNCATED },
    controls: [{ input: { wat: ARITH }, fails: /: rc=0/ }],
    async test(at, { wat, wasm }) {
      await at.write('graph.json', graph(['js-add']));
      await at.write('m.wat', wat);
      if (wasm) await at.write('m.wasm', wasm);
      else await at.ok(['wasm-as', '-g', 'm.wat', '-o', 'm.wasm']);
      const r = await at.run([tool, ...ARGS[tool](`m.${ext(tool)}`, 'out')]);
      assert.equal(r.status, 1, at.show(r));
      assert.match(r.stdout + r.stderr, /Fatal: /, at.show(r));
      assert.equal((await at.run(['test', '-e', 'out'])).status, 1, `${tool} wrote its output for invalid input`);
    },
  })),
  ...TOOLS.map((tool) => ({
    name: `${tool} follows 40 symlinks, not 41`,
    input: { opens: 40, fails: 41 },
    controls: [
      { input: { opens: 41, fails: LINKS }, fails: /Failed opening '\.\.\/bn-links\/l41\./ },
      { input: { opens: 39, fails: 40 }, fails: /\/l40\.\w+ .*: rc=0/ },
    ],
    async test(at, { opens, fails }) {
      await at.write('graph.json', graph(['js-add']));
      await at.assemble('m', ARITH);
      await at.ok([tool, ...ARGS[tool](`m.${ext(tool)}`, 'direct')]);
      await at.ok([tool, ...ARGS[tool](link(opens, tool), 'linked')]);
      assert.deepEqual(await at.read('linked'), await at.read('direct'), `${tool} through ${opens} symlinks`);
      const r = await at.run([tool, ...ARGS[tool](link(fails, tool), 'out')]);
      assert.equal(r.status, 1, at.show(r));
      assert.ok((r.stdout + r.stderr).includes(`Failed opening '${link(fails, tool)}'`), at.show(r));
    },
  })),
  ...TOOLS.map((tool) => ({
    name: `${tool} gets its environment from env -i`,
    input: { set: '1' },
    controls: [
      { input: { set: '0' }, fails: /=1 did not reach / },
      { input: { parent: '1' }, fails: /=1 did not reach / },
    ],
    async test(at, { set, parent }) {
      const { variable, args, status = 0, prints, file } = ENV[tool];
      await at.write('graph.json', graph(['js-add']));
      await at.write('ill.wat', ILL_TYPED);
      await at.assemble('m', ARITH);
      const env = parent ? { [variable]: parent } : {};
      const r = await at.run(['env', '-i', ...(set ? [`${variable}=${set}`] : []), tool, ...args], { env });
      assert.equal(r.status, status, at.show(r));
      const out = r.stdout + r.stderr + (file ? await at.read(file) : '');
      assert.ok(prints.test(out), `${variable}=1 did not reach ${tool}`);
    },
  })),
  {
    name: "every tool's output belongs to the user who ran it",
    base: '/tmp',
    input: 'self',
    controls: [{ input: 'other', fails: /belongs to \d+:\d+/ }],
    async test(at, who) {
      await at.write('graph.json', graph(['js-add']));
      await at.assemble('m', ARITH);
      await at.ok(['chmod', '1777', '.']);
      for (const tool of TOOLS) {
        await at.ok([tool, ...ARGS[tool](`m.${ext(tool)}`, `${tool}.out`)], { as: who });
        const owner = (await at.ok(['stat', '-c', '%u:%g', `${tool}.out`])).stdout.trim();
        assert.equal(owner, `${at.self.uid}:${at.self.gid}`, `${tool}.out belongs to ${owner}`);
      }
    },
  },
];

async function bench(k, dir, self, other) {
  const run = async (argv, { env = {}, as = 'self', cwd = dir } = {}) => {
    const { user } = as === 'self' ? self : other;
    return { ...(await k.run(argv, { cwd, env, ...(user && { user }) })), argv };
  };
  const show = (r) => `${r.argv.join(' ')}: rc=${r.status}\n${r.stdout}${r.stderr}`;
  const ok = async (argv, o) => {
    const r = await run(argv, o);
    assert.equal(r.status, 0, show(r));
    return r;
  };
  const write = (name, data) => k.writeFile(`${dir}/${name}`, data);
  const assemble = async (name, wat) => {
    await write(`${name}.wat`, wat);
    await ok(['wasm-as', '-g', `${name}.wat`, '-o', `${name}.wasm`]);
  };
  await ok(['mkdir', dir], { cwd: '/' });
  return { self, run, show, ok, write, assemble, read: async (name) => Buffer.from(await k.readFile(`${dir}/${name}`)) };
}

async function links(k, self) {
  const at = await bench(k, `${self.home}/bn-links`, self);
  await at.assemble('m', ARITH);
  for (const x of ['wat', 'wasm']) {
    for (let i = 1; i <= LINKS; i++) await at.ok(['ln', '-s', i === 1 ? `m.${x}` : `l${i - 1}.${x}`, `l${i}.${x}`]);
  }
}

const message = (err) => err.message.trim().replace(/\n\s*/g, ' | ').slice(0, 300);

async function judge(row, attempt) {
  const failed = await attempt(row.input);
  if (failed) return failed;
  for (const control of row.controls) {
    const err = await attempt(control.input);
    if (!err) return `passes on the broken input ${JSON.stringify(control.input)} too, so it proves nothing`;
    if (!control.fails.test(err)) return `fails on the broken input ${JSON.stringify(control.input)} for another reason: ${err}`;
  }
  return null;
}

const work = mkdtempSync(join(tmpdir(), 'wasm-binaryen-tools-'));
let k;
try {
  const { pkg, manifest } = unpack(arg('--tarball'), work);
  assert.deepEqual(Object.keys(manifest.slicc.commands).sort(), [...TOOLS].sort(), 'a row for every tool');
  const booted = await boot({ pkg, manifest, kernelSpec: arg('--kernel') ?? meta.kernel, needs: meta.needsInstall, work });
  k = booted.k;
  await k.users.add({ name: 'cone' });
  const ben = await k.users.add({ name: 'ben' });
  assert.notEqual(ben.uid, 1000, "ben has the kernel's default uid");
  const root = { user: undefined, name: 'root', uid: 0, gid: 0, home: '/root' };
  const user = { user: 'ben', name: 'ben', uid: ben.uid, gid: ben.gid, home: ben.home };
  console.log(`== ${manifest.name}@${manifest.version} on slicc-kernel ${booted.kver} (Node entry, users enforce), ${meta.needsInstall.join(' ')}, expect ${expect}`);
  let bad = 0;
  for (const [self, other] of [[root, user], [user, root]]) {
    let passed = 0;
    let old = 0;
    await links(k, self);
    for (const [n, row] of rows.entries()) {
      let runs = 0;
      const problem = await judge(row, async (input) => {
        const at = await bench(k, `${row.base ?? self.home}/bn-${self.name}-${n}-${runs++}`, self, other);
        try {
          await row.test(at, input);
          return null;
        } catch (err) {
          if (!(err instanceof assert.AssertionError)) throw err;
          return message(err);
        }
      });
      const wanted = expect === 'old' && OLD.row.test(row.name);
      if (wanted && problem && OLD.why.test(problem)) {
        old++;
        console.log(`ok   ${self.name}: ${row.name}: fails as it should: ${problem}`);
      } else if (!wanted && !problem) {
        passed++;
        console.log(`ok   ${self.name}: ${row.name}`);
      } else {
        bad++;
        console.log(`FAIL ${self.name}: ${row.name}: ${problem ?? `passed on ${manifest.version}, so the row proves nothing there`}`);
      }
    }
    console.log(`== ${self.name} (uid ${self.uid}): ${passed} rows pass, and fail on each broken input${old ? `; ${old} rows fail on ${manifest.version}` : ''}`);
  }
  assert.equal(bad, 0, `${bad} row(s) went wrong`);
  console.log(`PASS ${manifest.name}@${manifest.version} on slicc-kernel ${booted.kver}, expect ${expect}`);
} catch (e) {
  process.exitCode = 1;
  console.log(`FAIL ${e.stack}`);
} finally {
  if (k) await k.terminate();
  rmSync(work, { recursive: true, force: true });
}
