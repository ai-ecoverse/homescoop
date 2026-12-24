import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { auditAdvisories } from '../advisories.mjs';
import { crateLibraries, cratesIn, mentions, rustPackages } from '../crate-libraries.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { crates, unseen } = JSON.parse(readFileSync(new URL('../advisory-sources.json', import.meta.url), 'utf8'));
const CARGO = 'x/libgit2-sys-0.18.5+1.9.4/libgit2/src\0libgit2 1.9.4\0SQLite format 3\0libsqlite3-sys-0.38.1/src/error.rs\0\x0dinflate_table\x05\0' + '1.3.2\0';
const TAGS = { 'https://github.com/libgit2/libgit2': ['v1.9.4', 'v1.9.8', 'v2.0.0-rc.1', 'v1.9.5'], 'https://github.com/sqlite/sqlite': ['version-3.53.2', 'version-3.55.0', 'release'], 'https://github.com/madler/zlib': ['v1.3.2', 'v1.4'] };
const net = (packs) => ({ pack: async ({ owner }) => packs[owner] ?? Promise.reject(new Error('registry.npmjs.org answered 503')), header: async (name, version) => ({ 'libsqlite3-sys 0.38.1': '3.53.2' })[`${name} ${version}`], tags: async (repo) => TAGS[repo] ?? [] });
const one = [{ owner: 'wasi-cargo', name: '@ai-ecoverse/wasi-cargo', version: '0.99.0-7' }];
const ask = (pack, more = {}) => crateLibraries(one, { crates, ...more }, net({ 'wasi-cargo': pack }));

test('cargo 0.99.0: libgit2, SQLite and zlib come out of the wasm, with the versions upstream has after ours', async () => {
  const got = await ask({ texts: ['It contains no C zlib. libgit2 1.9.4 (via libgit2-sys 0.18.5)'], binaries: [CARGO] });
  assert.deepEqual(got.unchecked, []);
  assert.deepEqual(got.components.map((c) => `${c.dep} ${c.version} ${c.ecosystem ?? ''}`.trim()), ['libgit2/libgit2 1.9.4', 'libgit2-sys 0.18.5 crates.io', 'sqlite-amalgamation 3.53.2', 'libsqlite3-sys 0.38.1 crates.io', 'madler/zlib 1.3.2']);
  assert.deepEqual(got.later.get('["libgit2/libgit2","1.9.4"]'), ['1.9.5', '1.9.8']);
  assert.deepEqual(got.later.get('["sqlite-amalgamation","3.53.2"]'), ['3.55.0']);
});

test('what is in the wasm but in no text, a new crate with C code, and a package that cannot be read are said', async () => {
  assert.deepEqual((await ask({ texts: ['## serde 1.0.0'], binaries: ['\0SQLite format 3\0'] })).unchecked, [{ name: 'wasi-cargo (sqlite-amalgamation)', problem: 'not checked: it is in the wasm, but nothing says which version' }]);
  assert.match((await ask({ texts: ['## lzma-sys 0.1.20 (MIT)'], binaries: [''] })).unchecked[0].problem, /^not checked: lzma-sys 0\.1\.20: .*"crates"/);
  assert.match((await ask(undefined)).unchecked[0].problem, /^not checked: the C code in its crates: registry\.npmjs\.org answered 503/);
  assert.match((await ask({ texts: ['## ring 0.17.14 (ISC)\n## tree-sitter 0.27.2 (MIT)'], binaries: [''] })).unchecked[0].problem, /ring 0\.17\.14, tree-sitter 0\.27\.2 has no version of its own/);
  assert.deepEqual((await crateLibraries([], { crates, unseen: { a: 'no names' } })).unchecked, [{ name: 'a', problem: 'not checked: no names' }]);
});

test('uv has zstd in one crate and names it in its notices; the wasm wins over a text that is out of date', () => {
  const uv = cratesIn({ texts: ['## zstd-sys 2.1.0+zstd.1.5.7 (BSD-3-Clause)\n## dirs-sys 0.5.0 (MIT)'], binaries: ['Frame requires too much memory'] }, crates);
  assert.deepEqual([uv.found, uv.unknown], [[{ name: 'zstd-sys', crate: '2.1.0+zstd.1.5.7', library: '1.5.7' }], []]);
  const stale = cratesIn({ texts: ['libgit2-sys 0.18.4'], binaries: [CARGO] }, crates);
  assert.deepEqual(stale.found.filter((f) => f.name === 'libgit2-sys').map((f) => f.crate), ['0.18.5+1.9.4']);
  assert.deepEqual(cratesIn({ texts: [''], binaries: ['zlib_rs::inflate::inflate_table '] }, crates).found, [], "zlib-rs isn't zlib");
});

test('a long run of letters in a big wasm does not stall the search', () => {
  const start = Date.now();
  assert.deepEqual(mentions('a_b-'.repeat(5e6)), []);
  assert.ok(Date.now() - start < 20000);
});

test('the Rust packages are found by their build, and each entry says how to read it', () => {
  const names = rustPackages(root).map((p) => p.owner);
  for (const name of ['wasi-cargo', 'wasi-uv', 'wasi-pnpm', 'wasi-bat', 'wasi-rustc', 'py-cryptography', 'wasix-websocat']) assert.ok(names.includes(name), name);
  assert.ok(!names.includes('wasi-hf'), 'retired');
  for (const [name, c] of Object.entries(crates)) {
    if (c.none || c.unversioned) continue;
    assert.ok(c.library && c.mark && /^https:/.test(c.tags), name);
    for (const r of [c.mark, c.version, c.tag, c.header?.pattern].filter(Boolean)) new RegExp(r, 'm');
  }
  for (const reason of Object.values(unseen)) assert.ok(reason.length > 20);
});

test('an accepted advisory that matches nothing is reported, also with a misspelled name, but not when the package could not be read', async () => {
  const entry = (component, version) => ({ package: 'wasi-uv', component, version, advisories: ['CVE-2026-1001'], reason: '' });
  const run = (unread) => auditAdvisories([{ owner: 'wasi-uv', dep: 'zstd-sys', version: '2.1.2', ecosystem: 'crates.io' }], {
    config: { ecosystems: {}, none: {}, components: {} }, patched: () => new Set(), accepted: [entry('zstd-sis', '2.1.2'), entry('zstd-sys', '2.1.0')], unread,
    net: { batch: async (q) => q.map(() => []), vuln: async () => null, debian: async () => ({}) },
  });
  assert.deepEqual((await run()).stale.map((f) => f.name), ['wasi-uv (zstd-sis 2.1.2)', 'wasi-uv (zstd-sys 2.1.0)']);
  assert.deepEqual((await run((await ask(undefined, {})).unread)).stale.length, 2);
  assert.deepEqual((await run(new Set(['wasi-uv']))).stale, []);
  assert.deepEqual([...(await ask(undefined)).unread], ['wasi-cargo']);
});
