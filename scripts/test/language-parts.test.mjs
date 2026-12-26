import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditAdvisories, network } from '../advisories.mjs';
import { comparePerl, cpanSays, gemsIn, inRange, languageParts, perlVersion, pinnedIn, pythonIn } from '../language-parts.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { languages, bundles } = JSON.parse(readFileSync(new URL('../advisory-sources.json', import.meta.url), 'utf8'));
const net = (t, files, more = {}) => ({
  async open(_, work) {
    const at = mkdtempSync(join(tmpdir(), 'language-parts-'));
    t.after(() => rmSync(at, { recursive: true, force: true }));
    for (const [name, text] of Object.entries({ 'package.json': '{"version":"8.5.14-1"}', ...files })) {
      mkdirSync(dirname(join(at, 'package', name)), { recursive: true });
      writeFileSync(join(at, 'package', name), text, 'latin1');
    }
    return work(at, readdirSync(at, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)));
  },
  text: async () => { throw new Error('x answered 503'); },
  tags: async () => [],
  ...more,
});
const only = (owner, more) => ({ [owner]: { ...languages[owner], ...more } });
const names = (r) => r.components.map((c) => `${c.dep} ${c.version}`);

test('ruby: default and bundled gems come from the gemspecs, and a gem is not the library of the same name', async (t) => {
  assert.deepEqual(gemsIn(['/a/specifications/default/json-2.9.1.gemspec', '/a/specifications/net-ftp-0.3.8.gemspec', '/a/json.gemspec']), [{ name: 'json', version: '2.9.1' }, { name: 'net-ftp', version: '0.3.8' }]);
  const got = await languageParts(root, only('wasix-ruby'), net(t, { 'lib/ruby/gems/3.4.0/specifications/default/json-2.9.1.gemspec': '', 'lib/ruby/gems/3.4.0/specifications/default/readline-0.0.4.gemspec': '' }));
  assert.deepEqual([names(got), got.unchecked], [['gem json 2.9.1', 'gem readline 0.0.4'], []]);
  const asked = [];
  const audit = await auditAdvisories(got.components, { config: { ecosystems: {}, none: {}, components: { readline: { osv: { 'https://x': ['1', 'CVE-1'] } } } }, patched: () => new Set(), net: { batch: async (q) => { asked.push(...q); return q.map((x) => (x.package.name === 'json' ? ['GHSA-1'] : [])); }, vuln: async () => ({ id: 'GHSA-1', aliases: ['CVE-2026-54696'], affected: [{ package: { name: 'json' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '2.9.0' }, { fixed: '2.19.9' }] }] }] }), debian: async () => ({}) } });
  assert.deepEqual(asked.map((q) => q.package), [{ ecosystem: 'RubyGems', name: 'json' }, { ecosystem: 'RubyGems', name: 'readline' }]);
  assert.deepEqual(audit.security, [{ name: 'wasix-ruby (gem json)', problem: '2.9.1 has CVE-2026-54696 (fixed in 2.19.9)' }]);
});

test('python: pip, what pip brings, and expat', async (t) => {
  const files = { 'lib/python3.15/ensurepip/_bundled/pip-26.3-py3-none-any.whl': '', 'bin/python.wasm': 'a\0expat_2.11.0\0b' };
  const got = await languageParts(root, only('wasix-python'), net(t, files, { tags: async () => ['R_2_11_0', 'R_2_11_1', 'start'] }), () => 'distlib==0.4.4\nrequests==2.34.2\n    urllib3==2.8.0\n');
  assert.deepEqual(names(got), ['pip 26.3', 'distlib 0.4.4', 'requests 2.34.2', 'urllib3 2.8.0', 'libexpat/libexpat 2.11.0']);
  assert.deepEqual(got.later.get('["libexpat/libexpat","2.11.0"]'), ['2.11.1']);
  assert.deepEqual(pinnedIn('Pyproject_Hooks==1.3.3'), [{ name: 'pyproject-hooks', version: '1.3.3' }]);
  assert.deepEqual(got.unchecked.map((u) => u.name), ['wasix-python (libmpdec)']);
  const bare = await languageParts(root, only('wasix-python'), net(t, { 'bin/python.wasm': '' }));
  assert.deepEqual(bare.unchecked.map((u) => u.problem), ['not checked: the package has no wheel of it', 'not checked: nothing says which version it has', `not checked: ${languages['wasix-python'].none.libmpdec}`]);
});

test("php: its libraries come from PHP's source at our version", async (t) => {
  const headers = { 'pcre2.h': '#define PCRE2_MAJOR  10\n#define PCRE2_MINOR  44\n', 'UriBase.h': '#  define URI_VER_MAJOR 1\n#  define URI_VER_MINOR 0\n#  define URI_VER_RELEASE 3\n', 'base.h': '#define LEXBOR_VERSION_MAJOR 2\n#define LEXBOR_VERSION_MINOR 7\n#define LEXBOR_VERSION_PATCH 0\n', 'magic.h': '#define MAGIC_VERSION\t\t546\t/* */' };
  const asked = [];
  const got = await languageParts(root, only('wasix-php'), net(t, {}, { text: async (url) => { asked.push(url); return headers[url.split('/').at(-1)]; }, tags: async (url) => (/pcre2/.test(url) ? ['pcre2-10.44', 'pcre2-10.48-RC1', 'pcre2-10.50'] : /file/.test(url) ? ['FILE5_48'] : []) }));
  assert.deepEqual(names(got), ['PCRE2Project/pcre2 10.44', 'uriparser/uriparser 1.0.3', 'lexbor/lexbor 2.7.0', 'file/file 5.46']);
  assert.ok(asked.every((url) => url.includes('/php-8.5.14/')));
  assert.deepEqual([got.later.get('["PCRE2Project/pcre2","10.44"]'), got.later.get('["file/file","5.46"]')], [['10.50'], ['5.48']]);
  const down = await languageParts(root, only('wasix-php'), net(t, {}));
  assert.equal(down.unchecked.filter((u) => u.problem === 'not checked: x answered 503').length, 4);
});

test("perl: versions as Perl compares them, and the CPAN feed's ranges", () => {
  assert.ok(comparePerl('1.10', '1.9') < 0 && comparePerl('1.000039', '1.0') > 0 && comparePerl('v1.10.0', 'v1.9.0') > 0 && comparePerl('2.20_01', '2.2001') === 0);
  assert.ok(inRange('3.10', '>=3.05,<=3.11') && !inRange('3.24', '>=3.05,<=3.11') && inRange('5', '>0') && inRange('1.2', '1.2'));
  assert.throws(() => inRange('1', 'all'), /nobody can read/);
  assert.equal(perlVersion('our $VERSION;\nBEGIN {\n $VERSION = sprintf "%d.%02d", q$Revision: 3.24 $ =~ /(\\d+)/g;'), '3.24');
  assert.equal(perlVersion("package A;\nour $VERSION = '2.24';"), '2.24');
  assert.equal(perlVersion('package A::B 1.05;'), '1.05');
  assert.equal(perlVersion('$A::VERSION = "1.7";'), '1.7');
  assert.equal(perlVersion('package A;'), undefined);
  assert.deepEqual(cpanSays([{ cves: ['CVE-1'], affected_versions: ['<2.85'] }, { cpansa_id: 'CPANSA-2', affected_versions: ['>=2,<=3'] }, { cves: ['CVE-3'], affected_versions: ['<1'] }], '2.5'), [{ id: 'CVE-1', fix: '2.85' }, { id: 'CPANSA-2', fix: null }]);
});

test('perl: a module the feed knows is a finding or clean, and a feed that knows too few modules is not trusted', async (t) => {
  const feed = JSON.stringify({ 'File-Path': [{ cves: ['CVE-2026-1001'], affected_versions: ['<2.30'] }], libnet: [{ cves: ['CVE-2026-1002'], affected_versions: ['<1'] }], 'Not-Here': [], perl: [], Encode: [{ cves: ['CVE-2026-1003'], affected_versions: ['>0'] }] });
  const files = { 'lib/perl5/File/Path.pm': "our $VERSION = '2.24';", 'lib/perl5/wasm32-wasix/Encode.pm': 'package Encode;', 'lib/perl5/Net/Cmd.pm': 'our $VERSION = "3.18";' };
  const got = await languageParts(root, only('wasix-perl', { least: 3, parts: {}, none: {} }), net(t, files, { text: async () => feed }));
  assert.deepEqual(names(got), ['File-Path 2.24', 'libnet 3.18']);
  assert.deepEqual(got.unchecked, [{ name: 'wasix-perl (Encode)', problem: 'not checked: nothing says which version it has' }]);
  const audit = await auditAdvisories(got.components, { config: { ecosystems: {}, none: {}, components: {} }, patched: () => new Set(), net: { batch: async () => [], vuln: async () => null, debian: async () => ({}) } });
  assert.deepEqual([audit.security, audit.unchecked], [[{ name: 'wasix-perl (File-Path)', problem: '2.24 has CVE-2026-1001 (fixed in 2.30)' }], []]);
  assert.match((await languageParts(root, only('wasix-perl', { parts: {}, none: {} }), net(t, files, { text: async () => feed }))).unchecked.at(-1).problem, /knows only 3 of its modules/);
  const down = await languageParts(root, only('wasix-perl', { parts: {}, none: {} }), net(t, files));
  assert.deepEqual([down.unchecked, [...down.unread]], [[{ name: 'wasix-perl', problem: 'not checked: what its source brings: x answered 503' }], ['wasix-perl']]);
});

test('expat: a CVE without a fixed version waits, and is a finding once its record names a release', async () => {
  const repo = 'https://github.com/libexpat/libexpat';
  const record = (range) => ({ id: 'CVE-2026-1001', published: '2026-12-01', affected: [{ ranges: [{ type: 'GIT', repo, events: [], database_specific: { extracted_events: [{ range }] } }] }] });
  const run = (range, later) => auditAdvisories([{ owner: 'wasix-python', dep: 'libexpat/libexpat', version: '2.11.0', crate: 'libexpat/libexpat' }], {
    config: { ecosystems: {}, none: {}, components: { 'libexpat/libexpat': { osv: { [repo]: ['2.11.0', 'CVE-2026-1001'] } } } }, later: () => later, patched: () => new Set(), now: Date.parse('2026-12-25'),
    net: { batch: async (q) => q.map(() => ['CVE-2026-1001']), vuln: async () => record(range), nvd: async () => [], debian: async () => ({}) },
  });
  const waits = await run([{ introduced: '0' }, { last_affected: '2.11.0' }], []);
  assert.deepEqual([waits.security, waits.unfixed[0].problem], [[], '2.11.0 has CVE-2026-1001 (no release fixes it yet)']);
  const fixed = await run([{ introduced: '0' }, { fixed: '2.11.1' }], ['2.11.1']);
  assert.deepEqual([fixed.unfixed, fixed.security[0].problem], [[], '2.11.0 has CVE-2026-1001 (fixed in 2.11.1)']);
});

test("a range of exactly one version, as OSV writes it, does not count for another one", async () => {
  const repo = 'https://github.com/pcre2project/pcre2';
  const run = (version) => auditAdvisories([{ owner: 'a', dep: 'p', version }], {
    config: { ecosystems: {}, none: {}, components: { p: { osv: { [repo]: ['10.45', 'CVE-2025-58050'] } } } }, patched: () => new Set(), now: Date.parse('2026-12-25'),
    net: { batch: async (q) => q.map(() => ['CVE-2025-58050']), vuln: async () => ({ id: 'CVE-2025-58050', published: '2025-08-27', affected: [{ versions: ['10.45'], ranges: [{ type: 'GIT', repo, events: [{ fixed: 'a141712e5967d448c7ce13090ab530c8e3d82254' }], database_specific: { extracted_events: [{ range: [{ introduced: '= 10.45' }, { last_affected: '= 10.45' }] }] } }] }] }), nvd: async () => [], debian: async () => ({}) },
  });
  assert.equal((await run('10.44')).unfixed.length, 0);
  assert.equal((await run('10.45')).unfixed.length, 1);
});

test('OSV is asked for each ecosystem by its name', async () => {
  const asked = [];
  const n = network({ get: async (_, body) => { asked.push(...(body?.queries ?? [])); return { results: (body?.queries ?? []).map(() => ({})), vulnerabilities: [] }; }, gap: 0 });
  await auditAdvisories([], { config: { ecosystems: { 'RubyGems:json': ['2.9.1', 'X'], 'PyPI:pip': ['1', 'X'] }, none: {}, components: {} }, net: n });
  assert.deepEqual(asked.map((q) => q.package.ecosystem), ['RubyGems', 'PyPI']);
});

test('copies inside a package are read from the wasm, the notices, or the source at our version', async (t) => {
  const cmake = await languageParts(root, { cmake: bundles.cmake }, net(t, { 'package.json': '{"version":"4.5.2-1"}', 'bin/cmake.wasm': 'libarchive 3.8.12\x001.9.6\x001.6.0\x001.10.2\x005.0.1\x005.8.5\x00' }, { text: async (url) => (/v4\.5\.2\/Utilities\/cm(?:libuv|bzip2)|[0-9a-f]{40}\/Utilities\/cmexpat/.test(url) ? { 'bzlib.h': 'version 1.0.8 of', 'expat.h': 'define XML_MAJOR_VERSION 2\ndefine XML_MINOR_VERSION 11\ndefine XML_MICRO_VERSION 0', 'version.h': 'UV_VERSION_MAJOR 1\nUV_VERSION_MINOR 53\nUV_VERSION_PATCH 0' }[url.split('/').at(-1)] : '') }));
  assert.deepEqual(names(cmake), ['libarchive/libarchive 3.8.12', 'facebook/zstd 1.6.0', 'tukaani-project/xz 5.8.5', 'libuv 1.53.0', 'https://sourceware.org/git/bzip2.git 1.0.8', 'libexpat/libexpat 2.11.0']);
  assert.deepEqual(names(await languageParts(root, { rsync: bundles.rsync }, net(t, { 'THIRD-PARTY-NOTICES.md': "## zlib 1.2.8 (bundled in rsync's zlib/, modified)" }))), ['madler/zlib 1.2.8']);
  const jq = await languageParts(root, { jq: bundles.jq }, net(t, {}, { member: async (url, name) => (/jq-8\.5\.14\.tar\.gz$/.test(url) && name.endsWith('oniguruma.h') ? 'VERSION_MAJOR 6\nVERSION_MINOR 9\nVERSION_TEENY 10' : '') }));
  assert.deepEqual(names(jq), ['kkos/oniguruma 6.9.10']);
});

test("Python modules in a vendor folder, and Google's copies in one line for each part", async (t) => {
  const files = { 'x/v/yaml/__init__.py': "__version__ = '5.4.1'", 'x/v/jaraco/text.py': '', 'x/v/jaraco_text-4.0.0.dist-info/METADATA': 'Version: 4.0.0', 'x/v/google/a.py': '' };
  const read = pythonIn('v', Object.keys(files).map((f) => `/${f}`), (f) => files[f.slice(1)], { yaml: 'pyyaml' });
  assert.deepEqual(read, { found: [{ name: 'pyyaml', version: '5.4.1' }, { name: 'jaraco-text', version: '4.0.0' }], silent: ['google'] });
  const got = await languageParts(root, { 'gcloud-cli': bundles['gcloud-cli'] }, net(t, { 'platform/bq/third_party/urllib3/_version.py': '__version__ = "1.26.9"', 'platform/bq/third_party/requests/__version__.py': "__version__ = '2.27.1'" }));
  const audit = await auditAdvisories(got.components, { config: { ecosystems: {}, none: {}, components: {} }, patched: () => new Set(), net: { batch: async (q) => q.map((x) => (x.package.name === 'urllib3' ? ['A', 'B'] : ['A'])), vuln: async (id) => ({ id, affected: [] }), debian: async () => ({}) } });
  assert.deepEqual([audit.security, audit.unfixed], [[], [{ name: 'gcloud-cli (bq)', problem: "Google's copies, fixed only with a newer Google release: known vulnerabilities by version: requests 2.27.1 has 1, urllib3 1.26.9 has 2" }]]);
});
