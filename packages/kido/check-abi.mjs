#!/usr/bin/env node
// check-abi.mjs <module.wasm> [--write <abi.json>] [--expect <abi.json>]:
// the module's ABI as kido's host sees it: every import and export with its
// kind and, for functions, its signature (from the type, import, function and
// export sections). --expect fails, listing each difference, when it isn't
// the committed abi.json; --write writes it.
import { readFileSync, writeFileSync } from 'node:fs';

const TYPES = { 0x7f: 'i32', 0x7e: 'i64', 0x7d: 'f32', 0x7c: 'f64', 0x7b: 'v128', 0x70: 'funcref', 0x6f: 'externref' };
const KINDS = ['func', 'table', 'memory', 'global', 'tag'];

export function abi(bytes) {
  const buf = Buffer.from(bytes);
  if (buf.readUInt32LE(0) !== 0x6d736100 || buf.readUInt32LE(4) !== 1) throw new Error('not a wasm module');
  let p = 8;
  const u = () => {
    let r = 0;
    let s = 0;
    let b;
    do {
      b = buf[p++];
      r += (b & 127) * 2 ** s;
      s += 7;
    } while (b & 128);
    return r;
  };
  const name = () => {
    const n = u();
    const s = buf.toString('utf8', p, p + n);
    p += n;
    return s;
  };
  const valtype = () => {
    const t = buf[p++];
    if (!(t in TYPES)) throw new Error(`value type 0x${t.toString(16)}`);
    return TYPES[t];
  };
  const limits = () => {
    const flags = u();
    const min = u();
    const max = flags & 1 ? u() : null;
    return { min, max, shared: Boolean(flags & 2) };
  };
  const types = [];
  const funcs = [];
  const imports = [];
  const exports = [];
  while (p < buf.length) {
    const id = buf[p++];
    const size = u();
    const end = p + size;
    if (id === 1) {
      for (let n = u(), i = 0; i < n; i++) {
        if (buf[p++] !== 0x60) throw new Error('type is no function type');
        const params = Array.from({ length: u() }, valtype);
        const results = Array.from({ length: u() }, valtype);
        types.push(`(${params.join(', ')}) -> (${results.join(', ')})`);
      }
    } else if (id === 2) {
      for (let n = u(), i = 0; i < n; i++) {
        const module = name();
        const field = name();
        const kind = KINDS[buf[p++]];
        if (kind === 'func') {
          const type = types[u()];
          funcs.push(type);
          imports.push({ module, name: field, kind, type });
        } else if (kind === 'memory') imports.push({ module, name: field, kind, ...limits() });
        else if (kind === 'table') {
          const element = valtype();
          imports.push({ module, name: field, kind, element, ...limits() });
        } else if (kind === 'global') {
          const type = valtype();
          imports.push({ module, name: field, kind, type, mutable: Boolean(buf[p++]) });
        } else throw new Error(`import kind ${kind}`);
      }
    } else if (id === 3) {
      for (let n = u(), i = 0; i < n; i++) funcs.push(types[u()]);
    } else if (id === 7) {
      for (let n = u(), i = 0; i < n; i++) {
        const field = name();
        const kind = KINDS[buf[p++]];
        const index = u();
        exports.push(kind === 'func' ? { name: field, kind, type: funcs[index] } : { name: field, kind });
      }
    }
    p = end;
  }
  const byName = (a, b) => (a.module ?? '').localeCompare(b.module ?? '') || a.name.localeCompare(b.name);
  return { imports: imports.sort(byName), exports: exports.sort(byName) };
}

export function differences(got, want) {
  const key = (e) => `${e.module ? `${e.module}.` : ''}${e.name}`;
  const out = [];
  for (const side of ['imports', 'exports']) {
    const g = new Map(got[side].map((e) => [key(e), JSON.stringify(e)]));
    const w = new Map(want[side].map((e) => [key(e), JSON.stringify(e)]));
    for (const [k, v] of w) if (!g.has(k)) out.push(`${side}: ${k} is gone (was ${v})`);
    for (const [k, v] of g) if (!w.has(k)) out.push(`${side}: ${k} is new (${v})`);
    for (const [k, v] of g) if (w.has(k) && w.get(k) !== v) out.push(`${side}: ${k} is ${v}, was ${w.get(k)}`);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, ...rest] = process.argv.slice(2);
  if (!file) {
    console.error('usage: check-abi.mjs <module.wasm> [--write <abi.json>] [--expect <abi.json>]');
    process.exit(2);
  }
  const got = abi(readFileSync(file));
  const at = (flag) => (rest.includes(flag) ? rest[rest.indexOf(flag) + 1] : null);
  if (at('--write')) writeFileSync(at('--write'), `${JSON.stringify(got, null, 2)}\n`);
  if (at('--expect')) {
    const diff = differences(got, JSON.parse(readFileSync(at('--expect'), 'utf8')));
    if (diff.length) {
      console.error(`check-abi: FAIL ${file}: its ABI is not ${at('--expect')}:\n  ${diff.join('\n  ')}`);
      process.exit(1);
    }
    console.log(`check-abi: PASS ${file}: ${got.imports.length} imports and ${got.exports.length} exports, as ${at('--expect')}`);
  }
  if (!at('--write') && !at('--expect')) console.log(JSON.stringify(got, null, 2));
}
