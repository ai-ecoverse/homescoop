import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { bytes, inspect } from '../../../scripts/check-threaded-heap.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { values } = parseArgs({ options: { tarball: { type: 'string' }, wasm: { type: 'string', default: 'bin/rustc.wasm' } } });
const PAGE = 65536;
const mib = (n) => `${n / 1048576} MiB`;

function check(buf) {
  const mod = new WebAssembly.Module(buf);
  const imports = WebAssembly.Module.imports(mod);
  const modules = [...new Set(imports.map((i) => i.module))].sort();
  const allowed = new Set(['env', 'wasi', 'wasi_snapshot_preview1', 'wasix_32v1']);
  console.log(`${values.wasm}: ${imports.length} imports from ${modules.join(', ')}`);
  console.log(JSON.stringify(imports.map((i) => `${i.module}.${i.name}:${i.kind}`).sort()));
  const odd = modules.filter((m) => !allowed.has(m));
  const memory = imports.find((i) => i.kind === 'memory');
  if (odd.length || !memory) return [`unexpected import modules ${odd.join(', ') || '(none)'}; imported memory ${memory ? 'yes' : 'no'}`];
  const want = execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'wasi-rustc', '--field', 'wasm.initial-memory'], { encoding: 'utf8' }).trim();
  const limits = inspect(buf).memory;
  const max = limits.max === null ? 'none' : mib(limits.max * PAGE);
  console.log(`${memory.module}.${memory.name}: ${limits.imported ? 'imported' : 'defined'}, ${limits.shared ? 'shared' : 'not shared'}, initial ${mib(limits.initial * PAGE)}, max ${max}; recipe.yaml wasm.initial-memory ${want}`);
  const problems = [];
  if (!limits.imported || !limits.shared) problems.push(`${memory.module}.${memory.name} is not an imported shared memory`);
  if (limits.initial * PAGE !== bytes(want)) problems.push(`its initial ${mib(limits.initial * PAGE)} is not recipe.yaml wasm.initial-memory ${want}`);
  if (limits.max === null || limits.max * PAGE !== 4 * 1024 ** 3) problems.push(`its max ${max} is not 4 GiB`);
  return problems;
}

const dir = mkdtempSync(join(tmpdir(), 'homescoop-imports-'));
let problems;
try {
  execFileSync('tar', ['-xzf', values.tarball, '-C', dir, `package/${values.wasm}`]);
  problems = check(readFileSync(join(dir, 'package', values.wasm)));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (problems.length) {
  console.error(`imports: FAIL ${values.wasm}: ${problems.join('; ')}`);
  process.exit(1);
}
console.log(`imports: PASS ${values.wasm}: only env, wasi, wasi_snapshot_preview1 and wasix_32v1; a shared memory with recipe.yaml's initial size and a 4 GiB max`);
