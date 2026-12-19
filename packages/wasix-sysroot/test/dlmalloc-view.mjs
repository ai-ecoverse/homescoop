#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { arg, sysroot, wasixcc } from './harness.mjs';

const PUBLIC = ['malloc', 'calloc', 'realloc', 'posix_memalign', 'aligned_alloc'];
const VALTYPES = new Set([0x7f, 0x7e, 0x7d, 0x7c, 0x7b, 0x70, 0x6f, 0x69]);

class Reader {
  constructor(bytes, at = 0, end = bytes.length) {
    this.b = bytes;
    this.at = at;
    this.end = end;
  }
  byte() {
    if (this.at >= this.end) throw new Error(`read past the end at ${this.at}`);
    return this.b[this.at++];
  }
  u32() {
    let n = 0;
    let shift = 0;
    for (;;) {
      const c = this.byte();
      n += (c & 0x7f) * 2 ** shift;
      shift += 7;
      if (!(c & 0x80)) return n;
    }
  }
  sleb() {
    let c;
    do c = this.byte();
    while (c & 0x80);
  }
  skip(n) {
    this.at += n;
    if (this.at > this.end) throw new Error('skip past the end');
  }
  name() {
    const n = this.u32();
    const s = Buffer.from(this.b.subarray(this.at, this.at + n)).toString('utf8');
    this.skip(n);
    return s;
  }
}

function blockType(r) {
  const c = r.b[r.at];
  if (c === 0x40 || VALTYPES.has(c)) return void r.skip(1);
  if (c === 0x63 || c === 0x64) {
    r.skip(1);
    return heapType(r);
  }
  r.sleb();
}

function heapType(r) {
  const c = r.b[r.at];
  if (c >= 0x69 && c <= 0x74) return void r.skip(1);
  r.sleb();
}

function memarg(r) {
  const align = r.u32();
  if (align & 0x40) r.u32();
  r.u32();
}

function fc(r) {
  const op = r.u32();
  if (op <= 7) return;
  if (op === 8) return void (r.u32(), r.u32());
  if (op === 9 || op === 11 || op === 13 || op === 15 || op === 16 || op === 17) return void r.u32();
  if (op === 10 || op === 12 || op === 14) return void (r.u32(), r.u32());
  throw new Error(`0xfc ${op}: unknown`);
}

function fd(r) {
  const op = r.u32();
  if (op <= 11 || op === 92 || op === 93) return memarg(r);
  if (op === 12 || op === 13) return r.skip(16);
  if (op >= 21 && op <= 34) return r.skip(1);
  if (op >= 84 && op <= 91) {
    memarg(r);
    return r.skip(1);
  }
}

function fe(r) {
  const op = r.u32();
  if (op === 3) return r.skip(1);
  if (op <= 2 || (op >= 0x10 && op <= 0x4e)) return memarg(r);
  throw new Error(`0xfe ${op}: unknown`);
}

function count(bytes, at, end) {
  const r = new Reader(bytes, at, end);
  const seen = { grow: 0, size: 0 };
  for (let n = r.u32(); n > 0; n--) {
    r.u32();
    const t = r.byte();
    if (t === 0x63 || t === 0x64) heapType(r);
  }
  while (r.at < r.end) {
    const op = r.byte();
    if (op === 0x40) {
      seen.grow++;
      r.u32();
    } else if (op === 0x3f) {
      seen.size++;
      r.u32();
    } else if ([0x00, 0x01, 0x05, 0x0a, 0x0b, 0x0f, 0x19, 0x1a, 0x1b, 0xd1, 0xd3, 0xd4].includes(op) || (op >= 0x45 && op <= 0xc4)) {
      continue;
    } else if ([0x02, 0x03, 0x04, 0x06].includes(op)) blockType(r);
    else if ([0x07, 0x08, 0x09, 0x0c, 0x0d, 0x10, 0x12, 0x14, 0x15, 0x18, 0xd2, 0xd5, 0xd6].includes(op) || (op >= 0x20 && op <= 0x26)) r.u32();
    else if (op === 0x0e) {
      for (let k = r.u32(); k >= 0; k--) r.u32();
    } else if (op === 0x11 || op === 0x13) {
      r.u32();
      r.u32();
    } else if (op === 0x1c) r.skip(r.u32());
    else if (op === 0x1f) {
      blockType(r);
      for (let k = r.u32(); k > 0; k--) {
        const kind = r.byte();
        if (kind <= 1) r.u32();
        r.u32();
      }
    } else if (op >= 0x28 && op <= 0x3e) memarg(r);
    else if (op === 0x41 || op === 0x42) r.sleb();
    else if (op === 0x43) r.skip(4);
    else if (op === 0x44) r.skip(8);
    else if (op === 0xd0) heapType(r);
    else if (op === 0xfc) fc(r);
    else if (op === 0xfd) fd(r);
    else if (op === 0xfe) fe(r);
    else throw new Error(`opcode 0x${op.toString(16)} at ${r.at - 1}: unknown`);
  }
  if (r.at !== end || bytes[end - 1] !== 0x0b) throw new Error(`a function body at ${at} does not decode to its end`);
  return seen;
}

function functions(bytes) {
  const r = new Reader(bytes);
  assert.equal(Buffer.from(bytes.subarray(0, 4)).toString('latin1'), '\0asm', 'not a wasm object');
  r.skip(8);
  let imported = 0;
  const bodies = [];
  const names = new Map();
  while (r.at < r.end) {
    const id = r.byte();
    const size = r.u32();
    const end = r.at + size;
    const s = new Reader(bytes, r.at, end);
    if (id === 2) {
      for (let n = s.u32(); n > 0; n--) {
        s.name();
        s.name();
        const kind = s.byte();
        if (kind === 0) {
          imported++;
          s.u32();
        } else if (kind === 1) {
          s.byte();
          const flags = s.u32();
          s.u32();
          if (flags & 1) s.u32();
        } else if (kind === 2) {
          const flags = s.u32();
          s.u32();
          if (flags & 1) s.u32();
        } else if (kind === 3) {
          s.byte();
          s.byte();
        } else if (kind === 4) {
          s.byte();
          s.u32();
        } else throw new Error(`import kind ${kind}`);
      }
    } else if (id === 10) {
      for (let n = s.u32(); n > 0; n--) {
        const len = s.u32();
        bodies.push([s.at, s.at + len]);
        s.skip(len);
      }
    } else if (id === 0 && s.name() === 'linking') {
      s.u32();
      while (s.at < end) {
        const type = s.byte();
        const len = s.u32();
        const subEnd = s.at + len;
        if (type === 8) {
          for (let n = s.u32(); n > 0; n--) {
            const kind = s.byte();
            const flags = s.u32();
            if (kind === 1) {
              s.name();
              if (!(flags & 0x10)) {
                s.u32();
                s.u32();
                s.u32();
              }
            } else if (kind === 3) s.u32();
            else {
              const index = s.u32();
              const named = !(flags & 0x10) || flags & 0x40;
              const name = named ? s.name() : '';
              if (kind === 0 && !(flags & 0x10)) names.set(name, index);
            }
          }
        }
        s.at = subEnd;
      }
    }
    r.at = end;
  }
  const out = new Map();
  for (const [name, index] of names) {
    const body = bodies[index - imported];
    if (body) out.set(name, count(bytes, body[0], body[1]));
  }
  return out;
}

function scan(tarball, work, ar) {
  const prefix = sysroot(tarball, work);
  const rows = [];
  for (const v of readdirSync(prefix).filter((d) => d.startsWith('sysroot')).sort()) {
    const dir = join(work, `x-${v}`);
    mkdirSync(dir, { recursive: true });
    execFileSync(ar, ['x', join(prefix, v, 'lib/wasm32-wasip1/libc.a'), 'dlmalloc.o'], { cwd: dir });
    const fns = functions(readFileSync(join(dir, 'dlmalloc.o')));
    for (const name of PUBLIC) {
      const seen = fns.get(name);
      assert.ok(seen, `${v}: dlmalloc.o defines no ${name}`);
      rows.push({ v, name, ...seen });
    }
  }
  return rows;
}

{
  const args = process.argv.slice(2);
  if (!arg(args, '--tarball') || !arg(args, '--against')) {
    console.error('usage: dlmalloc-view.mjs --tarball <package.tgz> --against <npm spec of a sysroot before -39>');
    process.exit(2);
  }
  const work = mkdtempSync(join(tmpdir(), 'sysroot-dlmalloc-view-'));
  try {
    const ar = join(wasixcc(work).WASIXCC_LLVM_LOCATION, 'bin/llvm-ar');
    const cand = scan(arg(args, '--tarball'), join(work, 'cand'), ar);
    const base = scan(arg(args, '--against'), join(work, 'base'), ar);
    for (const r of cand) console.log(`candidate ${r.v} ${r.name}: memory.grow ${r.grow}, memory.size ${r.size}`);
    for (const r of base) console.log(`baseline ${r.v} ${r.name}: memory.grow ${r.grow}, memory.size ${r.size}`);
    assert.equal(new Set(cand.map((r) => r.v)).size, 5, 'the candidate has five variants');
    assert.deepEqual(cand.filter((r) => r.grow < 1 || r.size < 1).map((r) => `${r.v} ${r.name}`), [], 'every public allocator in every variant refreshes the view (memory.size, then memory.grow)');
    assert.deepEqual(base.filter((r) => r.grow > 0).map((r) => `${r.v} ${r.name}`), [], 'the baseline before -39 has no memory.grow in these functions, so the check can tell them apart');
    console.log(`dlmalloc-view: PASS ${cand.length} functions in ${new Set(cand.map((r) => r.v)).size} variants; the baseline's ${base.length} have none`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
