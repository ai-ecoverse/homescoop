import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const I32 = 0x7f;
const sig = (t) => `${t[0].map((v) => (v === I32 ? 'i32' : v.toString(16))).join(',')}->${t[1].map((v) => (v === I32 ? 'i32' : v.toString(16))).join(',')}`;

export function readModule(b) {
  let at = 8;
  const u = () => {
    let r = 0, s = 0, x;
    do { x = b[at++]; r += (x & 127) * 2 ** s; s += 7; } while (x & 128);
    return r;
  };
  const types = [], funcs = [], bodies = [];
  let imported = 0;
  let futexWait;
  while (at < b.length) {
    const id = b[at++];
    const size = u();
    const end = at + size;
    if (id === 1) {
      for (let n = u(); n > 0; n--) {
        at++;
        const p = u(); const ps = [...b.subarray(at, at + p)]; at += p;
        const r = u(); const rs = [...b.subarray(at, at + r)]; at += r;
        types.push([ps, rs]);
      }
    } else if (id === 2) {
      for (let n = u(); n > 0; n--) {
        const mod = u(); at += mod;
        const name = u();
        const field = b.toString('latin1', at, at + name);
        at += name;
        const kind = b[at++];
        if (kind === 0 && field === 'futex_wait') futexWait = imported;
        if (kind === 0) { funcs.push(u()); imported++; }
        else if (kind === 1) { at++; const f = u(); u(); if (f & 1) u(); }
        else if (kind === 2) { const f = u(); u(); if (f & 1) u(); }
        else if (kind === 3) at += 2;
        else throw new Error(`import kind ${kind}`);
      }
    } else if (id === 3) {
      for (let n = u(); n > 0; n--) funcs.push(u());
    } else if (id === 10) {
      for (let n = u(); n > 0; n--) { const s = u(); bodies.push([at, at + s]); at += s; }
    }
    at = end;
  }
  return { types, funcs, bodies, imported, futexWait };
}

export function instructions(b, [start, end]) {
  let at = start;
  const u = () => {
    let r = 0, s = 0, x;
    do { x = b[at++]; r += (x & 127) * 2 ** s; s += 7; } while (x & 128);
    return r;
  };
  const sl = () => {
    let r = 0n, s = 0n, x;
    do { x = b[at++]; r |= BigInt(x & 127) << s; s += 7n; } while (x & 128);
    return x & 64 ? r - (1n << s) : r;
  };
  const out = [];
  for (let n = u(); n > 0; n--) { u(); at++; }
  while (at < end) {
    const op = b[at++];
    let imm;
    if (op === 0x02 || op === 0x03 || op === 0x04) { const t = b[at]; if (t === 0x40 || (t >= 0x6f && t <= 0x7f)) at++; else sl(); }
    else if (op === 0x0c || op === 0x0d || op === 0x10 || (op >= 0x20 && op <= 0x26) || op === 0x3f || op === 0x40 || op === 0xd2) imm = u();
    else if (op === 0x0e) { for (let n = u(); n >= 0; n--) u(); }
    else if (op === 0x11) { imm = u(); u(); }
    else if (op === 0x1c) { const n = u(); at += n; }
    else if (op >= 0x28 && op <= 0x3e) { u(); u(); }
    else if (op === 0x41 || op === 0x42) imm = sl();
    else if (op === 0x43) at += 4;
    else if (op === 0x44) at += 8;
    else if (op === 0xd0) at++;
    else if (op === 0xfc) {
      const sub = u();
      if (sub === 8) { u(); at++; } else if (sub === 9 || sub === 13 || (sub >= 15 && sub <= 17)) u(); else if (sub === 10) at += 2; else if (sub === 11) at++; else if (sub === 12 || sub === 14) { u(); u(); } else if (sub > 7) throw new Error(`0xfc ${sub} at ${at}`);
      out.push([0xfc00 + sub]);
      continue;
    } else if (op === 0xfe) {
      const sub = u();
      if (sub === 3) at++; else { u(); u(); }
      out.push([0xfe00 + sub]);
      continue;
    } else if (!(op <= 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b || op === 0xd1 || (op >= 0x45 && op <= 0xc4))) {
      throw new Error(`opcode 0x${op.toString(16)} at ${at - 1}`);
    }
    out.push(imm === undefined ? [op] : [op, imm]);
  }
  if (at !== end) throw new Error(`function body overrun at ${at}`);
  return out;
}

export function wraps(bytes) {
  const m = readModule(bytes);
  const code = m.bodies.map((r) => instructions(bytes, r));
  const fn = (f) => code[f - m.imported];
  const type = (f) => sig(m.types[m.funcs[f]]);
  const calls = (f) => fn(f).filter(([op]) => op === 0x10).map(([, i]) => i);
  const has = (f, op) => fn(f).some(([o]) => o === op);
  const callers = new Map();
  code.forEach((ops, i) => {
    for (const [op, imm] of ops) if (op === 0x10) callers.set(imm, (callers.get(imm) ?? new Set()).add(i + m.imported));
  });
  const ncallers = (f) => callers.get(f)?.size ?? 0;
  const refresh = [];
  code.forEach((ops, i) => {
    if (m.futexWait !== undefined && ops.some(([op, imm]) => op === 0x10 && imm === m.futexWait)) return;
    for (let k = 1; k + 1 < ops.length; k++) {
      if (ops[k][0] === 0x40 && ops[k - 1][0] === 0x41 && ops[k - 1][1] === 0n && ops[k + 1][0] === 0x1a) { refresh.push(i + m.imported); break; }
    }
  });
  const found = { refresh, functions: m.funcs.length };
  if (refresh.length !== 1) return found;
  const seen = refresh[0];
  const wrappers = [...(callers.get(seen) ?? [])].sort((a, b) => a - b);
  const malloc = wrappers.filter((f) => type(f) === 'i32->i32' && calls(f).length === 2 && calls(f)[1] === seen);
  found.malloc = malloc.map((f) => ({ f, callers: ncallers(f), real: calls(f)[0], realCallers: ncallers(calls(f)[0]) }));
  if (malloc.length !== 1) return found;
  const real = calls(malloc[0])[0];
  const rest = wrappers.filter((f) => f !== malloc[0]);
  const calloc = rest.filter((f) => type(f) === 'i32,i32->i32' && has(f, 0xfc0b) && calls(f).includes(real));
  const realloc = rest.filter((f) => type(f) === 'i32,i32->i32' && has(f, 0xfc0a) && calls(f).includes(real) && calls(f).some((c) => c !== real && c !== seen && type(c) === 'i32->'));
  const aligned = rest.filter((f) => !calloc.includes(f) && !realloc.includes(f));
  const info = (f) => ({ f, callers: ncallers(f), type: type(f) });
  Object.assign(found, { calloc: calloc.map(info), realloc: realloc.map(info), aligned: aligned.map((f) => ({ ...info(f), callsMalloc: calls(f).includes(real) })) });
  return found;
}

export function verdict(found) {
  const bad = [];
  if (found.refresh.length !== 1) bad.push(`expected one function that refreshes the memory view (i32.const 0; memory.grow 0; drop), found ${found.refresh.length}`);
  else if (!found.malloc || found.malloc.length !== 1) bad.push(`expected one malloc wrap (i32->i32: the real malloc, then the refresh), found ${found.malloc?.length ?? 0}`);
  else {
    const [mw] = found.malloc;
    if (!(mw.callers > mw.realCallers)) bad.push(`malloc's callers don't go through the wrap: the wrap has ${mw.callers} callers, the real malloc ${mw.realCallers}`);
    if (found.calloc.length !== 1 || !found.calloc[0].callers) bad.push(`expected one called calloc wrap (real malloc, refresh, memory.fill), found ${JSON.stringify(found.calloc)}`);
    if (found.realloc.length !== 1 || !found.realloc[0].callers) bad.push(`expected one called realloc wrap (real malloc, refresh, memory.copy, free), found ${JSON.stringify(found.realloc)}`);
    if (!found.aligned.length || found.aligned.some((a) => !a.callers || !a.callsMalloc)) bad.push(`expected an aligned-allocation wrap (aligned_alloc, memalign or posix_memalign) that refreshes, found ${JSON.stringify(found.aligned)}`);
  }
  return bad;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { tarball: { type: 'string' }, wasm: { type: 'string', default: 'bin/zig.wasm' } } });
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-wraps-'));
  let bad;
  try {
    execFileSync('tar', ['-xzf', values.tarball, '-C', dir, `package/${values.wasm}`]);
    const found = wraps(readFileSync(join(dir, 'package', values.wasm)));
    console.log(`wraps: ${values.wasm}: ${found.functions} functions, no name section needed; ${JSON.stringify(found)}`);
    bad = verdict(found);
    if (!bad.length) {
      const [mw] = found.malloc;
      console.log(`wraps: refresh f${found.refresh[0]}; malloc f${mw.f} (${mw.callers} callers; the real malloc f${mw.real} has ${mw.realCallers}, the wraps and libc's own malloc.c); calloc f${found.calloc[0].f} (${found.calloc[0].callers} callers); realloc f${found.realloc[0].f} (${found.realloc[0].callers} callers); aligned ${found.aligned.map((a) => `f${a.f} ${a.type} (${a.callers} callers)`).join(', ')}`);
    }
  } catch (err) {
    bad = [err.message];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (bad.length) {
    console.error(`wraps: FAIL ${bad.join('; ')}`);
    process.exit(1);
  }
  console.log('wraps: PASS zig.wasm allocates through the wrapped malloc, calloc, realloc and aligned allocation, each refreshing the memory view');
}
