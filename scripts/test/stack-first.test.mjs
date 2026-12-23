import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { layout } from '../stack-first.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'stack-first.mjs');

const leb = (n) => {
  const out = [];
  let v = BigInt(n);
  for (;;) {
    const byte = Number(v & 0x7fn);
    v >>= 7n;
    if ((v === 0n && !(byte & 0x40)) || (v === -1n && byte & 0x40)) return Buffer.from([...out, byte]);
    out.push(byte | 0x80);
  }
};
const u = (n) => {
  const out = [];
  do {
    out.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
    n >>>= 7;
  } while (n);
  return Buffer.from(out);
};
const cat = (...parts) => Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
const section = (id, ...body) => cat([id], u(cat(...body).length), ...body);
const HEAD = Buffer.from('0061736d01000000', 'hex');
const global = (value, { type = 0x7f, mutable = 1 } = {}) => section(6, [1, type, mutable, 0x41], leb(value), [0x0b]);
const active = (...offsets) => section(11, [offsets.length], ...offsets.map((o) => cat([0, 0x41], leb(o), [0x0b, 3, 1, 2, 3])));
const passive = (...offsets) => {
  const code = cat([0], ...offsets.map((o, i) => cat([0x41], leb(o), [0x41, 0, 0x41], leb(3), [0xfc, 8, i, 0])), [0x0b]);
  return cat(section(10, [1], u(code.length), code), section(11, [offsets.length], ...offsets.map(() => [1, 3, 1, 2, 3])));
};

test('the stack is first when it starts at or below the first data', () => {
  assert.deepEqual(layout(cat(HEAD, global(1048576), active(1048576, 1050000))), { stackTop: 1048576, data: 1048576 });
  assert.deepEqual(layout(cat(HEAD, global(1603392), active(90000, 1024))), { stackTop: 1603392, data: 1024 });
});

test('in a program with threads, where the code places the data', () => {
  assert.deepEqual(layout(cat(HEAD, global(8388608), passive(8388752, 8388608))), { stackTop: 8388608, data: 8388608 });
  assert.deepEqual(layout(cat(HEAD, global(2506848), passive(1168, 70000))), { stackTop: 2506848, data: 1168 });
});

test('an address above 2 GiB is not negative', () => {
  assert.deepEqual(layout(cat(HEAD, global(1048576), active(-1073741824))), { stackTop: 1048576, data: 3221225472 });
});

test('what it cannot read is an error, never a pass', () => {
  assert.throws(() => layout(Buffer.from('#!/usr/bin/env node')), /not a wasm module/);
  assert.throws(() => layout(cat(HEAD, active(1024))), /not a stack pointer/);
  assert.throws(() => layout(cat(HEAD, global(1024, { mutable: 0 }), active(1024))), /not a stack pointer/);
  assert.throws(() => layout(cat(HEAD, global(1024, { type: 0x7e }), active(1024))), /not a stack pointer/);
  assert.throws(() => layout(cat(HEAD, global(1024))), /no data segment/);
  assert.throws(() => layout(cat(HEAD, global(1024), section(11, [1, 0, 0x23, 0, 0x0b, 1, 1]))), /no constant offset/);
  assert.throws(() => layout(cat(HEAD, global(1024), active(1024)).subarray(0, -2)), /truncated wasm module/);
});

test('the command prints one verdict per file, and exits 1 when one fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stack-first-'));
  try {
    writeFileSync(join(dir, 'good.wasm'), cat(HEAD, global(65536), active(65536)));
    writeFileSync(join(dir, 'bad.wasm'), cat(HEAD, global(152208), active(1024)));
    const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' });
    const good = run('good.wasm');
    assert.deepEqual([good.status, good.stdout], [0, 'stack-first: PASS good.wasm: the stack starts at 65536, the data at 65536\n']);
    const all = run('good.wasm', 'bad.wasm', 'missing.wasm');
    assert.equal(all.status, 1);
    assert.match(all.stderr, /^stack-first: FAIL bad\.wasm: the stack starts at 152208, the data at 1024; want the stack first$/m);
    assert.match(all.stderr, /^stack-first: FAIL missing\.wasm: ENOENT/m);
    for (const args of [[], ['--help'], ['']]) assert.equal(run(...args).status, 2, args.join());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
