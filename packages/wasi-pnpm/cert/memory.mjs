import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tarball } from '../test/fixtures/registry.mjs';

const REGISTRY = 'http://registry.test/';
const PAGE = 65536;
const recipe = readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8');
const mib = /^\s+initial-memory:\s*(\d+)MiB\s*$/m.exec(recipe);
const tgz = tarball({ 'package.json': JSON.stringify({ name: 'tiny', version: '1.0.0', main: 'index.js' }), 'index.js': 'module.exports = 1;\n' });
const TINY = { tgz: tgz.toString('base64'), integrity: `sha512-${createHash('sha512').update(tgz).digest('base64')}` };
const registry = {
  toString: () => `(req) => {
    const TINY = ${JSON.stringify(TINY)};
    const BASE = ${JSON.stringify(REGISTRY)};
    const u = new URL(req.url);
    if (u.host !== 'registry.test') return { status: 502, body: 'unreachable' };
    if (u.pathname === '/tiny/-/tiny-1.0.0.tgz') return { headers: [['content-type', 'application/octet-stream']], body: Uint8Array.from(atob(TINY.tgz), (c) => c.charCodeAt(0)) };
    if (u.pathname === '/tiny') return { headers: [['content-type', 'application/json']], body: JSON.stringify({ name: 'tiny', 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { name: 'tiny', version: '1.0.0', main: 'index.js', dist: { tarball: BASE + 'tiny/-/tiny-1.0.0.tgz', integrity: TINY.integrity } } } }) };
    return { status: 404, headers: [['content-type', 'application/json']], body: '{"error":"not found"}' };
  }`,
};

const leb = (b, at) => {
  let v = 0;
  let s = 0;
  let x;
  do {
    x = b[at++];
    v += (x & 127) * 2 ** s;
    s += 7;
  } while (x & 128);
  return [v, at];
};
const name = (b, at) => {
  const [n, p] = leb(b, at);
  return [b.toString('utf8', p, p + n), p + n];
};

function sections(bytes) {
  const out = new Map();
  for (let at = 8; at < bytes.length;) {
    const [size, body] = leb(bytes, at + 1);
    out.set(bytes[at], { body, end: body + size });
    at = body + size;
  }
  return out;
}

function imports(bytes, section) {
  let [count, p] = leb(bytes, section.body);
  let functions = 0;
  let memory;
  for (; count > 0; count--) {
    let module;
    let field;
    [module, p] = name(bytes, p);
    [field, p] = name(bytes, p);
    const kind = bytes[p++];
    if (kind === 0) {
      [, p] = leb(bytes, p);
      functions++;
    } else if (kind === 1) {
      p++;
      const flags = bytes[p++];
      [, p] = leb(bytes, p);
      if (flags & 1) [, p] = leb(bytes, p);
    } else if (kind === 2) {
      const flags = bytes[p++];
      let min;
      let max;
      [min, p] = leb(bytes, p);
      if (flags & 1) [max, p] = leb(bytes, p);
      memory = { module, field, flags, min, max };
    } else if (kind === 3) {
      p += 2;
    } else {
      throw new Error(`import kind ${kind}`);
    }
  }
  return { functions, memory };
}

function functionNames(names) {
  const out = new Map();
  for (let at = 0; at < names.length;) {
    const [size, body] = leb(names, at + 1);
    if (names[at] === 1) {
      let [count, p] = leb(names, body);
      for (; count > 0; count--) {
        let index;
        let n;
        [index, p] = leb(names, p);
        [n, p] = name(names, p);
        out.set(n, index);
      }
    }
    at = body + size;
  }
  return out;
}

function bodies(bytes, section) {
  let [count, p] = leb(bytes, section.body);
  const out = [];
  for (; count > 0; count--) {
    const [size, body] = leb(bytes, p);
    out.push(bytes.subarray(body, body + size));
    p = body + size;
  }
  return out;
}

const contains = (body, seq) => {
  for (let i = 0; i + seq.length <= body.length; i++) if (seq.every((x, j) => body[i + j] === x)) return true;
  return false;
};

export default async function (ctx) {
  const { run, write, read, assert, addUser, serve, readBytes } = ctx;
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  assert.ok(mib, 'recipe.yaml has wasm.initial-memory in MiB');
  const pages = (Number(mib[1]) * 1024 * 1024) / PAGE;
  assert.equal(pages, 5120, `recipe.yaml's wasm.initial-memory is 320 MiB, 5120 pages (${mib[1]} MiB)`);

  const bytes = await readBytes('/node_modules/@ai-ecoverse/wasi-pnpm/bin/pnpm.wasm');
  const names = await readBytes('/node_modules/@ai-ecoverse/wasi-pnpm/bin/pnpm.wasm.names');
  assert.ok(bytes?.length > 1_000_000 && names?.length > 1_000_000, 'bin/pnpm.wasm and bin/pnpm.wasm.names are installed');
  const all = sections(bytes);
  const { functions, memory } = imports(bytes, all.get(2));
  assert.equal(memory?.module, 'env', `pnpm.wasm imports its memory from env: ${JSON.stringify(memory)}`);
  assert.equal(memory?.field, 'memory', `pnpm.wasm imports env.memory: ${JSON.stringify(memory)}`);
  assert.equal(memory?.min, pages, `#1287 pnpm.wasm's memory import starts at ${pages} pages, recipe.yaml's wasm.initial-memory (12.9.1-16: 4096): ${JSON.stringify(memory)}`);
  assert.equal(memory.flags & 2, 2, `pnpm.wasm's memory is shared: flags ${memory.flags}`);

  const index = functionNames(names);
  const code = bodies(bytes, all.get(10));
  for (const fn of ['__rust_alloc', '__rust_realloc', '__rust_alloc_zeroed']) {
    const symbol = [...index.keys()].find((n) => new RegExp(`___rustc\\d+_${fn}$`).test(n));
    assert.ok(symbol, `pnpm.wasm.names names ${fn}`);
    const body = code[index.get(symbol) - functions];
    assert.ok(body?.length > 0, `${fn} has a body in pnpm.wasm`);
    assert.ok(contains(body, [0x3f, 0x00]), `#1127 0009: ${fn} reads memory.size (12.9.1-15: no)`);
    assert.ok(contains(body, [0x41, 0x00, 0x40, 0x00]), `#1127 0009: ${fn} refreshes its view with memory.grow(0) (12.9.1-15: no)`);
  }

  await serve(registry);
  await addUser({ name: 'bob' });
  await write('/home/bob/peak/package.json', JSON.stringify({ name: 'peak', version: '1.0.0', private: true, dependencies: { tiny: '1.0.0' } }));
  await run(['chown', '-R', 'bob', '/home/bob/peak'], { cwd: '/' });
  const r = await run(['bash', '-c', `pnpm install --registry ${REGISTRY} && shopt -s nullglob && for f in /tmp/pnpm-peak.*; do read -r v < "$f"; echo "$v"; done`], { cwd: '/home/bob/peak', user: 'bob', env: { PNPM_SLICC_PEAK_FILE: '/tmp/pnpm-peak' } });
  assert.equal(r.status, 0, `install with PNPM_SLICC_PEAK_FILE: ${out(r)}`);
  const peaks = r.stdout.trim().split('\n').filter((l) => /^\d+$/.test(l)).map(Number);
  assert.ok(peaks.length > 0, `the host wrote PNPM_SLICC_PEAK_FILE's per-thread peaks: ${out(r)}`);
  assert.ok(peaks.every((p) => p === pages * PAGE), `a small install never grows pnpm's memory past its ${pages} initial pages: ${peaks.join(' ')}`);
  assert.equal(await read('/home/bob/peak/node_modules/tiny/index.js'), 'module.exports = 1;\n', 'tiny is installed');
  console.log(`memory: env.memory ${memory.min} pages, flags ${memory.flags}; thread peaks ${[...new Set(peaks)].join(' ') || 'none'} over ${peaks.length} threads`);
}
