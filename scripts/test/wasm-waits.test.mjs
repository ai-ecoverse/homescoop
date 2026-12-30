import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verdict, waits } from '../wasm-waits.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const text = (s) => [s.length, ...Buffer.from(s)];
const section = (id, bytes) => [id, ...leb(bytes.length), ...bytes];
const leb = (n) => (n < 128 ? [n] : [(n & 127) | 128, ...leb(n >>> 7)]);
const WAIT = [0x41, 0, 0x41, 0, 0x42, 0x7f, 0xfe, 0x01, 0x02, 0x00, 0x1a];
const KERNEL_WAIT = [0x41, 0, 0x41, 0, 0x41, 0, 0x41, 0, 0x10, 0, 0x1a];
const call = (n) => [0x10, n];

function module(bodies, { imports = true, start } = {}) {
  const code = bodies.map((b) => [0, ...b, 0x0b]).flatMap((b) => [...leb(b.length), ...b]);
  const futex = [...text('wasix_32v1'), ...text(imports ? 'futex_wait' : 'futex_wake'), 0, 1];
  return Uint8Array.from([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, [2, 0x60, 0, 0, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f]),
    ...section(2, [2, ...futex, ...text('env'), ...text('memory'), 2, 3, 1, 2]),
    ...section(3, [bodies.length, ...bodies.map(() => 0)]),
    ...(start === undefined ? [] : section(8, [start])),
    ...section(10, [bodies.length, ...code]),
  ]);
}

function read(bodies, options) {
  const bytes = module(bodies, options);
  assert.ok(WebAssembly.validate(bytes), 'the test module is valid');
  const { imports, setup, fallback, others } = waits(bytes);
  return { imports, setup, fallback, others, ok: verdict('x', { imports, setup, fallback, others }).ok };
}

test('the memory setup, the wait function of libc and the last resort may keep the instruction', () => {
  assert.deepEqual(read([WAIT, KERNEL_WAIT, [...call(2), ...WAIT], call(3)], { start: 1 }), { imports: true, setup: 1, fallback: 1, others: 0, ok: true });
  assert.deepEqual(read([call(2), WAIT, [...KERNEL_WAIT, ...call(4)], WAIT, call(3)], { start: 1 }), { imports: true, setup: 1, fallback: 1, others: 0, ok: true });
});

test('a sleep anywhere else fails, and so does a module without the import', () => {
  assert.deepEqual(read([KERNEL_WAIT, call(1), WAIT]), { imports: true, setup: 0, fallback: 0, others: 1, ok: false });
  assert.deepEqual(read([KERNEL_WAIT, [...call(1), ...WAIT], [...call(1), ...WAIT], [...call(1), ...WAIT]]), { imports: true, setup: 0, fallback: 3, others: 0, ok: false });
  assert.deepEqual(read([[]], { imports: false }), { imports: false, setup: 0, fallback: 0, others: 0, ok: false });
});

test('the same bytes in a constant, an offset or a shuffle are no sleep', () => {
  const constants = [
    [0x42, 0xfe, 0x81, 0x02, 0x1a],
    [0x44, 0xfe, 0x01, 0x02, 0x00, 0xfe, 0x01, 0x02, 0x00, 0x1a],
    [0xfd, 0x0c, ...Array(4).fill([0xfe, 0x01, 0x02, 0x00]).flat(), 0x1a],
    [0x41, 0, 0x28, 0x02, 0xfe, 0x01, 0x1a],
    [0x41, 0, 0x41, 1, 0xfe, 0x00, 0x02, 0x00, 0x1a, 0xfe, 0x03, 0x00],
    [0x02, 0x40, 0x41, 0, 0x0e, 1, 0, 0, 0x0b],
  ];
  assert.deepEqual(read([KERNEL_WAIT, ...constants]), { imports: true, setup: 0, fallback: 0, others: 0, ok: true });
});

test('a file it cannot read to the end is an error, not a pass', () => {
  const bytes = module([KERNEL_WAIT, WAIT]);
  assert.throws(() => waits(bytes.subarray(0, bytes.length - 4)), /truncated/);
  assert.throws(() => waits(module([[0xfb, 0x00]])), /unknown instruction fb/);
  assert.throws(() => waits(Uint8Array.of(1, 2, 3)), /not a wasm module/);
});

test('only the packages that link wasi-futex-wait.c rebuild when it changes', () => {
  for (const name of readdirSync(join(root, 'packages'))) {
    const [build, recipe] = ['build.sh', 'recipe.yaml'].map((f) => join(root, 'packages', name, f)).map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : ''));
    assert.equal(/^ {2}- scripts\/wasi-futex-wait\.c$/m.test(recipe), build.includes('scripts/wasi-futex-wait.c" -o'), name);
  }
});
