#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { closeSync, copyFileSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WASI } from 'node:wasi';

const here = dirname(fileURLToPath(import.meta.url));
const probes = process.argv[2] === '--probes';
const args = process.argv.slice(probes ? 3 : 2);
const given = args.splice(0, 3);
const libc = probes ? null : args.shift();
const [runsArg = '1000', seedArg] = args;
if (given.length < 3 || libc === undefined) {
  console.error('usage: wasi-libc-paths-check.mjs <wasi-sdk dir> <stock libc.a> <dir of the --for-programs libc.a> <wasi-sdk-N | rust-X.Y.Z> [random runs] [seed]\n       wasi-libc-paths-check.mjs --probes <stock.wasm> <strict.wasm> <programs.wasm> [random runs] [seed]');
  process.exit(2);
}
const runs = Number(runsArg);
const seed = Number(seedArg ?? process.env.WASI_LIBC_PATHS_SEED ?? Math.floor(Math.random() * 2 ** 31));
const target = 'wasm32-wasip1';
const work = realpathSync(mkdtempSync(join(tmpdir(), 'wasi-libc-paths-check-')));
process.on('exit', () => rmSync(work, { recursive: true, force: true }));

function link(sdk, stock, programs) {
  mkdirSync(join(work, 'stock'));
  copyFileSync(stock, join(work, 'stock/libc.a'));
  execFileSync('bash', [join(here, 'wasi-libc-paths.sh'), sdk, target, stock, libc, join(work, 'strict')], { stdio: ['ignore', 'ignore', 'inherit'] });
  return Object.entries({ stock: join(work, 'stock'), strict: join(work, 'strict'), programs }).map(([name, dir]) => {
    const out = join(work, `${name}.wasm`);
    execFileSync(join(sdk, 'bin/clang'), ['-O2', `--target=${target}`, `--sysroot=${sdk}/share/wasi-sysroot`, `-L${dir}`, join(here, 'wasi-libc-paths-probe.c'), '-o', out], { stdio: 'inherit' });
    return [name, out];
  });
}
const modules = {};
for (const [name, file] of probes ? ['stock', 'strict', 'programs'].map((name, i) => [name, given[i]]) : link(...given)) {
  modules[name] = await WebAssembly.compile(readFileSync(file));
}

const files = {
  name: 'ROOT', only: 'ROOTONLY', 'tmp/name': 'TMP', 'work/name': 'UP', 'work/tmp/name': 'UPTMP',
  'work/p/name': 'CWD', 'work/p/here': 'CWDONLY', 'work/p/tmp/name': 'CWDTMP', 'work/p/tmp/tmp/name': 'DEEP', 'work/p/work/p/name': 'NESTED',
};
const fresh = (at) => {
  rmSync(at, { recursive: true, force: true });
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(at, f, '..'), { recursive: true });
    writeFileSync(join(at, f), `${text}\n`);
  }
  symlinkSync('tmp', join(at, 'work/p/link'));
};
const tree = (at) => readdirSync(at, { recursive: true, withFileTypes: true })
  .map((e) => (e.isFile() ? `${join(e.parentPath, e.name)}=${readFileSync(join(e.parentPath, e.name), 'utf8').trim()}` : join(e.parentPath, e.name)).slice(at.length))
  .sort().join(' ');

const grants = {
  '.': [['work/p', '.']],
  '/': [['', '/']],
  '. then /': [['work/p', '.'], ['', '/']],
  '/ then .': [['', '/'], ['work/p', '.']],
  '/tmp': [['tmp', '/tmp']],
  '. then /tmp': [['work/p', '.'], ['tmp', '/tmp']],
  '/work/p': [['work/p', '/work/p']],
  tmp: [['tmp', 'tmp']],
  'slicc without /': [['work/p', '.'], ['tmp', '/tmp'], ['work', '/work']],
  'slicc with /': [['work/p', '.'], ['tmp', '/tmp'], ['work', '/work'], ['', '/'], ['work/p', './']],
  nothing: [],
};
const strictRules = new Set(['/ then .', 'slicc with /']);

const output = openSync(join(work, 'output'), 'w+');
const silent = openSync('/dev/null', 'w');
async function program(name, at, granted, ops, env) {
  ftruncateSync(output);
  const wasi = new WASI({ version: 'preview1', args: ['probe', ...ops], env, preopens: Object.fromEntries(granted.map(([host, guest]) => [guest, join(at, host)])), stdout: output, stderr: silent, returnOnExit: true });
  const code = wasi.start(await WebAssembly.instantiate(modules[name], wasi.getImportObject()));
  return `${readFileSync(join(work, 'output'), 'utf8').replaceAll('\0', '')}exit ${code}`;
}

const differ = [];
let compared = 0;
const compare = (label, ops, expected, got) => {
  compared++;
  if (expected === got) return;
  const [a, b] = [expected.split('\n'), got.split('\n')];
  const at = a.findIndex((line, i) => line !== b[i]);
  differ.push(`granted ${label}: ${ops.join(' ')}\n    expected ${a[at] ?? 'more output'}\n    got      ${b[at] ?? 'less output'}`);
};

const steps = ['read:name', 'read:/name', 'stat:/tmp', 'chdir:/tmp', 'chdir:tmp', 'chdir:..', 'chdir:/nothere', 'cwd'];
const orders = steps.flatMap((a) => [[a], ...steps.flatMap((b) => [[a, b], ...steps.map((c) => [a, b, c])])]);
const still = join(work, 'still');
fresh(still);
for (const [label, granted] of Object.entries(grants)) {
  for (const order of orders) {
    const ops = [...order, 'read:name', 'cwd', 'read:/name', 'read:tmp/name'];
    const env = { PWD: '/work/p' };
    compare(label, ops, await program(strictRules.has(label) ? 'strict' : 'stock', still, granted, ops, env), await program('programs', still, granted, ops, env));
  }
}
const ordered = compared;

let state = seed;
const below = (n) => {
  state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
  return (state >>> 8) % n;
};
const pick = (list) => list[below(list.length)];
const parts = ['name', 'tmp', 'only', 'here', '..', '.', '', 'work', 'p', 'link', 'nothere'];
const name = () => `${pick(['', '', '/', './', '../', '//', '/./', '/../'])}${Array.from({ length: 1 + below(4) }, () => pick(parts)).join('/')}${pick(['', '', '', '/'])}`;
const verbs = ['read', 'read', 'openat', 'stat', 'lstat', 'access', 'ls', 'write', 'mkdir', 'unlink', 'rename', 'chdir', 'chdir', 'cwd'];
const operation = () => {
  const verb = pick(verbs);
  return verb === 'cwd' ? verb : verb === 'rename' ? `${verb}:${name()},${name()}` : `${verb}:${name()}`;
};
const labels = Object.keys(grants);
for (let i = 0; i < runs; i++) {
  const label = labels[i % labels.length];
  const granted = grants[label];
  const first = pick([[], [], ['chdir:/tmp'], ['chdir:tmp'], ['chdir:/work/p/tmp'], ['chdir:..'], ['chdir:/']]);
  const ops = [...first, ...Array.from({ length: 10 }, operation)];
  const env = pick([{ PWD: '/work/p' }, { PWD: '/tmp' }, {}]);
  const results = [];
  for (const lib of [strictRules.has(label) ? 'strict' : 'stock', 'programs']) {
    const at = join(work, 'changing');
    fresh(at);
    results.push(`${await program(lib, at, granted, ops, env)}\n${tree(at)}`);
  }
  compare(label, ops, ...results);
}
closeSync(output);

console.log(`wasi-libc-paths-check: ${orders.length} orders of up to 3 calls and ${runs} random runs with seed ${seed}, over ${labels.length} grants: ${ordered} + ${compared - ordered} comparisons, ${differ.length} differ`);
if (differ.length) {
  console.log(differ.slice(0, 12).join('\n'));
  console.error(`wasi-libc-paths-check: FAIL, again with: wasi-libc-paths-check.mjs <…> ${runs} ${seed}`);
  process.exit(1);
}
console.log('wasi-libc-paths-check: PASS');
