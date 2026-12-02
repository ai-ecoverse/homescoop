import { readFileSync } from 'node:fs';

const PATH = '/tmp/r46/bin:/usr/local/bin:/usr/bin:/bin';
const VALUE = 'r46 spaced value';

export default async function ({ assert, kernelVersion, run, wasm }) {
  const baseline = process.env.R46_BASELINE === '1';
  assert.equal(kernelVersion, '1.195.29');
  const sections = WebAssembly.Module.customSections(new WebAssembly.Module(readFileSync(wasm)), 'slicc.libc');
  assert.equal(sections.length, 1, `${wasm}: ${sections.length} slicc.libc sections`);
  const marker = Buffer.from(sections[0]).toString('utf8');
  if (baseline) assert.equal(marker, 'wasix-sysroot 2025.9.30-45');
  else {
    assert.match(marker, /^wasix-sysroot 2025\.9\.30-\d+$/, `slicc.libc: ${JSON.stringify(marker)}`);
    assert.ok(Number(marker.split('-').pop()) >= 46, marker);
  }
  const r = await run(['r46'], { cwd: '/tmp', env: { R46_START: 'from run', R46_GONE: 'set by run' } });
  console.log(`slicc.libc: ${marker}\n${r.stdout.trimEnd()}`);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const lines = r.stdout.trimEnd().split('\n');
  const fixed = [
    'gone: [unset] exit 0',
    'status: 1792 7<<8',
    'null: 1',
    'clear: [unset] exit 0',
  ];
  if (!baseline) {
    assert.deepEqual(lines, [
      'start: [from run] exit 0',
      `var: [${VALUE}] exit 0`,
      `child: [${VALUE}] exit 0`,
      `path: [${PATH}] exit 0`,
      'bare: [found 1] exit 0',
      ...fixed,
    ]);
    return;
  }
  assert.equal(lines.length, 9, r.stdout);
  assert.deepEqual(lines.slice(0, 3), ['start: [] exit 0', 'var: [] exit 0', 'child: [] exit 0']);
  assert.match(lines[3], /^path: \[.*\] exit 0$/);
  assert.notEqual(lines[3], `path: [${PATH}] exit 0`);
  assert.deepEqual(lines.slice(4), ['bare:  exit 127', ...fixed]);
}
