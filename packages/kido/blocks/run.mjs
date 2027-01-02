import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [generator, interpreter, mode, seed, count, from = '0'] = process.argv.slice(2);
const SHOWN = 8;
const [CPU, TLB, CHAIN, RAM] = [0x400, 0x1000, 0x10000, 0x100000];
const BASE = 0x40000000n;
const SIZE = 0x20000;
const CODE = 0x1000;
const DATA = 0x8000;
const DATA_SIZE = SIZE - DATA;
const GPRS = 31 * 8;
const VREGS = 32 * 16;
const STATE = GPRS + 24 + VREGS + 8;
const NOP = 0xd503201f;

const memory = new WebAssembly.Memory({ initial: 32 });
const view = new DataView(memory.buffer);
const bytes = new Uint8Array(memory.buffer);
const interp = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(interpreter)), {}).exports;
const exits = { slow: 0, budget: 0, interpreted: 0 };

const unsigned = (va) => BigInt.asUintN(64, va);
const hostOf = (va, size) => {
  const at = unsigned(va) - BASE;
  return at >= 0n && at + BigInt(size) <= BigInt(SIZE) ? RAM + Number(at) : -1;
};
const mapPage = (va) => {
  const page = unsigned(va) >> 12n;
  const entry = TLB + Number(page & 2047n) * 16;
  view.setBigUint64(entry, page, true);
  view.setUint32(entry + 8, RAM + Number((page << 12n) - BASE), true);
  view.setUint32(entry + 12, 0x103, true);
};
const access = (va, size, use) => {
  const at = hostOf(va, size);
  if (at < 0) {
    view.setUint32(CPU + 840, 3, true);
    view.setBigUint64(CPU + 848, unsigned(va), true);
    return 1;
  }
  use(at);
  mapPage(va);
  return 0;
};
const env = {
  memory,
  jit_table: new WebAssembly.Table({ element: 'anyfunc', initial: 8 }),
  jit_slow_load(_, va, flags) {
    let value = 0n;
    access(va, flags & 15, (at) => {
      for (let i = (flags & 15) - 1; i >= 0; i--) value = (value << 8n) | BigInt(bytes[at + i]);
    });
    return value;
  },
  jit_slow_store: (_, va, value, flags) =>
    access(va, flags & 15, (at) => {
      for (let i = 0; i < (flags & 15); i++) bytes[at + i] = Number((value >> BigInt(8 * i)) & 255n);
    }),
  jit_slow_load_v128: (_, va, reg) => access(va, 16, (at) => bytes.copyWithin(CPU + 288 + reg * 16, at, at + 16)),
  jit_slow_store_v128: (_, va, reg) => access(va, 16, (at) => bytes.copyWithin(at, CPU + 288 + reg * 16, CPU + 304 + reg * 16)),
  jit_interp_one(_, pc) {
    view.setBigUint64(CPU + 272, unsigned(pc), true);
    view.setUint32(CPU + 840, 1, true);
    return 1;
  },
  jit_dc_zva: () => 1,
  jit_tlb_refill: () => 0,
};

function interpret() {
  const given = new Uint8Array(interp.memory.buffer);
  given.set(bytes.subarray(CPU, CPU + 1000), interp.state());
  given.set(bytes.subarray(RAM, RAM + SIZE), interp.ram());
  interp.step();
  const back = new Uint8Array(interp.memory.buffer);
  bytes.set(back.subarray(interp.state(), interp.state() + 288 + VREGS), CPU);
  bytes.set(back.subarray(interp.state() + 800, interp.state() + 808), CPU + 800);
  bytes.set(back.subarray(interp.ram(), interp.ram() + SIZE), RAM);
  view.setUint32(CPU + 840, 0, true);
}

function parse(body) {
  const given = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let at = 2 * (STATE + DATA_SIZE);
  const u32 = () => {
    at += 4;
    return given.getUint32(at - 4, true);
  };
  const length = u32();
  const wasm = body.subarray(at, at + length);
  at += length;
  const entries = new Set(Array.from({ length: u32() }, u32));
  const insns = Array.from({ length: u32() }, u32);
  return {
    wasm,
    entries,
    insns,
    before: body.subarray(0, STATE),
    after: body.subarray(STATE, 2 * STATE),
    ramBefore: body.subarray(2 * STATE, 2 * STATE + DATA_SIZE),
    ramAfter: body.subarray(2 * STATE + DATA_SIZE, 2 * (STATE + DATA_SIZE)),
  };
}

function load({ before, ramBefore, insns }) {
  bytes.fill(0, CPU, TLB);
  bytes.fill(255, TLB, TLB + 2048 * 16);
  for (let i = 0; i < 2048; i++) view.setUint32(TLB + i * 16 + 12, 0, true);
  bytes.set(before.subarray(0, GPRS), CPU);
  for (const sp of [248, 256, 264]) bytes.set(before.subarray(GPRS, GPRS + 8), CPU + sp);
  bytes.set(before.subarray(GPRS + 8, GPRS + 24), CPU + 272);
  bytes.set(before.subarray(GPRS + 24, GPRS + 24 + VREGS), CPU + 288);
  const fields = { 812: 0x100, 816: TLB, 820: 2047, 824: 12, 828: RAM, 832: 1, 836: 2, 856: CHAIN, 860: 1, 876: 0xffffffff, 912: 1 };
  for (const [offset, value] of Object.entries(fields)) view.setUint32(CPU + Number(offset), value, true);
  bytes.fill(0, RAM + CODE, RAM + CODE + 4096);
  insns.forEach((insn, i) => view.setUint32(RAM + CODE + i * 4, insn, true));
  bytes.set(ramBefore, RAM + DATA);
}

function differences({ after, ramAfter }) {
  const out = [];
  const hex = (part) => Buffer.from(part).reverse().toString('hex');
  const same = (name, at, want, size) => {
    const [got, wanted] = [hex(bytes.slice(at, at + size)), hex(after.subarray(want, want + size))];
    if (got !== wanted) out.push(`${name} ${got} want ${wanted}`);
  };
  for (let r = 0; r < 31; r++) same(`x${r}`, CPU + r * 8, r * 8, 8);
  same('sp', CPU + 264, GPRS, 8);
  same('pc', CPU + 272, GPRS + 8, 8);
  same('pstate', CPU + 280, GPRS + 16, 8);
  for (let r = 0; r < 32; r++) same(`v${r}`, CPU + 288 + r * 16, GPRS + 24 + r * 16, 16);
  same('instructions', CPU + 800, GPRS + 24 + VREGS, 8);
  const at = ramAfter.findIndex((byte, i) => byte !== bytes[RAM + DATA + i]);
  if (at >= 0) out.push(`ram +${at.toString(16)} ${bytes[RAM + DATA + at]} want ${ramAfter[at]}`);
  return out;
}

function execute(block, run, variant, index) {
  load(block);
  let state = (index * 2654435761 + variant) >>> 0;
  const random = (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 8) % n;
  };
  const start = BASE + BigInt(CODE);
  const end = start + BigInt(block.insns.length * 4);
  for (let at = DATA; at < SIZE; at += 4096) {
    const mapped = [true, false, true, random(2) === 1][variant];
    if (mapped) mapPage(BASE + BigInt(at));
  }
  let compiled = true;
  for (let rounds = 0; rounds < 20000; rounds++) {
    const pc = view.getBigUint64(CPU + 272, true);
    if (pc === end) return differences(block);
    const offset = Number(pc - start);
    if (!compiled || !block.entries.has(offset)) {
      interpret();
      exits.interpreted++;
      compiled = random(3) !== 0;
      continue;
    }
    view.setInt32(CPU + 808, variant >= 2 ? 1 + random(40) : 100000, true);
    const reason = run(CPU, offset);
    if (view.getBigUint64(CPU + 272, true) === end) return differences(block);
    if (reason > 1) return [`exit ${reason} at +${offset.toString(16)}`];
    if (reason === 0) exits.budget++;
    else exits.slow++;
    view.setUint32(CPU + 840, 0, true);
    compiled = reason === 0 && random(3) !== 0;
  }
  return ['it never ends'];
}

function check(index, block) {
  const { run } = new WebAssembly.Instance(new WebAssembly.Module(block.wasm), { env }).exports;
  for (const variant of [0, 1 + (index % 3)]) {
    const out = execute(block, run, variant, index);
    if (out.length) return out;
  }
  return null;
}

function generate(index, dropped) {
  const { stdout } = spawnSync(generator, [mode, seed, String(index), '1', dropped.join(',')], { maxBuffer: 1 << 28 });
  return stdout.length ? parse(new Uint8Array(stdout.subarray(8))) : null;
}

function shortest(index) {
  const dropped = [];
  const { insns } = generate(index, dropped);
  for (let i = 0; i < insns.length; i++) {
    const block = generate(index, [...dropped, i]);
    if (block && check(index, block)) dropped.push(i);
  }
  const block = generate(index, dropped);
  const left = block.insns.map((insn, i) => [i * 4, insn]).filter(([, insn]) => insn !== NOP);
  return `${left.map(([at, insn]) => `${at.toString(16)}:${insn.toString(16).padStart(8, '0')}`).join(' ')}\n    ${check(index, block).slice(0, 4).join('; ')}`;
}

const failed = [];
let blocks = 0;
let rest = Buffer.alloc(0);
const child = spawn(generator, [mode, seed, from, count], { stdio: ['ignore', 'pipe', 'inherit'] });
const ended = new Promise((resolve) => child.on('close', resolve));
let parts = [];
let held = 0;
let needed = 8;
for await (const chunk of child.stdout) {
  parts.push(chunk);
  held += chunk.length;
  if (held < needed) continue;
  rest = Buffer.concat(parts);
  let at = 0;
  for (;;) {
    needed = rest.length - at < 8 ? 8 : 8 + rest.readUInt32LE(at + 4);
    if (rest.length - at < needed) break;
    const index = rest.readUInt32LE(at);
    if (check(index, parse(new Uint8Array(rest.subarray(at + 8, at + needed))))) failed.push(index);
    at += needed;
    blocks++;
  }
  parts = [rest.subarray(at)];
  held = rest.length - at;
}
const code = await ended;
const ok = code === 0 && blocks > 0 && !failed.length;
for (const index of failed.slice(0, SHOWN)) console.log(`  block ${index}: ${shortest(index)}`);
console.log(
  `kido-blocks: ${ok ? 'PASS' : 'FAIL'} ${mode}, seed ${seed}: ${blocks} blocks, ${failed.length} differ from the interpreter; ${exits.slow} exits for a page, ${exits.budget} for the budget, ${exits.interpreted} instructions interpreted`
);
process.exit(ok ? 0 : 1);
