#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CALL = '\\x10[\\x80-\\xff]{0,4}[\\x00-\\x7f]';
const MINUS_ONE = '\\x41(?:\\x01\\x6b|\\x7f\\x6a)';
const LOW = '\\x20\\x00\\x28\\x02\\x00';
const HIGH = '\\x20\\x00\\x28\\x02\\x04';
const OR_32 = '\\x41\\x20\\x72';
const NTZ = `(?:\\x68|${CALL})`;

const CURRENT = new RegExp(`${LOW}\\x22([\\s\\S])[\\s\\S]{1,8}\\x20\\1${MINUS_ONE}${NTZ}\\x0f\\x0b(?:\\x02\\x40)?${HIGH}\\x22[\\s\\S]{2,16}\\x20[\\s\\S]${NTZ}${OR_32}`);
const OLD = new RegExp(`${LOW}${MINUS_ONE}[\\s\\S]{2,24}${HIGH}[\\s\\S]{2,20}${OR_32}\\x41\\x00`);
const PNTZ_MAX = 120;

const CYCLE = [/\x41\x80\x02/g, /\x41\x02\x74\x6a/g];
const CYCLE_SIZE = [140, 420];

export function functions(bytes) {
  if (bytes.length < 8 || bytes.readUInt32LE(0) !== 0x6d736100) throw new Error('not a wasm module');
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
  const text = bytes.toString('latin1');
  const out = [];
  while (at < bytes.length) {
    const id = bytes[at++];
    const size = leb();
    const end = at + size;
    if (end > bytes.length) throw new Error('truncated wasm module');
    if (id === 10) {
      for (let n = leb(); n > 0; n--) {
        const length = leb();
        out.push(text.slice(at, at + length));
        at += length;
      }
    }
    at = end;
  }
  return out;
}

export function count(bytes) {
  const all = functions(bytes);
  const small = all.filter((f) => f.length <= PNTZ_MAX);
  const cycle = (f) => f.length >= CYCLE_SIZE[0] && f.length <= CYCLE_SIZE[1] && f.match(CYCLE[0])?.length >= 3 && f.match(CYCLE[1])?.length >= 2;
  return { current: small.filter((f) => CURRENT.test(f)).length, old: small.filter((f) => OLD.test(f)).length, qsort: all.filter(cycle).length };
}

export function verdict(file, { current, old, qsort }) {
  const ok = current === 1 && old === 0 && qsort === 1;
  return { ok, line: `musl-qsort: ${ok ? 'PASS' : 'FAIL'} ${file}: qsort ${qsort} time(s), want 1; musl current qsort ${current} time(s), want 1; Emscripten 4.0.23 qsort ${old} time(s), want 0` };
}

export function main(args) {
  if (!args.length || args.some((a) => !a || a.startsWith('-'))) {
    console.error('usage: musl-qsort.mjs <linked.wasm>...');
    return 2;
  }
  let failed = 0;
  for (const file of args) {
    try {
      const { ok, line } = verdict(file, count(readFileSync(file)));
      (ok ? console.log : console.error)(line);
      if (!ok) failed++;
    } catch (err) {
      console.error(`musl-qsort: FAIL ${file}: ${err.message}`);
      failed++;
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
