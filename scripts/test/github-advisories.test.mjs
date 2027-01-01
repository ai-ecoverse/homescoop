import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditAdvisories } from '../advisories.mjs';
import { packageRepos, ranges, readGithub, says } from '../github-advisories.mjs';

const answer = (range, patched, version) => {
  const s = says({ vulnerable_version_range: range, patched_versions: patched }, version);
  return s.unknown ? 'unknown' : s.affected ? `has it, fixed in ${s.fix}` : 'no';
};

test('the version ranges that projects write by hand, with the versions they name as fixed', () => {
  const table = [
    ['>= 1.43.0, < 1.58.0', '1.58.0', '1.54.0', 'has it, fixed in 1.58.0'],
    ['>= 1.43.0, < 1.46.0', '1.46.0', '1.54.0', 'no'],
    ['<= 0.0.29', '0.0.30', '0.0.28', 'has it, fixed in 0.0.30'],
    ['<= 0.0.29', '0.0.30', '0.0.30', 'no'],
    ['< 7.1.2-38', '7.1.2-38', '7.1.2-37', 'has it, fixed in 7.1.2-38'],
    ['< 7.1.2-38', '7.1.2-38', '7.1.2-38', 'no'],
    ['<7.33.4 || >=8.0.0 <8.6.8', '>=7.33.4 <8.0.0 || >=8.6.8', '8.0.5', 'has it, fixed in 8.6.8'],
    ['<7.33.4 || >=8.0.0 <8.6.8', '>=7.33.4 <8.0.0 || >=8.6.8', '12.9.1', 'no'],
    ['>=12.0.0-alpha.0 <12.0.0-alpha.5', '>=12.0.0-alpha.5', '12.0.0', 'no'],
    ['>=2.42', '2.41.6; 2.42.3', '2.42.4', 'no'],
    ['>=2.42', '2.41.6; 2.42.3', '2.42.1', 'has it, fixed in 2.42.3'],
    ['>= 2.30.3', '>= 2.30.5', '2.98.0', 'no'],
    ['< 1.8.6, < 1.9.5', '1.8.6, 1.9.5', '1.9.4', 'has it, fixed in 1.9.5'],
    ['< 1.8.6, < 1.9.5', '1.8.6, 1.9.5', '1.8.6', 'no'],
    ['V1 < 1.46.3; V2 < 2.39.2', 'V1 1.46.3; V2 2.39.2', '2.39.1', 'has it, fixed in 2.39.2'],
    ['V1 < 1.46.3; V2 < 2.39.2', 'V1 1.46.3; V2 2.39.2', '2.39.5', 'no'],
    ['11.1.0 - 12.3.0', '13.0.0', '12.0.0', 'has it, fixed in 13.0.0'],
    ['v2.48.0-v2.48.1, v2.47.0–v2.47.2, v2.43.6 and prior', '>= v2.43.7', '2.47.1', 'no'],
    ['v1.19.0 - v1.21.2', '', '1.20.1', 'has it, fixed in null'],
    ['1.9.0-1.9.6', '1.9.7', '1.9.3', 'has it, fixed in 1.9.7'],
    ['all versions between v9.1.0038 and v9.1.0706', 'v9.1.0707', '9.1.0100', 'has it, fixed in 9.1.0707'],
    ['Vim < v9.2.1014 && Vim >= v8.1.0688', 'v9.2.1014', '8.1.0100', 'no'],
    ['Version > v9.1.0425 and Version < v9.1.0689', 'v9.1.0689', '9.1.0500', 'has it, fixed in 9.1.0689'],
    ['5.6.2 and older', '5.6.3', '5.2.0', 'has it, fixed in 5.6.3'],
    ['≤ 12.2.0', '>= 12.3.0', '12.2.0', 'has it, fixed in 12.3.0'],
    ['1.7, 1.7.1', '', '1.8.2', 'no'],
    ['1.7, 1.7.1', '', '1.7.1', 'has it, fixed in null'],
    ['= 1.23.6', '1.23.7', '1.23.6', 'has it, fixed in 1.23.7'],
    ['>= 5.3.0, <= 14.6.0', null, '14.1.0', 'has it, fixed in null'],
    ['none', '', '1.23.7', 'no'],
    ['--split-exp', 'v4.54.3', '4.55.1', 'no'],
    ['--split-exp', 'v4.54.3', '4.54.1', 'has it, fixed in 4.54.3'],
    ['latest', '0.5.0', '0.4.4', 'has it, fixed in 0.5.0'],
    ['master', '', '1.8.2', 'unknown'],
    ['all versions', '', '1.6.59', 'unknown'],
    ['current main at b12b733d1716595483413ccd7e2dfb73c44a8d69; fixed version unknown', '', '1.23.7', 'unknown'],
    ['', '', '1.0', 'unknown'],
    [null, null, '1.0', 'unknown'],
  ];
  for (const [range, patched, version, want] of table) assert.equal(answer(range, patched, version), want, `${range} → ${patched}, for ${version}`);
  assert.deepEqual(ranges('>10.0.0 <10.26.0'), [{ after: '10.0.0', before: '10.26.0' }]);
});

const SOURCES = {
  components: { libffi: { osv: { 'https://github.com/libffi/libffi': ['3.4.0', 'CVE-1'] } }, 'lib/two': { osv: { 'https://github.com/Lib/Two': ['1', 'CVE-2'] } } },
  none: {},
  github: { known: ['known/one', 'GHSA-known'], others: { 'grpc/grpc-go': 'other versions' } },
};
const advisory = (ghsa_id, range = '< 2', patched = '2', more = {}) => ({ ghsa_id, cve_id: null, state: 'published', withdrawn_at: null, summary: ghsa_id, vulnerabilities: [{ package: { name: '' }, vulnerable_version_range: range, patched_versions: patched }], ...more });
const web = (pages) => async (url) => {
  const { body, next, status = 200 } = pages[url.replace('https://api.github.com/repos/', '').replace('/security-advisories?per_page=100&state=published', '')] ?? { status: 404 };
  return { ok: status === 200, status, text: async () => JSON.stringify(body), headers: new Headers(next && { link: `<https://api.github.com/repos/${next}>; rel="next"` }) };
};
const KNOWN = { 'known/one': { body: [advisory('GHSA-known')] } };
const reader = (pages, more) => readGithub({ sources: SOURCES, repos: new Map([['jdx/fnox', 'jdx/fnox'], ['lib/two', 'lib/two']]), token: '', tries: 1, fetcher: web({ ...KNOWN, ...pages }), ...more });

test("a component's repositories are the one Renovate knows and those OSV files it under, once each", () => {
  const { of } = reader({});
  assert.deepEqual([of({ dep: 'jdx/fnox' }), of({ dep: 'libffi' }), of({ dep: 'lib/two' }), of({ dep: 'grpc/grpc-go' }), of({ dep: 'zip' })], [['jdx/fnox'], ['libffi/libffi'], ['Lib/Two'], [], []]);
});

test('all pages are read, drafts and withdrawn advisories are left out, and in a repository of many packages only ours counts', async () => {
  const pages = {
    'a/b': { body: [advisory('GHSA-1'), advisory('GHSA-draft', '< 2', '2', { state: 'draft' })], next: 'a/b?after=x' },
    'a/b?after=x': { body: [advisory('GHSA-2', '< 2', '2', { cve_id: 'CVE-2026-1' }), advisory('GHSA-gone', '< 2', '2', { withdrawn_at: '2026-01-01' })] },
    'm/n': { body: [advisory('GHSA-3', '< 2', '2', { vulnerabilities: [{ package: { name: '@m/other' }, vulnerable_version_range: '< 2', patched_versions: '2' }] })] },
    'x/vim': { body: [advisory('GHSA-4', '< 2', '2', { vulnerabilities: [{ package: { name: 'Vim' }, vulnerable_version_range: '< 2', patched_versions: '2' }] })] },
  };
  const list = await reader(pages).read('a/b', { dep: 'a/b' });
  assert.deepEqual(list.map((a) => a.ids), [['GHSA-1'], ['CVE-2026-1', 'GHSA-2']]);
  const about = async (repo, c) => (await reader(pages).read(repo, c)).map((a) => [a.says('1').affected, a.ours]);
  assert.deepEqual(await about('m/n', { dep: '@m/ours', ecosystem: 'npm' }), []);
  assert.deepEqual(await about('m/n', { dep: '@m/other', ecosystem: 'npm' }), [[true, true]]);
  assert.deepEqual(await about('m/n', { dep: 'm/n' }), [[true, false]]);
  assert.deepEqual(await about('x/vim', { dep: 'x/vim' }), [[true, true]]);
});

const audit = (pages, { dep = 'jdx/fnox', accepted = [], ...more } = {}) => auditAdvisories([{ owner: 'p', dep, version: '1.54.0' }], {
  config: { ecosystems: {}, components: {}, none: { [dep]: 'no advisory exists for it' } }, accepted, patched: () => new Set(), github: reader(pages),
  net: { batch: async (q) => q.map(() => []), vuln: async () => null, debian: async () => ({}) }, ...more,
});
const FNOX = { 'jdx/fnox': { body: [advisory('GHSA-new', '>= 1.43.0, < 1.58.0', '1.58.0', { cve_id: 'CVE-2027-1' }), advisory('GHSA-old', '< 1.46.0', '1.46.0')] } };

test('an advisory that is only in the project\'s own repository is found, also for a component that no database covers', async () => {
  const got = await audit(FNOX);
  assert.deepEqual([got.security, got.unfixed, got.unchecked], [[{ name: 'p (jdx/fnox)', problem: '1.54.0 has CVE-2027-1 (fixed in 1.58.0)' }], [], []]);
  for (const id of ['CVE-2027-1', 'GHSA-new']) {
    const taken = await audit(FNOX, { accepted: [{ package: 'p', component: 'jdx/fnox', version: '1.54.0', advisories: [id], reason: 'r' }] });
    assert.deepEqual([taken.security, taken.stale, taken.accepted], [[], [], 1], `accepted as ${id}`);
  }
  const notes = async () => ({ found: [{ id: 'GHSA-old', fix: '1.59.0', text: '' }, { id: 'GHSA-new', fix: '1.58.0', text: '' }] });
  const other = structuredClone(FNOX);
  other['jdx/fnox'].body[1].vulnerabilities[0].package.name = 'another program';
  assert.match((await audit(other, { later: () => ['1.58.0', '1.59.0'], notes })).security[0].problem, /GHSA-old \(fixed in 1\.59\.0\)/, 'what it says about another program clears nothing');
  assert.deepEqual((await audit(FNOX, { later: () => ['1.58.0', '1.59.0'], notes })).security, [{ name: 'p (jdx/fnox)', problem: '1.54.0 has CVE-2027-1 (fixed in 1.58.0, we would move to 1.59.0)' }], 'release notes add no number twice, and none that the project says is not in ours');
});

test('without an answer from GitHub, with an answer that may be blind, or with a range nobody can read, the component is not checked', async () => {
  const entry = { package: 'p', component: 'jdx/fnox', version: '1.54.0', advisories: ['GHSA-new'], reason: 'r' };
  const problems = async (pages) => {
    const got = await audit(pages, { accepted: [entry] });
    assert.deepEqual([got.security, got.stale], [[], []], 'and nothing is called outdated');
    return got.unchecked.map((u) => `${u.name}: ${u.problem}`);
  };
  assert.deepEqual(await problems({ 'jdx/fnox': { status: 503 } }), ['GitHub: not checked: api.github.com answered 503: jdx/fnox']);
  assert.deepEqual(await problems({}), ['GitHub: not checked: api.github.com answered 404: jdx/fnox']);
  assert.deepEqual(await problems({ 'known/one': { body: [] }, ...FNOX }), ['GitHub: not checked: it no longer lists GHSA-known of known/one, so it may be blind: everything it covers']);
  const vague = { 'jdx/fnox': { body: [advisory('GHSA-vague', 'current master', '')] } };
  const got = await audit(vague);
  assert.deepEqual([got.security, got.unfixed, got.unchecked], [[], [], [{ name: 'p (jdx/fnox)', problem: 'not checked: whether GHSA-vague is in 1.54.0: jdx/fnox says "current master"' }]]);
  assert.deepEqual((await audit(vague, { accepted: [{ ...entry, advisories: ['GHSA-vague'] }] })).unchecked, []);
});

test('the repository that a PyPI or npm package names', async () => {
  const pages = {
    'https://pypi.org/pypi/one/json': { info: { project_urls: { Funding: 'https://github.com/sponsors/someone', Homepage: 'https://one.example', 'Source Code': 'https://github.com/o/one/tree/main' } } },
    'https://pypi.org/pypi/two/json': { info: { project_urls: null, home_page: 'http://github.com/o/two' } },
    'https://pypi.org/pypi/elsewhere/json': { info: { project_urls: { Source: 'https://gitlab.com/o/elsewhere' }, home_page: null } },
    'https://registry.npmjs.org/@s%2fthree': { repository: { url: 'git+https://github.com/o/three.git' } },
    'https://registry.npmjs.org/four': { repository: { url: 'git+ssh://git@github.com/o/four.git' } },
    'https://registry.npmjs.org/five': {},
  };
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    return pages[url] ? { ok: true, text: async () => JSON.stringify(pages[url]), headers: new Map() } : { ok: false, status: url.includes('/silent/') ? 503 : 404 };
  };
  const list = [
    ...['one', 'one', 'two', 'elsewhere', 'gone', 'silent', 'known'].map((dep) => ({ owner: 'p', dep, ecosystem: 'PyPI' })),
    { owner: 'p', dep: 'Three', package: '@s/three', ecosystem: 'npm' },
    ...['four', 'five'].map((dep) => ({ owner: 'p', dep, ecosystem: 'npm' })),
    { owner: 'p', dep: 'bat', ecosystem: 'crates.io' },
    { owner: 'p', dep: 'zlib' },
  ];
  const { repos, unchecked } = await packageRepos(list, new Map([['known', 'k/known']]), { fetcher, tries: 1 });
  assert.deepEqual(Object.fromEntries(repos), { 'PyPI:one': 'o/one', 'PyPI:two': 'o/two', 'npm:Three': 'o/three', 'npm:four': 'o/four' });
  assert.deepEqual(unchecked, [{ name: 'p (silent)', problem: "not checked: its repository's own advisories: pypi.org answered 503" }]);
  assert.equal(asked.length, 8);
  const { of } = readGithub({ sources: SOURCES, repos: new Map([['known', 'k/known']]), named: repos });
  assert.deepEqual(of({ dep: 'one', ecosystem: 'PyPI' }), ['o/one']);
  assert.deepEqual(of({ dep: 'one', ecosystem: 'crates.io' }), [], 'a crate may have the name of a PyPI package');
  assert.deepEqual(of({ dep: 'known', ecosystem: 'PyPI' }), ['k/known']);
});
