import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { auditAdvisories } from '../advisories.mjs';
import { crateLibraries, cratesBelow, cratesIn, cratesNamed, goConcerns, goModules, goPackages, hasNames, mentions, onWasm, registry, rustConcerns, rustPackages } from '../crate-libraries.mjs';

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
  assert.deepEqual(got.components.filter((c) => !c.ecosystem).map((c) => `${c.dep} ${c.version}`), ['libgit2/libgit2 1.9.4', 'sqlite-amalgamation 3.53.2', 'madler/zlib 1.3.2']);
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
  for (const name of ['js-vpod', 'wasi-cargo', 'wasi-uv', 'wasi-pnpm', 'wasi-bat', 'wasi-rustc', 'py-cryptography', 'wasix-websocat']) assert.ok(names.includes(name), name);
  assert.ok(!names.includes('wasi-hf'), 'retired');
  assert.ok(!names.includes('wasi-zig'), 'it only uses a script of wasi-cargo');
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

const names = (list) => list.map((c) => `${c.name} ${c.version}`).sort();

test('crates come from the paths in the wasm and from the notices, by link, by heading, or from a plain list', () => {
  const wasm = '/registry/src/index.crates.io-1949cf8c6b5b557f/serde_json-1.0.150/src/de.rs\0/rustc/vendor/libgit2-sys-0.18.5+1.9.4/src';
  assert.deepEqual(names(cratesNamed({ texts: ['## uv 0.10.2 (a package of the guest)\nSource: https://crates.io/crates/rustls/0.23.40'], binaries: [wasm] })), ['libgit2-sys 0.18.5', 'rustls 0.23.40', 'serde_json 1.0.150']);
  assert.deepEqual(names(cratesNamed({ texts: ['## url 2.5.8 (MIT)\nneeds Tokio 1.41.0'], binaries: [] })), ['url 2.5.8']);
  assert.deepEqual(names(cratesNamed({ texts: ['- Zlib: foldhash 0.2.0, zlib-rs 0.6.4\nTokio 1.41.0'], binaries: [] })), ['foldhash 0.2.0', 'zlib-rs 0.6.4']);
});

test('Go modules come from the headings, and a vulnerability counts when the wasm has one of its functions', () => {
  assert.deepEqual(names(goModules(['## golang.org/x/net v0.55.0 (BSD-3-Clause)\n## Go go1.27.5 (runtime)\n## gopkg.in/yaml.v3 v3.0.1\n## 4d63.com/optional v0.2.0'])), ['4d63.com/optional 0.2.0', 'golang.org/x/net 0.55.0', 'gopkg.in/yaml.v3 3.0.1']);
  const concerns = goConcerns(['golang.org/x/net/html.(*Tokenizer).Next\0gopkg.in/yaml%2ev3.Unmarshal\0']);
  const vuln = (path, symbols, id = 'GO-2026-1') => ({ id, aliases: ['CVE-2026-1001'], affected: [{ ecosystem_specific: { imports: [{ path, symbols }] } }] });
  assert.ok(concerns(vuln('golang.org/x/net/html', ['Parse', 'Tokenizer.Next'])));
  assert.ok(concerns(vuln('gopkg.in/yaml.v3', ['Unmarshal'])));
  assert.ok(concerns(vuln('golang.org/x/net/html')));
  assert.ok(!concerns(vuln('golang.org/x/net/html', ['Parse'])));
  assert.ok(!concerns(vuln('golang.org/x/net/http2')));
  const plain = { id: 'GHSA-aaaa-aaaa-aaaa', aliases: ['CVE-2026-1001'], affected: [] };
  assert.ok(concerns(plain));
  assert.ok(!concerns(plain, [vuln('golang.org/x/net/html', ['Parse'])]), "Go's own record knows better");
});

test('rustc names no crates, so its dependency tree says what it may have', async () => {
  const lock = ['name = "rustc-main"\nversion = "0.0.0"\ndependencies = [\n "url 2.5.8",\n "a",\n]', 'name = "a"\nversion = "1.0.0"\nsource = "registry"\ndependencies = [\n "a",\n]', 'name = "url"\nversion = "2.5.8"\nsource = "registry"', 'name = "url"\nversion = "2.5.9"\nsource = "registry"', 'name = "rustdoc-only"\nversion = "1.0.0"\nsource = "registry"'].map((p) => `[[package]]\n${p}\n`).join('\n');
  assert.deepEqual(names(cratesBelow(lock, 'rustc-main')), ['a 1.0.0', 'url 2.5.8']);
  assert.throws(() => cratesBelow(lock, 'gone'), /has no gone/);
  let asked;
  const got = await crateLibraries([{ owner: 'wasi-rustc', name: 'r', version: '1.98.1-12' }], { crates, trees: { 'wasi-rustc': { lock: 'https://x/{version}/Cargo.lock', root: 'rustc-main' } } }, { ...net({ 'wasi-rustc': { texts: [''], binaries: [''] } }), text: async (url) => { asked = url; return lock; } });
  assert.equal(asked, 'https://x/1.98.1/Cargo.lock');
  const audit = await auditAdvisories(got.components, { config: { ecosystems: {}, none: {}, components: {} }, patched: () => new Set(), net: { batch: async (q) => q.map((x) => (x.package.name === 'url' ? ['RUSTSEC-1'] : [])), vuln: async () => ({ id: 'RUSTSEC-1', affected: [{ package: { name: 'url' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '2.5.9' }] }] }] }), debian: async () => ({}) } });
  assert.deepEqual(audit.security, [{ name: 'wasi-rustc (url)', problem: '2.5.8 has RUSTSEC-1 (fixed in 2.5.9), by its dependency tree; the build may not have it' }]);
});

test('an advisory for other processors is no finding, a package that names no crates is not checked, and our own lock files are read elsewhere', async () => {
  const on = (arch) => ({ affected: [{ ecosystem_specific: { affects: { arch } } }] });
  assert.deepEqual([onWasm(on(['x86_64'])), onWasm(on(['wasm32'])), onWasm(on([])), onWasm({ affected: [{}] })], [false, true, true, true]);
  assert.match((await ask({ texts: [''], binaries: [''] })).unchecked[0].problem, /names its crates/);
  const locked = await crateLibraries([{ ...one[0], locked: true }], { crates }, net({ 'wasi-cargo': { texts: ['## url 2.5.8 (MIT)'], binaries: [''] } }));
  assert.deepEqual([locked.components, locked.unchecked], [[], []]);
  assert.deepEqual(rustPackages(root).filter((p) => p.locked).map((p) => p.owner), ['wasi-dig', 'wasix-websocat']);
  const go = goPackages(root).map((p) => p.owner);
  for (const name of ['wasi-gh', 'wasi-buf', 'wasi-fastly', 'wasi-ntfy', 'wasi-html-to-markdown']) assert.ok(go.includes(name), name);
});

test("the version in the wasm wins over the crate's own: cargo compiles SQLite 3.55.0 into libsqlite3-sys 0.38.1", async () => {
  const got = await ask({ texts: ['- SQLite 3.55.0 (built by libsqlite3-sys 0.38.1)'], binaries: ['SQLite format 3\0Some3.55.0\0\0d\n\0 \x001.0\0MALLOC_SOFT_LIMIT=1024\x001.4\0[inflate_table]'] });
  assert.deepEqual(got.components.filter((c) => !c.ecosystem).map((c) => `${c.dep} ${c.version}`), ['sqlite-amalgamation 3.55.0', 'madler/zlib 1.4']);
});

test("Go's own copy of a module doesn't count for the module, nor do the functions of Go's library", () => {
  const vuln = { id: 'GO-2026-7052', affected: [
    { package: { name: 'stdlib' }, ecosystem_specific: { imports: [{ path: 'net/http', symbols: ['Server.Serve'] }] } },
    { package: { name: 'golang.org/x/net' }, ecosystem_specific: { imports: [{ path: 'golang.org/x/net/idna', symbols: ['ToASCII'] }] } }] };
  const at = (wasm) => goConcerns([wasm], 'golang.org/x/net')(vuln);
  assert.ok(!at('net/http.(*Server).Serve\0vendor/golang.org/x/net/idna.ToASCII\0'));
  assert.ok(at('vendor/golang.org/x/net/idna.ToASCII\0golang.org/x/net/idna.ToASCII\0'));
});

const wasm = (names, body = '') => `\0asm\x01\0\0\0\x01\x01\x60${names ? `\0${String.fromCharCode(5 + body.length)}\x04name${body}` : ''}`;

test('a crate that is compiled but not linked: an advisory that lists functions counts only if the wasm has any function of that crate', () => {
  assert.deepEqual([hasNames(wasm(true)), hasNames(wasm(false)), hasNames('other')], [true, false, false]);
  const heapless = { affected: [{ ecosystem_specific: { affects: { functions: ['heapless::spsc::Spsc::peek'] } } }] };
  const plain = { affected: [{ ecosystem_specific: { affects: { functions: [] } } }] };
  assert.ok(!rustConcerns([wasm(true, 'faster_hex::encode')])(heapless));
  assert.ok(rustConcerns([wasm(true, 'heapless::Vec::new')])(heapless));
  assert.ok(rustConcerns([wasm(false)])(heapless), 'without function names nobody can tell');
  assert.ok(rustConcerns([wasm(true, 'faster_hex::encode')])(plain), 'nor when the advisory lists none');
});

test("libsqlite3-sys: a CVE of SQLite is up to the SQLite that is in the wasm, and the crate's own problem stays", async () => {
  const repo = 'https://github.com/sqlite/sqlite';
  const records = {
    'RUSTSEC-1': { id: 'RUSTSEC-1', aliases: ['CVE-2026-1001'], affected: [{ package: { name: 'libsqlite3-sys' }, ranges: [] }] },
    'RUSTSEC-2': { id: 'RUSTSEC-2', affected: [{ package: { name: 'libsqlite3-sys' }, ranges: [] }] },
    'CVE-2026-1001': { id: 'CVE-2026-1001', affected: [{ ranges: [{ type: 'GIT', repo, events: [], database_specific: { extracted_events: [{ range: [{ introduced: '3.7.0' }, { fixed: '3.54.0' }] }] } }] }] },
  };
  const run = (version) => auditAdvisories([{ owner: 'c', dep: 'libsqlite3-sys', version: '0.38.1', ecosystem: 'crates.io', library: { dep: 'sqlite-amalgamation', version } }], {
    config: { ecosystems: {}, none: {}, components: { 'sqlite-amalgamation': { osv: { [repo]: ['1', 'CVE-1'] } } } }, patched: () => new Set(),
    net: { batch: async (q) => q.map((x) => (x.package.name === 'libsqlite3-sys' ? ['RUSTSEC-1', 'RUSTSEC-2'] : [])), vuln: async (id) => records[id] ?? null, debian: async () => ({}) },
  });
  assert.match((await run('3.55.0')).unfixed[0].problem, /^0\.38\.1 has RUSTSEC-2 \(/);
  assert.match((await run('3.53.2')).unfixed[0].problem, /^0\.38\.1 has CVE-2026-1001, RUSTSEC-2 \(/);
});

test('when the wasm and the crate name different versions of a library, it is not checked', async () => {
  const got = await ask({ texts: [''], binaries: ['x/libgit2-sys-0.18.5+1.9.4/libgit2/src\0libgit2 1.9.8\0'] });
  assert.ok(got.unchecked.some((u) => u.name === 'wasi-cargo (libgit2/libgit2)' && u.problem === 'not checked: the wasm and its crate name different versions: 1.9.8 or 1.9.4'));
  assert.deepEqual(got.components.filter((c) => c.dep === 'libgit2/libgit2'), []);
});

test('the package reader works on its own, as the guest images call it', async (t) => {
  t.mock.method(registry, 'open', async (pkg, work) => work('', [pkg.name]));
  const { pack } = registry;
  assert.deepEqual(await pack({ name: 'a.txt' }), { texts: [], binaries: [] });
});
