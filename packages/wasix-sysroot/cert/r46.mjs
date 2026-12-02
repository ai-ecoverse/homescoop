import { readFileSync } from 'node:fs';

const PATH = '/tmp/r46/bin:/usr/local/bin:/usr/bin:/bin';
const VALUE = 'r46 spaced value';

export default async function ({ assert, kernelVersion, run, wasm }) {
  const baseline = process.env.R46_BASELINE === '1';
  assert.equal(kernelVersion, '1.195.29');
  const marker = `wasix-sysroot 2025.9.30-${baseline ? 45 : 46}`;
  assert.ok(readFileSync(wasm).includes(Buffer.from(marker)), `${wasm} lacks the slicc.libc marker ${marker}`);
  const r = await run(['r46'], { cwd: '/tmp', env: { R46_START: 'from run', R46_GONE: 'set by run' } });
  console.log(r.stdout.trimEnd());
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
  assert.deepEqual(lines.slice(0, 2), ['start: [] exit 0', 'var: [] exit 0']);
  assert.match(lines[2], /^child: /);
  assert.ok(!lines[2].includes(VALUE), lines[2]);
  assert.match(lines[3], /^path: \[.*\] exit 0$/);
  assert.notEqual(lines[3], `path: [${PATH}] exit 0`);
  assert.equal(lines[4], 'bare:  exit 127');
  assert.deepEqual(lines.slice(5), fixed);
}
