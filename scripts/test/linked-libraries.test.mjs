import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditAdvisories, bundled, components } from '../advisories.mjs';
import { NOT_LINKED, links, onlyOld, pinnedPackages, releases, versionThen } from '../linked-libraries.mjs';
import { ISSUE_TITLE, laterThan, linkedIn, partsIn, pins, plan, withLinked, workedOn } from '../renovate-audit.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const renovate = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
const SOURCES = { untracked: [] };

const library = (dep, version, more = '') => `builder: host\n# renovate: datasource=github-releases depName=${dep}\nversion: "${version}"\nsource:\n  url: "https://example.org/${version}.tar.gz"\n${more}`;
const program = (...deps) => `builder: host\nversion: "1.0.0"\nsource:\n  url: "https://example.org/{{version}}.tar.gz"\ndependencies:\n  build:\n${deps.map((d) => `    - "@ai-ecoverse/${d}"\n`).join('')}  host: []\n`;
const mbedtls = (version, tracked) => `sources:\n  mbedtls:\n${tracked ? `    # renovate: datasource=github-releases depName=Mbed-TLS/mbedtls\n    version: "${version}"\n` : ''}    url: "https://example.org/mbedtls-${tracked ? '{{version}}' : version}.tar.bz2"\n`;

function repository(t) {
  const dir = mkdtempSync(join(tmpdir(), 'linked-libraries-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  const put = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const release = (recipe, name, version, text, files = {}) => {
    put(`packages/${recipe}/recipe.yaml`, text);
    put(`packages/${recipe}/package/package.json`, JSON.stringify({ name: `@ai-ecoverse/${name}`, version }));
    for (const [path, body] of Object.entries(files)) put(path, body);
    git('add', '-A');
    git('commit', '-q', '-m', `${name} ${version}`);
  };
  git('init', '-q', '-b', 'main');
  release('libjpeg-turbo', 'wasm-libjpeg-turbo', '3.1.2-4', library('libjpeg-turbo/libjpeg-turbo', '3.1.2'));
  release('libjpeg-turbo', 'wasm-libjpeg-turbo', '3.2.1-1', library('libjpeg-turbo/libjpeg-turbo', '3.2.1'));
  release('freetype', 'wasm-freetype', '2.13.3-4', library('freetype', '2.13.3'));
  release('freetype', 'wasm-freetype', '2.15.0-1', library('freetype', '2.15.0'));
  release('curl', 'wasm-curl', '8.22.0-10', library('curl', '8.22.0', mbedtls('3.6.5', false)));
  release('curl', 'wasm-curl', '8.24.0-1', library('curl', '8.24.0', mbedtls('3.6.8', true)));
  release('bzip2', 'wasm-bzip2', '1.0.8-7', library('bzip2', '1.0.8'));
  release('bzip2', 'wasm-bzip2', '1.0.8-8', library('bzip2', '1.0.8', 'inputs:\n  - "patches/**"\n'), { 'patches/recover.patch': 'CVE-2026-42250\n' });
  put('packages/qpdf/recipe.yaml', program('wasm-libjpeg-turbo@3.1.2-4'));
  put('packages/libheif/recipe.yaml', program('wasm-libjpeg-turbo@3.1.2-4'));
  put('packages/imagemagick/recipe.yaml', program('wasm-libjpeg-turbo@3.1.2-4', 'wasm-freetype@2.13.3-4'));
  put('packages/cmake/recipe.yaml', program('wasm-curl@8.22.0-10'));
  put('packages/file/recipe.yaml', 'builder: host\nversion: "1"\nsources:\n  bzip2:\n    url: "https://registry.npmjs.org/@ai-ecoverse/wasm-bzip2/-/wasm-bzip2-1.0.8-7.tgz"\n');
  put('packages/poppler/recipe.yaml', program('wasm-freetype@2.15.0-1'));
  return { dir, put };
}

const NVD = {
  'x:freetype': { id: 'CVE-2026-95512', before: '2.15.0' },
  'x:mbedtls': { id: 'CVE-2026-73064', before: '3.6.7' },
  'x:bzip2': { id: 'CVE-2026-42250' },
};
const spec = (product, probe) => ({ nvd: { [product]: probe } });
const CONFIG = {
  ecosystems: {},
  none: { 'libjpeg-turbo/libjpeg-turbo': 'none', curl: 'none' },
  components: { freetype: spec('x:freetype', ['2.13.3', 'CVE-2026-95512']), 'Mbed-TLS/mbedtls': spec('x:mbedtls', ['3.6.5', 'CVE-2026-73064']), bzip2: spec('x:bzip2', ['1.0.8', 'CVE-2026-42250']) },
};
const net = {
  batch: async (queries) => queries.map(() => []),
  vuln: async () => null,
  debian: async () => ({}),
  nvd: async (product) => [{ id: NVD[product].id, configurations: [{ nodes: [{ cpeMatch: [{ vulnerable: true, criteria: `cpe:2.3:a:${product}:*:*:*:*:*:*:*:*`, ...(NVD[product].before && { versionEndExcluding: NVD[product].before }) }] }] }] }],
};
const own = (dir) => components(pins(renovate, dir), bundled(dir, []));
const ask = (dir, list, over = {}) => auditAdvisories(list, { config: CONFIG, net, later: laterThan(new Map()), patched: (owner) => (owner === 'bzip2' ? new Set(['CVE-2026-42250']) : new Set()), ...over });

test('a package that links an old release of our own library is asked about under its own name, with what that release was made of', async (t) => {
  const { dir } = repository(t);
  const before = await ask(dir, own(dir));
  assert.deepEqual([before.security, before.unfixed], [[], []], 'NEGATIVE: each library\'s own recipe is up to date, so the audit without the links finds nothing');
  const linked = linkedIn(renovate, SOURCES, dir, { reasons: {} });
  assert.deepEqual([linked.unchecked, linked.findings], [[], []]);
  assert.deepEqual(linked.components.map((c) => `${c.owner} ${c.dep} ${c.version} ${c.via}`), [
    'cmake curl 8.22.0 wasm-curl@8.22.0-10',
    'cmake Mbed-TLS/mbedtls 3.6.5 wasm-curl@8.22.0-10',
    'file bzip2 1.0.8 wasm-bzip2@1.0.8-7',
    'imagemagick libjpeg-turbo/libjpeg-turbo 3.1.2 wasm-libjpeg-turbo@3.1.2-4',
    'imagemagick freetype 2.13.3 wasm-freetype@2.13.3-4',
    'libheif libjpeg-turbo/libjpeg-turbo 3.1.2 wasm-libjpeg-turbo@3.1.2-4',
    'qpdf libjpeg-turbo/libjpeg-turbo 3.1.2 wasm-libjpeg-turbo@3.1.2-4',
  ]);
  const got = await ask(dir, withLinked(own(dir), linked));
  assert.deepEqual(got.security, [
    { name: 'cmake (Mbed-TLS/mbedtls)', problem: '3.6.5 has CVE-2026-73064 (fixed in 3.6.7, we would move to 3.6.8), linked from wasm-curl@8.22.0-10' },
    { name: 'file (bzip2)', problem: '1.0.8 has CVE-2026-42250 (fixed in wasm-bzip2@1.0.8-8), linked from wasm-bzip2@1.0.8-7' },
    { name: 'imagemagick (freetype)', problem: '2.13.3 has CVE-2026-95512 (fixed in 2.15.0), linked from wasm-freetype@2.13.3-4' },
  ]);
  assert.deepEqual(onlyOld(linked.old, got.security), ['wasm-libjpeg-turbo 3.1.2, now 3.2.1 (imagemagick, libheif, qpdf)'], 'the rest is only old, in one line per library');
  assert.deepEqual(workedOn(got.security[2], [{ number: 9, title: 'x', author: { login: 'a' }, files: [{ path: 'packages/imagemagick/recipe.yaml' }] }]), ['#9']);
});

test('an accepted advisory counts for the package it names, and not for another one that links the same release', async (t) => {
  const { dir, put } = repository(t);
  put('packages/poppler/recipe.yaml', program('wasm-freetype@2.13.3-4'));
  const linked = linkedIn(renovate, SOURCES, dir, { reasons: {} });
  const entry = { package: 'poppler', component: 'freetype', version: '2.13.3', advisories: ['CVE-2026-95512'], reason: 'r' };
  const got = await ask(dir, linked.components, { accepted: [entry] });
  assert.deepEqual(got.security.filter((f) => /freetype/.test(f.name)).map((f) => f.name), ['imagemagick (freetype)']);
  assert.deepEqual([got.accepted, got.stale], [1, []]);
});

test('what a package links from the library of today is on the library\'s own line', async (t) => {
  const { dir } = repository(t);
  const linked = linkedIn(renovate, SOURCES, dir, { reasons: {} });
  assert.deepEqual([...linked.sharedBy], [['["freetype","freetype"]', ['poppler']]]);
  const worse = { ...net, nvd: async (product) => (await net.nvd(product)).map((c) => ({ ...c, configurations: [{ nodes: [{ cpeMatch: [{ vulnerable: true, criteria: `cpe:2.3:a:${product}:*:*:*:*:*:*:*:*` }] }] }] })) };
  const got = await ask(dir, withLinked(own(dir), linked), { net: worse });
  assert.equal(got.unfixed.find((f) => f.name === 'freetype (freetype)').problem, '2.15.0 has CVE-2026-95512 (the audit knows no release that fixes it), and so do the packages that link it: poppler');
});

test('a release that the history does not have, or a library without a recipe, is not checked, never clean', async (t) => {
  const { dir, put } = repository(t);
  put('packages/qpdf/recipe.yaml', program('wasm-libjpeg-turbo@3.0.0-1'));
  put('packages/libheif/recipe.yaml', program('wasm-gone@1.0.0-1'));
  const linked = linkedIn(renovate, SOURCES, dir, { reasons: {} });
  assert.deepEqual(linked.unchecked, [
    { name: 'libheif (wasm-gone@1.0.0-1)', problem: 'not checked: no recipe here builds it' },
    { name: 'qpdf (wasm-libjpeg-turbo@3.0.0-1)', problem: 'not checked: no commit on this branch has libjpeg-turbo 3.0.0-1' },
  ]);
  const got = await ask(dir, linked.components, { notChecked: linked.unchecked, accepted: [{ package: 'qpdf', component: 'x', version: '1', advisories: ['CVE-1'], reason: 'r' }] });
  assert.deepEqual([got.unchecked, got.stale], [linked.unchecked, []], 'nothing counts as stale then');
  put('packages/qpdf/recipe.yaml', program('wasm-libjpeg-turbo'));
  assert.throws(() => links(dir, {}), /packages\/qpdf\/recipe\.yaml: no version in - "@ai-ecoverse\/wasm-libjpeg-turbo"/);
});

test('versionThen reads an old recipe without update comments: its own version, or that of the same source', () => {
  const now = library('curl', '8.24.0', mbedtls('3.6.8', true));
  const then = library('curl', '8.22.0', mbedtls('3.6.5', false)).replace(/^# renovate.*\n/m, '');
  assert.equal(versionThen('8.24.0', now, then), '8.22.0');
  assert.equal(versionThen('3.6.8', now, then), '3.6.5');
  assert.equal(versionThen('3.6.8', now, library('curl', '8.22.0')), undefined);
});

test('the issue has the old releases in one list, which alone neither files nor keeps it', () => {
  const old = ['wasm-libjpeg-turbo 3.1.2, now 3.2.1 (libheif, qpdf)', 'wasm-lcms2 2.19.1, now 2.20.0 (imagemagick)'];
  const open = [{ number: 7, title: ISSUE_TITLE }];
  const { body } = plan({ checked: 1, findings: [], security: [{ name: 'cmake (curl)', problem: 'p' }], old }, open, 'RUN');
  assert.match(body, /^## Security fixes we don't ship yet\n\n- \*\*cmake \(curl\)\*\*: p\n\n## Old releases of our own libraries, without a known security fix\n\nwasm-libjpeg-turbo 3\.1\.2, now 3\.2\.1 \(libheif, qpdf\); wasm-lcms2 2\.19\.1, now 2\.20\.0 \(imagemagick\)\n\n/);
  assert.equal(plan({ checked: 1, findings: [], old }, open, 'RUN').action, 'close');
  assert.equal(plan({ checked: 1, findings: [], old }, [], 'RUN').action, 'none');
});

test('every pin of our own packages in a recipe is read, names one of our recipes, and each NOT_LINKED entry still applies', () => {
  const { links: list, stale } = links(root);
  assert.deepEqual(stale, []);
  const known = releases(root);
  assert.deepEqual(list.filter((l) => !known.has(l.name)), []);
  for (const pair of ['qpdf wasm-libjpeg-turbo', 'libheif wasm-libjpeg-turbo', 'imagemagick wasm-freetype', 'cmake wasm-curl', 'wasix-python wasix-openssl']) assert.ok(list.some((l) => `${l.owner} ${l.name}` === pair), pair);
  for (const reason of Object.values(NOT_LINKED)) assert.ok(reason.length > 20, reason);
});

test('the audit checks out the history that the old releases are read from', () => {
  const audit = readFileSync(join(root, '.github/workflows/renovate-audit.yml'), 'utf8').split(/^ {2}report:$/m)[0];
  assert.match(audit, /fetch-depth: 0\n\s+filter: blob:none\n/);
});

test('a package that installs an older one of ours: a finding only for what our latest has fixed, also in what the old one links', async (t) => {
  const { dir, put } = repository(t);
  put('packages/python/recipe.yaml', '');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd: dir });
  const python = (version, freetype) => {
    put('packages/python/recipe.yaml', `${library('python-version', version.split('-')[0])}dependencies:\n  build:\n    - "@ai-ecoverse/wasm-freetype@${freetype}"\n  host: []\n`);
    put('packages/python/package/package.json', JSON.stringify({ name: '@ai-ecoverse/wasix-python', version }));
    git('add', '-A');
    git('commit', '-q', '-m', version);
  };
  python('3.15.0-8', '2.13.3-4');
  python('3.15.3-1', '2.15.0-1');
  const app = (name, deps, recipe = 'builder: host\nversion: "1"\n') => {
    put(`packages/${name}/recipe.yaml`, recipe);
    put(`packages/${name}/package/package.json`, JSON.stringify({ name: `@ai-ecoverse/${name}`, version: '1.0.0-1', dependencies: deps }));
  };
  app('aws', { '@ai-ecoverse/wasix-python': '3.15.0-8' });
  app('fresh', { '@ai-ecoverse/wasix-python': '3.15.3-1', other: '1.0.0' });
  app('gone', { '@ai-ecoverse/wasix-python': '3.15.0-8' }, 'builder: retired\nversion: "1"\n');
  app('replaced', { '@ai-ecoverse/wasix-python': '3.15.0-8' });
  const got = await pinnedPackages({ dir, componentsIn: partsIn(renovate, SOURCES), deprecated: async ({ name }) => name.endsWith('/replaced') });
  assert.deepEqual(got.unchecked, []);
  assert.deepEqual(got.components.map((c) => `${c.owner} ${c.dep} ${c.version} -> ${c.ours.version} ${c.via}`), ['aws python-version 3.15.0 -> 3.15.3 wasix-python@3.15.0-8', 'aws freetype 2.13.3 -> 2.15.0 wasix-python@3.15.0-8']);
  assert.deepEqual(got.old.map((o) => `${o.owner}: ${o.library}`), ['aws: wasix-python 3.15.0-8, now 3.15.3-1']);
  const affects = (before) => ({ configurations: [{ nodes: [{ cpeMatch: [{ vulnerable: true, criteria: 'cpe:2.3:a:x:freetype:*:*:*:*:*:*:*:*', ...(before && { versionEndExcluding: before }) }] }] }] });
  const audit = await auditAdvisories(got.components.filter((c) => c.dep === 'freetype'), { config: { ecosystems: {}, none: {}, components: { freetype: { nvd: { 'x:freetype': ['2.9', 'CVE-2026-1'] } } } }, later: (c) => [c.ours.version], notes: async () => { throw new Error('our own latest is asked about its release notes, not the old one'); }, patched: () => new Set(), net: { batch: async () => [], vuln: async () => null, nvd: async () => [{ id: 'CVE-2026-1', ...affects('2.15.0') }, { id: 'CVE-2026-2', ...affects() }], debian: async () => ({}) } });
  assert.deepEqual([audit.security, audit.unfixed], [[{ name: 'aws (freetype)', problem: '2.13.3 has CVE-2026-1 (fixed in 2.15.0), in the wasix-python@3.15.0-8 it installs' }], []]);
});
