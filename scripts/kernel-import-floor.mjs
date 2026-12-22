#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare, parseVersion, satisfies } from './cert-kernel-floor.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TABLE = 'scripts/kernel-import-floors.json';
const MAGIC = 0x6d736100;
const KEYS = 'kernel,module,name,why';
const KERNEL_MODE = 'kernel';
const KINDS = ['function', 'table', 'memory', 'global', 'tag'];
export const EXCEPTION = 'belowImportFloor';
export const RECIPE = /^[a-z0-9][a-z0-9._-]*$/;
const CERT_KERNEL = /^@ai-ecoverse\/slicc-kernel@(.+)$/;

export function parseTable(text) {
  const list = JSON.parse(text);
  if (!Array.isArray(list) || !list.length) throw new Error(`${TABLE} must be a non-empty JSON array`);
  const seen = new Set();
  return list.map((e, i) => {
    const at = `${TABLE}[${i}]`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Error(`${at} is not an object`);
    const { mode, ...rest } = e;
    const keys = Object.keys(rest).sort().join(',');
    if (keys !== KEYS) throw new Error(`${at} has the keys ${keys}, not ${KEYS}`);
    if (mode !== undefined && mode !== KERNEL_MODE) throw new Error(`${at}.mode is ${JSON.stringify(mode)}, not ${JSON.stringify(KERNEL_MODE)}`);
    for (const k of ['module', 'name', 'why']) {
      if (typeof e[k] !== 'string' || !e[k].trim()) throw new Error(`${at}.${k} must be a non-empty string`);
    }
    const v = parseVersion(e.kernel);
    if (!v || v.pre.length || e.kernel !== v.tuple.join('.')) throw new Error(`${at}.kernel ${JSON.stringify(e.kernel)} is not a release version like 1.195.29`);
    const key = `${e.module}.${e.name}`;
    if (seen.has(key)) throw new Error(`${at}: ${key} is listed twice`);
    seen.add(key);
    return { module: e.module, name: e.name, kernel: e.kernel, why: e.why, ...(mode ? { mode } : {}) };
  });
}

export function loadTable(dir = root) {
  return parseTable(readFileSync(join(dir, TABLE), 'utf8'));
}

export function wasmKind(head) {
  if (head.length < 8 || head.readUInt32LE(0) !== MAGIC) return null;
  return head.readUInt32LE(4) === 1 ? 'module' : 'other';
}

export function wasmImports(buf) {
  if (wasmKind(buf) !== 'module') throw new Error('not a core wasm module (binary version 1)');
  let p = 8;
  const byte = () => {
    if (p >= buf.length) throw new Error(`truncated at byte ${p}`);
    return buf[p++];
  };
  const leb = () => {
    let r = 0;
    let s = 0;
    let b;
    do {
      if (s > 63) throw new Error(`LEB128 too long at byte ${p}`);
      b = byte();
      r += (b & 0x7f) * 2 ** s;
      s += 7;
    } while (b & 0x80);
    return r;
  };
  const str = () => {
    const n = leb();
    if (p + n > buf.length) throw new Error(`a name runs past the end at byte ${p}`);
    const s = buf.toString('utf8', p, p + n);
    p += n;
    return s;
  };
  const type = () => {
    const t = byte();
    if (t === 0x63 || t === 0x64) leb();
  };
  const limits = () => {
    const flags = byte();
    leb();
    if (flags & 1) leb();
    if (flags & 8) leb();
  };
  while (p < buf.length) {
    const id = byte();
    const size = leb();
    const end = p + size;
    if (end > buf.length) throw new Error(`section ${id} runs past the end of the file`);
    if (id !== 2) {
      p = end;
      continue;
    }
    const out = [];
    for (let n = leb(); n > 0; n--) {
      const module = str();
      const name = str();
      const kind = byte();
      if (kind === 0) leb();
      else if (kind === 1) {
        type();
        limits();
      } else if (kind === 2) limits();
      else if (kind === 3) {
        type();
        byte();
      } else if (kind === 4) {
        byte();
        leb();
      } else throw new Error(`import ${module}.${name} has an unknown kind ${kind}`);
      out.push({ module, name, kind: KINDS[kind] });
    }
    if (p !== end) throw new Error(`the import section is ${size} bytes, its entries ${size - (end - p)}`);
    return out;
  }
  return [];
}

function partial(text) {
  const full = parseVersion(text);
  if (full) return full;
  const m = /^v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(text);
  if (!m) return null;
  const parts = [m[1], m[2], m[3]];
  const cut = parts.findIndex((p) => p === undefined || !/^\d+$/.test(p));
  return { tuple: parts.map((p, i) => (cut === -1 || i < cut ? +p : 0)), pre: [] };
}

const joined = (range) => range.trim().replace(/(\^|~|>=|<=|>|<|=)\s+/g, '$1');

function lowerBound(alt, range) {
  let low = null;
  const tokens = joined(alt).split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const c = tokens[i];
    if (c === '*' || c === 'x' || c === 'X') continue;
    if (c === '-') {
      i++;
      continue;
    }
    const m = /^(\^|~|>=|<=|>|<|=)?(.+)$/.exec(c);
    if (m[1] === '<' || m[1] === '<=') continue;
    const v = partial(m[2]);
    if (!v) throw new Error(`${JSON.stringify(range)} is not a range this check reads (${JSON.stringify(c)}); write ">=<version>"`);
    if (!low || compare(v, low) > 0) low = v;
  }
  return low;
}

export function admitsBelow(range, floor) {
  const f = parseVersion(floor);
  if (!f) throw new Error(`floor ${JSON.stringify(floor)} is not a version`);
  if (typeof range !== 'string' || !range.trim()) return true;
  return range.split('||').some((alt) => {
    const low = lowerBound(alt, range);
    return !low || compare(low, f) < 0;
  });
}

function rangeProblem(range, floor) {
  if (range === undefined || range === null) return { text: 'package.json has no engines.slicc-kernel' };
  if (typeof range !== 'string') return { text: `package.json engines.slicc-kernel is ${JSON.stringify(range)}, not a range` };
  try {
    return admitsBelow(range, floor) ? { below: true, text: `package.json engines.slicc-kernel ${JSON.stringify(range)} admits kernels below ${floor}` } : null;
  } catch (err) {
    return { text: `package.json engines.slicc-kernel: ${err.message}` };
  }
}

export const listed = (files) => (files.length > 3 ? `${files.slice(0, 3).join(', ')} and ${files.length - 3} more` : files.join(', '));

export function loadCert(manifest, dir = root) {
  const recipe = manifest?.homescoop?.recipe;
  if (typeof recipe !== 'string' || !RECIPE.test(recipe)) return null;
  const file = `packages/${recipe}/cert/meta.json`;
  if (!existsSync(join(dir, file))) return null;
  let meta;
  try {
    meta = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch (err) {
    throw new Error(`${file} is not readable JSON: ${err.message.split('\n')[0]}`);
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new Error(`${file} is not a JSON object`);
  return { file, meta };
}

function exceptionsOf(cert) {
  const list = cert?.meta[EXCEPTION];
  if (list === undefined) return { reasons: new Map(), problems: [] };
  if (!list || typeof list !== 'object' || Array.isArray(list) || !Object.keys(list).length) {
    return { reasons: new Map(), problems: [`${cert.file}: ${EXCEPTION} is not an object of "<module>.<name>": "<reason>"`] };
  }
  const reasons = new Map(Object.entries(list).filter(([, why]) => typeof why === 'string' && why.trim()));
  const problems = Object.keys(list).filter((key) => !reasons.has(key)).map((key) => `${cert.file}: ${EXCEPTION} lists ${key} without a reason`);
  return { reasons, problems };
}

export function legsBelow(meta, range, floor) {
  const runs = (e) => e.specs === true || [e.specs, e.ci].some((l) => Array.isArray(l) && l.length > 0);
  return (Array.isArray(meta.extra_kernels) ? meta.extra_kernels : [])
    .filter((e) => e && typeof e === 'object' && runs(e))
    .map((e) => CERT_KERNEL.exec(e.kernel)?.[1])
    .filter((v, i, all) => parseVersion(v) && all.indexOf(v) === i && compare(v, floor) < 0 && satisfies(v, joined(range)));
}

export function check({ manifest, modules, table, cert = null }) {
  const range = manifest?.engines?.['slicc-kernel'];
  const read = modules.filter((m) => m.imports);
  const problems = modules.filter((m) => m.error).map((m) => `${m.file}: has the wasm magic, but its import section can't be read (${m.error}), so the kernel imports it needs are unknown`);
  const declared = exceptionsOf(cert);
  problems.push(...declared.problems);
  const needs = [];
  for (const entry of table.filter((e) => e.mode !== KERNEL_MODE)) {
    const key = `${entry.module}.${entry.name}`;
    const files = read.filter((m) => m.imports.some((i) => i.module === entry.module && i.name === entry.name)).map((m) => m.file);
    if (!files.length) continue;
    const need = { entry, files };
    needs.push(need);
    const bad = rangeProblem(range, entry.kernel);
    if (!bad) continue;
    const imports = `${listed(files)} import${files.length > 1 ? '' : 's'} ${key}`;
    const why = declared.reasons.get(key);
    declared.reasons.delete(key);
    if (!bad.below || why === undefined) {
      problems.push(`${imports} (${entry.why}), but ${bad.text}: declare "engines": { "slicc-kernel": ">=${entry.kernel}" } or a later floor`);
      continue;
    }
    const legs = legsBelow(cert.meta, range, entry.kernel);
    if (legs.length) need.below = { why, legs };
    else problems.push(`${imports}, and ${cert.file} ${EXCEPTION} keeps the package below ${entry.kernel}, but no extra_kernels entry runs specs or ci on a kernel below ${entry.kernel} that engines.slicc-kernel ${JSON.stringify(range)} admits: add one`);
  }
  for (const key of declared.reasons.keys()) {
    problems.push(`${cert.file}: ${EXCEPTION} lists ${key}, but no wasm module here imports it with a floor in ${TABLE} above engines.slicc-kernel ${JSON.stringify(range)}: drop it`);
  }
  return { needs, problems, read: read.length, other: modules.filter((m) => m.other).length, range };
}

export function verdictLines(label, result) {
  const { needs, problems, read, other, range } = result;
  if (problems.length) return [...problems.map((p) => `  - ${p}`), `kernel-import-floor: FAIL ${label}: ${problems.length} problem${problems.length === 1 ? '' : 's'}`];
  const extra = other ? `, ${other} non-module wasm binar${other === 1 ? 'y' : 'ies'} skipped` : '';
  if (!needs.length) return [`kernel-import-floor: PASS ${label}: ${read} wasm module(s)${extra}, none imports a pair in ${TABLE}`];
  const what = needs.map((n) => `${n.files.length} import ${n.entry.module}.${n.entry.name} (floor ${n.entry.kernel})`).join(', ');
  const below = needs.filter((n) => n.below);
  const names = below.map((n) => `${n.entry.module}.${n.entry.name}`);
  const older = below.length ? `admits older kernels, as cert/meta.json ${EXCEPTION} allows for ${names.join(', ')}` : 'admits no older kernel';
  return [
    ...below.map((n, i) => `kernel-import-floor: below the floor: ${names[i]} (${n.entry.kernel}), certified on slicc-kernel ${n.below.legs.join(', ')}: ${n.below.why}`),
    `kernel-import-floor: PASS ${label}: of ${read} wasm module(s)${extra}, ${what}; engines.slicc-kernel ${JSON.stringify(range)} ${older}`,
  ];
}

function head(file) {
  const buf = Buffer.alloc(8);
  const fd = openSync(file, 'r');
  try {
    return buf.subarray(0, readSync(fd, buf, 0, 8, 0));
  } finally {
    closeSync(fd);
  }
}

export function scan(dir) {
  const modules = [];
  const walk = (d) => {
    for (const e of readdirSync(d).sort()) {
      const p = join(d, e);
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p);
      else if (st.isFile() && st.size >= 8) {
        const kind = wasmKind(head(p));
        if (!kind) continue;
        const file = relative(dir, p);
        if (kind === 'other') {
          modules.push({ file, other: true });
          continue;
        }
        try {
          modules.push({ file, imports: wasmImports(readFileSync(p)) });
        } catch (err) {
          modules.push({ file, error: err.message });
        }
      }
    }
  };
  walk(dir);
  return modules;
}

export function openPackage(target) {
  const pkg = resolve(target);
  if (lstatSync(pkg).isDirectory()) return { pkg, close: () => {} };
  const work = mkdtempSync(join(tmpdir(), 'kernel-import-floor-'));
  const close = () => rmSync(work, { recursive: true, force: true });
  try {
    execFileSync('tar', ['-xzf', pkg, '-C', work]);
    if (!existsSync(join(work, 'package'))) throw new Error(`${target} has no package/ directory`);
  } catch (err) {
    close();
    throw err;
  }
  return { pkg: join(work, 'package'), close };
}

export function readManifest(pkg, target) {
  const file = join(pkg, 'package.json');
  if (!existsSync(file)) throw new Error(`${target} has no package.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function main(argv, dir = root) {
  const [target, ...rest] = argv;
  if (!target || rest.length) {
    console.error('usage: kernel-import-floor.mjs <package.tgz | package dir>');
    return 2;
  }
  let opened = null;
  let label = target;
  try {
    opened = openPackage(target);
    const { pkg } = opened;
    const manifest = readManifest(pkg, target);
    label = `${manifest.name ?? target}@${manifest.version ?? '?'}`;
    const lines = verdictLines(label, check({ manifest, modules: scan(pkg), table: loadTable(dir), cert: loadCert(manifest, dir) }));
    const ok = lines.at(-1).startsWith('kernel-import-floor: PASS');
    for (const l of lines) (ok || !l.startsWith('  - ') ? console.log : console.error)(l);
    return ok ? 0 : 1;
  } catch (err) {
    console.log(`kernel-import-floor: FAIL ${label}: ${err.message}`);
    return 1;
  } finally {
    opened?.close();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exit(main(process.argv.slice(2)));
}
