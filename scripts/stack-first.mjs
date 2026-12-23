#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const I32 = 0x7f;
const I32_CONST = 0x41;
const END = 0x0b;
const PASSIVE = 1;
const MEMORY_INIT = /\x41([\x80-\xff]*[\x00-\x7f])\x41\x00\x41[\x80-\xff]*[\x00-\x7f]\xfc\x08/g;

function signed(bytes) {
  let value = 0n;
  let shift = 0n;
  for (const byte of bytes) {
    value |= BigInt(byte & 0x7f) << shift;
    shift += 7n;
  }
  if (bytes.at(-1) & 0x40) value -= 1n << shift;
  return Number(BigInt.asUintN(32, value));
}

export function layout(bytes) {
  if (bytes.length < 8 || bytes.readUInt32LE(0) !== 0x6d736100) throw new Error('not a wasm module');
  let at = 8;
  const leb = () => {
    const from = at;
    while (at < bytes.length && bytes[at] & 0x80) at++;
    if (at >= bytes.length || at - from > 9) throw new Error('truncated wasm module');
    return bytes.subarray(from, ++at);
  };
  const u32 = () => leb().reduce((value, byte, i) => value + (byte & 0x7f) * 2 ** (7 * i), 0);
  const constant = () => {
    if (bytes[at] !== I32_CONST) return null;
    at++;
    const value = signed(leb());
    if (bytes[at++] !== END) throw new Error('an i32.const expression does not end');
    return value;
  };
  let stackTop = null;
  let passive = false;
  let code = '';
  const data = [];
  while (at < bytes.length) {
    const id = bytes[at++];
    const size = u32();
    const end = at + size;
    if (end > bytes.length) throw new Error('truncated wasm module');
    if (id === 6) {
      u32();
      const type = bytes[at++];
      const mutable = bytes[at++];
      if (type === I32 && mutable === 1) stackTop = constant();
    } else if (id === 10) code = bytes.toString('latin1', at, end);
    else if (id === 11) {
      for (let n = u32(); n > 0; n--) {
        const kind = u32();
        if (kind === PASSIVE) passive = true;
        else {
          if (kind === 2) u32();
          const offset = constant();
          if (offset === null) throw new Error('a data segment has no constant offset');
          data.push(offset);
        }
        const length = u32();
        at += length;
      }
    }
    at = end;
  }
  if (passive) for (const m of code.matchAll(MEMORY_INIT)) data.push(signed(Buffer.from(m[1], 'latin1')));
  if (stackTop === null) throw new Error('its first global is not a stack pointer');
  if (!data.length) throw new Error('no data segment with a known place');
  return { stackTop, data: Math.min(...data) };
}

export function main(args) {
  if (!args.length || args.some((a) => !a || a.startsWith('-'))) {
    console.error('usage: stack-first.mjs <linked.wasm>...');
    return 2;
  }
  let failed = 0;
  for (const file of args) {
    try {
      const { stackTop, data } = layout(readFileSync(file));
      const ok = stackTop <= data;
      (ok ? console.log : console.error)(`stack-first: ${ok ? 'PASS' : 'FAIL'} ${file}: the stack starts at ${stackTop}, the data at ${data}${ok ? '' : '; want the stack first'}`);
      if (!ok) failed++;
    } catch (err) {
      console.error(`stack-first: FAIL ${file}: ${err.message}`);
      failed++;
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
