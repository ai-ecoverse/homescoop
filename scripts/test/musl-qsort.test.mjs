import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { count, functions, verdict } from '../musl-qsort.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'musl-qsort.mjs');
const CURRENT = {
  'linked with -O2': {
    pntz: '01017f200028020022014101470440200141016b680f0b2000280204220045044041000f0b2000684120720b',
    cycle: '01067f4104210223004180026b22052400200141024f0440200020014102746a22072005360200034020072802002000280200418002200220024180024f1b22041004410021030340200020034102746a22062802002000200341016a22034102746a280200200410042006200628020020046a36020020012003470d000b200220046b22020d000b0b20054180026a24000b',
  },
  'linked without -O': {
    pntz: '01017f0240200028020022014101460d002001417f6a1090808080000f0b0240200028020422000d0041000f0b20001090808080004120720b',
    cycle: '01057f2380808080004180026b2203248080808000024020024102490d00200120024102746a220420033602002000450d0003402004280200200128020020004180022000418002491b22051088808080001a410021060340200120064102746a22072802002001200641016a22064102746a28020020051088808080001a2007200728020020056a36020020062002470d000b200020056b22000d000b0b20034180026a2480808080000b',
  },
  'jq 1.8.2-7': {
    pntz: '01017f200028020022014101470440200141016b108d090f0b2000280204220045044041000f0b2000108d094120720b',
    cycle: '05017f017f017f017f017f23004180026b22052400024020024102490d00200120024102746a220720053602002000450d00034020072802002001280200418002200020004180024f1b22041080071a410021030340200120034102746a22062802002001200341016a22034102746a28020020041080071a2006200628020020046a36020020022003470d000b200020046b22000d000b0b20054180026a24000b',
  },
};
const OLD = {
  'linked with -O2': {
    pntz: '01017f200028020041016b100b2201047f2001052000280204100b2200412072410020001b0b0b',
    cycle: '01067f4104210223004180026b22052400200141024e0440200020014102746a22072005360200034020072802002000280200418002200220024180024f1b22041004410021030340200020034102746a22062802002000200341016a22034102746a280200200410042006200628020020046a36020020012003470d000b200220046b22020d000b0b20054180026a24000b',
  },
  'linked without -O': {
    pntz: '01017f02402000280200417f6a108e8080800022010d002000280204108e808080002200412072410020001b21010b20010b',
    cycle: '01057f2380808080004180026b2203248080808000024020024102480d00200120024102746a220420033602002000450d0003402004280200200128020020004180022000418002491b22051086808080001a410021060340200120064102746a22072802002001200641016a22064102746a28020020051086808080001a2007200728020020056a36020020062002470d000b200020056b22000d000b0b20034180026a2480808080000b',
  },
  'linked with -O3': {
    pntz: '01017f200028020041016b220168410020011b2201047f2001052000280204220068410020001b2200412072410020001b0b0b',
    cycle: '01067f4104210223004180026b22052400200141024e0440200020014102746a22072005360200034020072802002000280200418002200220024180024f1b22041008410021030340200020034102746a22062802002000200341016a22034102746a280200200410082006200628020020046a36020020012003470d000b200220046b22020d000b0b20054180026a24000b',
  },
  'jq 1.8.2-6': {
    pntz: '01017f200028020041016b108209220145044020002802041082092200412072410020001b21010b20010b',
    cycle: '05017f017f017f017f017f23004180026b22052400024020024102480d00200120024102746a220720053602002000450d00034020072802002001280200418002200020004180024f1b220410fa061a410021030340200120034102746a22062802002001200341016a22034102746a280200200410fa061a2006200628020020046a36020020022003470d000b200020046b22000d000b0b20054180026a24000b',
  },
};

const leb = (n) => {
  const out = [];
  do {
    out.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
    n >>>= 7;
  } while (n);
  return Buffer.from(out);
};
const section = (id, body) => Buffer.concat([Buffer.from([id]), leb(body.length), body]);
const program = (...bodies) => {
  const code = bodies.map((hex) => Buffer.from(hex, 'hex'));
  return Buffer.concat([Buffer.from('0061736d01000000', 'hex'), section(0, Buffer.from('\x04note')), section(10, Buffer.concat([leb(code.length), ...code.flatMap((b) => [leb(b.length), b])]))]);
};
const NOP = '000b';

test("musl's current qsort passes, however the program was linked", () => {
  for (const [how, { pntz, cycle }] of Object.entries(CURRENT)) assert.deepEqual(count(program(NOP, pntz, NOP, cycle, NOP)), { current: 1, old: 0, qsort: 1 }, how);
});

test("NEGATIVE: Emscripten 4.0.23's qsort fails, however the program was linked", () => {
  for (const [how, { pntz, cycle }] of Object.entries(OLD)) {
    const found = count(program(NOP, pntz, cycle));
    assert.deepEqual(found, { current: 0, old: 1, qsort: 1 }, how);
    assert.equal(verdict('a.wasm', found).ok, false, how);
  }
});

test('a program with no qsort, two of them, or one the check does not know fails', () => {
  const { pntz, cycle } = CURRENT['linked with -O2'];
  const old = OLD['linked with -O2'];
  for (const [what, bodies] of Object.entries({ none: [NOP], two: [pntz, cycle, pntz, cycle], both: [pntz, cycle, old.pntz, old.cycle], unknown: [NOP, cycle] })) {
    const { ok, line } = verdict('a.wasm', count(program(...bodies)));
    assert.equal(ok, false, what);
    assert.match(line, /^musl-qsort: FAIL a\.wasm: qsort \d time/, what);
  }
});

test('functions reads the code section only, and refuses what is not a whole wasm module', () => {
  assert.deepEqual(functions(program(NOP, NOP)), ['\x00\x0b', '\x00\x0b']);
  assert.deepEqual(functions(Buffer.from('0061736d01000000', 'hex')), []);
  assert.throws(() => functions(Buffer.from('#!/usr/bin/env node')), /not a wasm module/);
  assert.throws(() => functions(Buffer.from('0061')), /not a wasm module/);
  assert.throws(() => functions(program(NOP).subarray(0, -1)), /truncated wasm module/);
  assert.throws(() => functions(Buffer.from('0061736d010000000a80', 'hex')), /truncated wasm module/);
});

test('the command prints one verdict per file, and exits 1 when one fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'musl-qsort-'));
  try {
    const good = CURRENT['linked with -O2'];
    const bad = OLD['linked with -O2'];
    writeFileSync(join(dir, 'good.wasm'), program(good.pntz, good.cycle));
    writeFileSync(join(dir, 'bad.wasm'), program(bad.pntz, bad.cycle));
    const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' });
    const pass = run('good.wasm');
    assert.equal(pass.status, 0, pass.stderr);
    assert.match(pass.stdout, /^musl-qsort: PASS good\.wasm: qsort 1 time\(s\), want 1; musl current qsort 1 time\(s\), want 1; Emscripten 4\.0\.23 qsort 0 time\(s\), want 0$/m);
    const all = run('good.wasm', 'bad.wasm', 'missing.wasm');
    assert.equal(all.status, 1);
    assert.match(all.stdout, /PASS good\.wasm/);
    assert.match(all.stderr, /^musl-qsort: FAIL bad\.wasm: .*current qsort 0 time.*4\.0\.23 qsort 1 time/m);
    assert.match(all.stderr, /^musl-qsort: FAIL missing\.wasm: ENOENT/m);
    for (const args of [[], ['--help'], ['']]) assert.equal(run(...args).status, 2, args.join());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
