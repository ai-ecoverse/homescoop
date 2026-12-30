#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MODULE = 'wasix_32v1';
const NAME = 'futex_wait';

export function waits(bytes) {
  if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) throw new Error('not a wasm module');
  let at = 8;
  const leb = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= bytes.length || shift > 28) throw new Error('truncated wasm module');
      const byte = bytes[at++];
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
  };
  const skip = (n = 1) => {
    for (; n > 0; n--) while (bytes[at++] >= 0x80);
  };
  const memarg = () => skip(leb() & 0x40 ? 2 : 1);
  const text = () => {
    const size = leb();
    at += size;
    return new TextDecoder().decode(bytes.subarray(at - size, at));
  };
  const limits = () => skip(leb() & 1 ? 2 : 1);

  let imported = 0;
  let futex;
  let start;
  const found = [];
  const callers = new Set();
  const callsOf = new Map();

  const body = (index, end) => {
    for (let n = leb(); n > 0; n--) skip(2);
    let waiting = 0;
    const calls = new Set();
    while (at < end) {
      const op = bytes[at++];
      if (op >= 0x45 && op <= 0xc4) continue;
      if (op >= 0x20 && op <= 0x26) skip();
      else if (op >= 0x28 && op <= 0x3e) memarg();
      else if (op === 0x41 || op === 0x42 || op === 0x3f || op === 0x40) skip();
      else if (op === 0x10 || op === 0x12) calls.add(leb());
      else if (op === 0x11 || op === 0x13) skip(2);
      else if (op === 0x0e) skip(leb() + 1);
      else if (op === 0x1c) skip(leb());
      else if (op === 0x43) at += 4;
      else if (op === 0x44) at += 8;
      else if (op === 0x1f) {
        skip();
        for (let n = leb(); n > 0; n--) skip(bytes[at++] < 2 ? 2 : 1);
      } else if ([0x02, 0x03, 0x04, 0x06, 0x07, 0x08, 0x09, 0x0c, 0x0d, 0x14, 0x15, 0x18, 0xd0, 0xd2, 0xd5, 0xd6].includes(op)) skip();
      else if ([0x00, 0x01, 0x05, 0x0a, 0x0b, 0x0f, 0x19, 0x1a, 0x1b, 0xd1, 0xd3, 0xd4].includes(op)) continue;
      else if (op === 0xfc) {
        const sub = leb();
        if (sub > 17) throw new Error(`unknown instruction fc ${sub} in function ${index}`);
        if (sub > 7) skip([8, 10, 12, 14].includes(sub) ? 2 : 1);
      } else if (op === 0xfd) {
        const sub = leb();
        if (sub <= 11 || sub === 92 || sub === 93) memarg();
        else if (sub === 12 || sub === 13) at += 16;
        else if (sub >= 21 && sub <= 34) at++;
        else if (sub >= 84 && sub <= 91) {
          memarg();
          at++;
        }
      } else if (op === 0xfe) {
        const sub = leb();
        if (sub === 3) at++;
        else memarg();
        if (sub === 1 || sub === 2) waiting++;
      } else throw new Error(`unknown instruction ${op.toString(16)} in function ${index}`);
    }
    if (at !== end) throw new Error(`function ${index} doesn't end where it should`);
    if (futex !== undefined && calls.has(futex)) callers.add(index);
    if (waiting) found.push({ index, waits: waiting });
    callsOf.set(index, calls);
  };

  while (at < bytes.length) {
    const id = bytes[at++];
    const size = leb();
    const end = at + size;
    if (end > bytes.length) throw new Error('truncated wasm module');
    if (id === 2) {
      for (let n = leb(); n > 0; n--) {
        const module = text();
        const name = text();
        const kind = bytes[at++];
        if (kind === 0) {
          if (module === MODULE && name === NAME) futex = imported;
          imported++;
          skip();
        } else if (kind === 1) {
          skip();
          limits();
        } else if (kind === 2) limits();
        else if (kind === 3) skip(2);
        else skip(2);
      }
    } else if (id === 8) start = leb();
    else if (id === 10) {
      const count = leb();
      for (let n = 0; n < count; n++) {
        const length = leb();
        body(imported + n, at + length);
      }
    }
    at = end;
  }

  const near = (index) => callers.has(index) || [...callers].some((c) => callsOf.get(c).has(index)) || [...(callsOf.get(index) ?? [])].some((c) => callers.has(c));
  const setup = (index) => start !== undefined && (index === start || callsOf.get(start)?.has(index) === true);
  return {
    imports: futex !== undefined,
    setup: found.filter((f) => setup(f.index)).reduce((n, f) => n + f.waits, 0),
    fallback: found.filter((f) => !setup(f.index) && near(f.index)).reduce((n, f) => n + f.waits, 0),
    others: found.filter((f) => !setup(f.index) && !near(f.index)).reduce((n, f) => n + f.waits, 0),
    functions: found.map((f) => f.index),
  };
}

export function verdict(file, { imports, setup, fallback, others }) {
  const ok = imports && setup <= 1 && fallback <= 2 && others === 0;
  return {
    ok,
    line: `wasm-waits: ${ok ? 'PASS' : 'FAIL'} ${file}: ${imports ? 'sleeps through' : 'does not import'} ${MODULE}.${NAME}; memory.atomic.wait in the memory setup ${setup} time(s), want at most 1; in libc's wait function and its last resort ${fallback} time(s), want at most 2; anywhere else ${others} time(s), want 0`,
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  if (process.argv.length < 3) {
    console.error('usage: wasm-waits.mjs <file.wasm>...');
    process.exit(2);
  }
  for (const file of process.argv.slice(2)) {
    const { ok, line } = verdict(file, waits(readFileSync(file)));
    console.log(line);
    if (!ok) process.exitCode = 1;
  }
}
