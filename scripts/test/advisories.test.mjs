import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { goPackages, rustPackages } from '../crate-libraries.mjs';
import { auditAdvisories, bundled, candidates, clears, compareUpstream, components, debianAffects, debianVersion, firstFix, moduleFix, network, nvdAffects, nvdRanges, osvAffects, osvSays, patchedIn, spelled } from '../advisories.mjs';
import { links, releases } from '../linked-libraries.mjs';
import { ISSUE_TITLE, pins, plan } from '../renovate-audit.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const json = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
const sources = json('scripts/advisory-sources.json');

const PERL = 'https://github.com/perl/perl5';
const range = (...list) => ({ affected: [{ ranges: [{ type: 'GIT', repo: PERL, database_specific: { extracted_events: list.map(([introduced, fixed]) => ({ range: [{ introduced }, { fixed }] })) } }] }] });
const cpe = (product, bounds = {}, version = '*') => ({ vulnerable: true, criteria: `cpe:2.3:a:${product}:${version}:*:*:*:*:*:*:*`, ...bounds });
const cve = (id, ...cpeMatch) => ({ id, configurations: [{ nodes: [{ cpeMatch }] }] });
const sid = (version, fixed, extra = {}) => ({ releases: { sid: { status: fixed ? 'resolved' : 'open', repositories: { sid: version }, urgency: 'not yet assigned', ...(fixed && { fixed_version: fixed }), ...extra } } });

const VULNS = {
  'CVE-2026-8376': { id: 'CVE-2026-8376', ...range(['0', '5.40.5'], ['5.41.0', '5.42.3'], ['5.43.0', '5.43.11']) },
  'CVE-2026-15534': { id: 'CVE-2026-15534', ...range(['0', '5.46.0']) },
};
const PRODUCTS = { 'perl:perl': [cve('CVE-2026-57432', cpe('perl:perl', { versionEndIncluding: '5.40.4' }), cpe('perl:perl', { versionStartIncluding: '5.41.0', versionEndIncluding: '5.42.2' }))] };
const DEBIAN = { perl: { 'CVE-2026-9538': sid('5.44.0-3', '5.42.3-1'), 'CVE-2026-139841': sid('5.44.0-3') } };
const CONFIG = {
  ecosystems: {},
  none: {},
  components: { perl: { osv: { [PERL]: ['5.42.0', 'CVE-2026-8376'] }, nvd: { 'perl:perl': ['5.42.0', 'CVE-2026-57432'] }, debian: { perl: ['5.42.0', 'CVE-2026-9538'] } } },
};
const net = (over = {}) => ({
  batch: async (queries) => queries.map((q) => (q.package.name === PERL ? Object.values(VULNS).filter((v) => !q.version || osvAffects(v, q.version)).map((v) => v.id) : [])),
  vuln: async (id) => VULNS[id] ?? null,
  nvd: async (p) => PRODUCTS[p],
  debian: async () => DEBIAN,
  ...over,
});
const perl = { owner: 'wasix-perl', dep: 'perl', version: '5.42.0' };
const LATER = ['5.42.1', '5.42.2', '5.42.3', '5.44.0'];
const run = (over = {}, list = [perl]) => auditAdvisories(list, { config: CONFIG, net: net(), later: () => LATER, patched: () => new Set(), ...over });
const down = (host) => async () => { throw new Error(`${host} answered 503`); };

test('perl 5.42.0: the audit names the CVEs of all three sources and the patch release of our series, although 5.44.0 is newer', async () => {
  const got = await run();
  assert.deepEqual(got.unchecked, []);
  assert.deepEqual(got.security, [{ name: 'wasix-perl (perl)', problem: '5.42.0 has CVE-2026-8376, CVE-2026-9538, CVE-2026-57432 (fixed in 5.42.3)' }]);
  assert.deepEqual(got.unfixed, [{ name: 'wasix-perl (perl)', problem: '5.42.0 has CVE-2026-15534, CVE-2026-139841 (no release fixes it yet)' }]);
  assert.deepEqual((await run({ later: () => [] })).unfixed.length, 1);
  assert.match((await run({ later: () => undefined })).unfixed[0].problem, /the audit knows no release that fixes it/);
  assert.match((await run({ later: () => ['5.44.0'] })).security[0].problem, /CVE-2026-8376.*\(fixed in 5\.44\.0\)/);
  const commit = structuredClone(VULNS['CVE-2026-15534']);
  commit.affected[0].ranges[0].events = [{ introduced: '0' }, { fixed: 'a'.repeat(40) }];
  const said = await run({ net: net({ vuln: async (id) => (id === commit.id ? commit : VULNS[id] ?? null) }) });
  assert.match(said.unfixed[0].problem, /CVE-2026-15534 \(fixed upstream, but in none of its releases\); CVE-2026-139841 \(no release fixes it yet\)$/);
  const fixed = await run({}, [{ ...perl, version: '5.42.3' }]);
  assert.deepEqual(fixed.security, []);
  assert.match(fixed.unfixed[0].problem, /^5\.42\.3 has CVE-2026-15534, CVE-2026-139841 \(/);
});

test('a source that fails is reported as not checked, never as clean, and the other sources still count', async () => {
  for (const [over, name, id] of [[{ batch: down('api.osv.dev') }, 'OSV', 'CVE-2026-57432'], [{ nvd: down('services.nvd.nist.gov') }, 'NVD', 'CVE-2026-8376'], [{ debian: down('security-tracker.debian.org') }, 'Debian', 'CVE-2026-8376']]) {
    const got = await run({ net: net(over) });
    assert.deepEqual(got.unchecked.map((u) => u.name), [name]);
    assert.match(got.unchecked[0].problem, /^not checked: .* answered 503: /);
    assert.match(got.security[0].problem, new RegExp(id));
    const { action, body } = plan({ checked: 1, findings: [], unchecked: got.unchecked }, [{ number: 7, title: ISSUE_TITLE }], 'RUN');
    assert.equal(action, 'edit');
    assert.match(body, /^## Not checked, so not known to be safe\n/);
  }
  const details = await run({ net: net({ vuln: down('api.osv.dev') }) });
  assert.deepEqual(details.unchecked, [{ name: 'wasix-perl (perl)', problem: 'not checked: api.osv.dev answered 503' }]);
  assert.deepEqual((await run({}, [{ owner: 'a', dep: 'new', version: '1' }])).unchecked, [{ name: 'a (new)', problem: 'not checked: scripts/advisory-sources.json names no source for it' }]);
});

test('NEGATIVE: a source that no longer lists a vulnerability we know, as OSV does for Perl/perl5 instead of perl/perl5, is not checked', async () => {
  const wrong = structuredClone(CONFIG);
  wrong.components.perl.osv = { 'https://github.com/Perl/perl5': ['5.42.0', 'CVE-2026-8376'] };
  const got = await run({ config: wrong });
  assert.deepEqual(got.unchecked, [{ name: 'OSV', problem: 'not checked: it no longer lists a vulnerability we know, so it may be blind: https://github.com/Perl/perl5 (CVE-2026-8376 in 5.42.0)' }]);
  assert.deepEqual((await run({ net: net({ nvd: async () => [] }) })).unchecked.map((u) => u.name), ['NVD']);
  assert.deepEqual((await run({ net: net({ debian: async () => ({}) }) })).unchecked.map((u) => u.name), ['Debian']);
});

test('a source that corrects the versions of a vulnerability we know still counts, unless none of its known ones match any more', async () => {
  const two = structuredClone(CONFIG);
  const LESS = 'https://github.com/gwsw/less';
  two.components.less = { osv: { [LESS]: ['600', 'CVE-1'] }, nvd: { 'x:less': ['600', 'CVE-1'] }, debian: { less: ['600', 'CVE-1'] } };
  const list = [perl, { owner: 'less', dep: 'less', version: '700' }];
  const records = (repo = LESS) => ({
    batch: async (queries) => queries.map((q) => (q.package.name === PERL ? ['CVE-2026-8376'] : [])),
    vuln: async (id) => (id === 'CVE-1' ? { id, affected: [{ ranges: [{ type: 'GIT', repo }] }] } : VULNS[id] ?? null),
    nvd: async (p) => PRODUCTS[p] ?? [cve('CVE-1', cpe('x:less', { versionEndExcluding: '590' }))],
    debian: async () => ({ ...DEBIAN, less: { 'CVE-1': sid('590-1', '590-1') } }),
  });
  assert.deepEqual((await run({ config: two, net: net(records()) }, list)).unchecked, []);
  assert.deepEqual((await run({ config: two, net: net(records('https://github.com/other/less')) }, list)).unchecked.map((u) => u.name), ['OSV'], 'a record about another repository is no proof');
  assert.deepEqual((await run({ config: two, net: net({ ...records(), nvd: async (p) => PRODUCTS[p] ?? [] }) }, list)).unchecked.map((u) => u.name), ['NVD'], 'a record that is gone is no correction');
  const unread = await run({ config: two, net: net({ ...records(), debian: async () => ({ perl: { 'CVE-2026-9538': { releases: {} } }, less: { 'CVE-1': { releases: {} } } }) }) }, list);
  assert.match(unread.unchecked[0].problem, /: perl \(CVE-2026-9538 in 5\.42\.0\), less \(CVE-1 in 600\)$/, 'NEGATIVE: when nothing matches, we may no longer read the source right');
});

test('a CVE in a module that perl bundles names the module release with the fix', async () => {
  const module = { id: 'CVE-2026-15534', summary: 'File::Path versions before 2.21 for Perl change the mode of arbitrary files', affected: [{ ranges: [{ type: 'GIT', repo: 'https://github.com/jkeenan/file-path', database_specific: { extracted_events: [{ range: [{ introduced: '0' }, { fixed: '2.21' }] }] } }, { type: 'GIT', repo: PERL, database_specific: { extracted_events: [{ range: [{ introduced: '0' }, { last_affected: '5.45.5' }] }] } }] }] };
  assert.equal(moduleFix(module, [PERL]), 'File::Path 2.21');
  assert.equal(moduleFix({ ...module, summary: 'Perl versions through 5.45.1 have a bug' }, [PERL]), null);
  assert.equal(moduleFix(VULNS['CVE-2026-8376'], [PERL]), null);
  const got = await run({ net: net({ vuln: async (id) => (id === module.id ? module : VULNS[id] ?? null) }) });
  assert.match(got.unfixed[0].problem, /CVE-2026-15534 \(fixed in File::Path 2\.21, but in no release that bundles it\)/);
});

test('an accepted advisory, one a patch of the recipe names, and one outside the part we ship are left out', async () => {
  const entry = { package: 'wasix-perl', component: 'perl', version: '5.42.0', advisories: ['CVE-2026-15534', 'CVE-2026-139841'], reason: 'r' };
  const got = await run({ accepted: [entry] });
  assert.deepEqual([got.accepted, got.stale], [2, []]);
  assert.deepEqual(got.unfixed, []);
  const other = await run({ accepted: [{ ...entry, version: '5.42.1' }] });
  assert.match(other.unfixed[0].problem, /^5\.42\.0 has CVE-2026-15534, CVE-2026-139841 \(.*\); accepted for 5\.42\.1: CVE-2026-15534, CVE-2026-139841\. If the reason still holds, change the version in scripts\/accepted-advisories\.json$/);
  assert.doesNotMatch(other.security[0].problem, /accepted for/);
  assert.deepEqual([other.accepted, other.stale], [0, []], 'an entry whose advisory covers the new version too is asked about, not removed');
  const both = await run({ accepted: [entry, { ...entry, version: '5.42.1' }] });
  assert.deepEqual([both.unfixed, both.stale.map((s) => s.name)], [[], ['wasix-perl (perl 5.42.1)']], 'the entry for an older version goes when ours has its own');
  assert.doesNotMatch((await run({ patched: () => new Set(['CVE-2026-8376']) })).security[0].problem, /8376/);
  assert.ok(patchedIn('zip').has('CVE-2014-8139'));
  const only = structuredClone(CONFIG);
  only.components.perl.only = '\\bxxd\\b';
  assert.deepEqual([(await run({ config: only })).security, (await run({ config: only })).unfixed], [[], []]);
});

test("patchedIn reads the package's own patches and those its recipe names under inputs, and no others", (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-patched-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  put('packages/sqlite3/fts5-cve-fixes.patch', 'fixes CVE-2026-152923 and cve-2026-154739\n');
  put('packages/sqlite3/other.patch', 'fixes CVE-2026-100001\n');
  put('packages/sqlite3/notes.txt', 'CVE-2026-100002\n');
  put('packages/tools/patches/deep/a.diff', 'fixes CVE-2026-100003\n');
  put('packages/python/patches/own.patch', 'fixes CVE-2026-100004\n');
  put('packages/python/recipe.yaml', 'name: python\ninputs:\n  - packages/sqlite3/fts5-cve-fixes.patch\n  # the tools\n  - "packages/tools/patches/**"\n  - packages/sqlite3/notes.txt\nwasm:\n  - packages/sqlite3/other.patch\n');
  put('packages/php/recipe.yaml', 'name: php\nsource:\n  url: "https://example.org/packages/sqlite3/fts5-cve-fixes.patch"\n');
  assert.deepEqual([...patchedIn('python', dir)].sort(), ['CVE-2026-100003', 'CVE-2026-100004', 'CVE-2026-152923', 'CVE-2026-154739']);
  assert.deepEqual([...patchedIn('sqlite3', dir)].sort(), ['CVE-2026-100001', 'CVE-2026-152923', 'CVE-2026-154739']);
  assert.deepEqual([...patchedIn('php', dir)], []);
  assert.deepEqual([...patchedIn('missing', dir)], []);
});

test('Debian counts as affected what a newer upstream, or a Debian patch on our version, fixes, and as unknown what it has not packaged', () => {
  assert.deepEqual(debianVersion('8:7.1.2.38+dfsg1-2'), { upstream: '7.1.2.38', revision: 2 });
  assert.equal(debianVersion('710+really668-1').upstream, '668');
  assert.equal(debianVersion('1:1.3.dfsg+really1.3.2-4').upstream, '1.3.2');
  assert.equal(debianVersion('6.5+20251115-2').upstream, '6.5+20251115');
  assert.ok(debianAffects(sid('2.0-1', '2.0-1'), '1.9'));
  assert.ok(debianAffects(sid('2.0-3', '1.0.8-7'), '1.0.8'));
  assert.equal(debianAffects(sid('2.0-1', '2.0-1'), '2.0'), null);
  assert.equal(debianAffects(sid('2.0-1', '0'), '1.0'), null);
  assert.ok(debianAffects(sid('2.0-1'), '2.0'));
  assert.equal(debianAffects(sid('2.0-1'), '2.1'), null);
  assert.equal(debianAffects(sid('2.0-1', null, { urgency: 'unimportant' }), '2.0'), null);
  assert.equal(debianAffects({ releases: {} }, '2.0'), null);
});

test('a fix that a source records for our own series overrules Debian, which has only the newest series; a vague range does not', () => {
  assert.ok(clears([{ from: '3.6.0', before: '3.6.2' }, { from: '3.5.0', before: '3.5.6' }], '3.5.10'));
  assert.ok(clears([{ from: '669', before: '713' }], '668'));
  assert.ok(clears([{ from: '3.5.0', to: '3.5.9' }], '3.5.10'));
  assert.ok(!clears([{ to: '6.4' }], '6.5'));
  assert.ok(!clears([], '6.5'));
  assert.ok(!clears([{}], '6.5'));
  assert.ok(!clears([{ from: '1', before: '7' }], '6.5'));
});

test('compareUpstream orders the version forms our packages have', () => {
  for (const [a, b] of [['5.42.0', '5.42.3'], ['10.6p1', '10.6p2'], ['10.6', '10.6p2'], ['3.0.0-rc1', '3.0.0'], ['6.5', '6.5+20251115'], ['7.1.2-9', '7.1.2-38'], ['668', '713'], ['2026-07', '2026-12']]) {
    assert.deepEqual([compareUpstream(a, b), compareUpstream(b, a)], [-1, 1], `${a} < ${b}`);
  }
  assert.equal(compareUpstream('7.1.2-38', '7.1.2.38'), 0);
  assert.equal(compareUpstream('1.8', '1.8.0'), 0);
  assert.equal(compareUpstream('1.0q', '1.0r'), -1);
  assert.equal(spelled('sqlite-amalgamation', '3530700'), '3.53.7');
});

test('nvdAffects reads ranges, exact versions with their update, and skips rejected, disputed and Windows-only entries', () => {
  const at = (version, ...match) => nvdAffects(cve('C', ...match), 'a:b', version);
  assert.ok(at('1.5', cpe('a:b', { versionStartExcluding: '1.4', versionEndExcluding: '1.6' })));
  assert.ok(!at('1.4', cpe('a:b', { versionStartExcluding: '1.4' })));
  assert.ok(!at('1.5', cpe('a:c')));
  assert.ok(!at('1.5', cpe('a:b', {}, '-')));
  assert.ok(at('10.6p2', { ...cpe('a:b'), criteria: 'cpe:2.3:a:a:b:10.6:p2:*:*:*:*:*:*' }));
  assert.ok(!at('1.5', { ...cpe('a:b'), criteria: 'cpe:2.3:a:a:b:*:*:*:*:*:windows:*:*' }));
  assert.ok(!nvdAffects({ ...cve('C', cpe('a:b')), vulnStatus: 'Rejected' }, 'a:b', '1'));
  assert.ok(!nvdAffects({ ...cve('C', cpe('a:b')), cveTags: [{ tags: ['disputed'] }] }, 'a:b', '1'));
  const on = (os) => ({ id: 'C', configurations: [{ operator: 'AND', nodes: [{ cpeMatch: [cpe('a:b')] }, { cpeMatch: [{ vulnerable: false, criteria: `cpe:2.3:o:${os}:-:*:*:*:*:*:*:*` }] }] }] });
  assert.ok(!nvdAffects(on('microsoft:windows'), 'a:b', '1'));
  assert.ok(nvdAffects(on('linux:linux_kernel'), 'a:b', '1'));
  assert.deepEqual(nvdRanges(cve('C', cpe('a:b', { versionEndExcluding: '2' }), cpe('a:b', {}, '3'))), []);
  assert.equal(nvdRanges(cve('C', cpe('a:b', { versionEndExcluding: '2' })), 'a:b')[0].before, '2');
});

test('an NVD record that names no version counts, unless Debian got the fix with an upstream release we are past', async () => {
  const found = async (match, entry) => {
    const got = await run({ net: net({ nvd: async () => [...PRODUCTS['perl:perl'], cve('CVE-2017-1', match)], debian: async () => ({ perl: { ...DEBIAN.perl, ...(entry && { 'CVE-2017-1': entry }) } }) }) });
    return JSON.stringify(got).includes('CVE-2017-1');
  };
  const any = cpe('perl:perl');
  assert.equal(await found(any, sid('5.44.0-3', '5.24.1-1')), false);
  assert.equal(await found(any, sid('5.44.0-3', '0')), false);
  assert.equal(await found(any, sid('5.44.0-3', '5.24.1-3')), true);
  assert.equal(await found(any, sid('5.44.0-3', '5.42.3-1')), true);
  assert.equal(await found(any, sid('5.44.0-3')), true);
  assert.equal(await found(any), true);
  assert.equal(await found(cpe('perl:perl', { versionEndIncluding: '5.42.0' }), sid('5.44.0-3', '5.24.1-1')), true);
  assert.equal(await found(cpe('perl:perl', {}, '5.42.0'), sid('5.44.0-3', '5.24.1-1')), true);
});

test('osvAffects trusts the version ranges over the tags: pnpm 12.9.1 is not in 11.5.3 to 11.28.5', () => {
  assert.ok(!osvAffects({ id: 'CVE-1', ...range(['11.5.3', '11.28.5']) }, '12.9.1'));
  assert.ok(osvAffects({ id: 'CVE-1', ...range(['11.5.3', '11.28.5'], ['12.0.0', '12.10.0']) }, '12.9.1'));
  assert.ok(osvAffects({ id: 'CVE-1', affected: [] }, '1'));
  assert.ok(!osvAffects({ id: 'CVE-1', withdrawn: '2026' }, '1'));
  assert.ok(!osvAffects({ id: 'OSV-2020-1', affected: [] }, '1'));
  assert.ok(!osvAffects({ id: 'R', affected: [{ database_specific: { informational: 'unmaintained' } }] }, '1'));
});

const POPPLER = 'https://gitlab.freedesktop.org/poppler/poppler';
const poppler = (id, { from = '0', last = '26.11.0', versions = ['poppler-26.11.0', 'poppler-26.10.0'], commit, published = '2026-11-17T23:42:34Z' } = {}) => ({
  id,
  published,
  affected: [{
    versions,
    ranges: [{
      type: 'GIT',
      repo: POPPLER,
      events: [{ introduced: '0' }, commit ? { fixed: commit } : { last_affected: '8'.repeat(40) }],
      database_specific: { extracted_events: [{ source: 'AFFECTED_FIELD', range: [{ introduced: from }, { last_affected: last }] }, ...(commit ? [{ source: 'REFERENCES_COMMIT', range: [{ fixed: commit }] }] : [])] },
    }],
  }],
});
const RECORDS = {
  'CVE-2026-131842': poppler('CVE-2026-131842', { from: '24.03.0', versions: [], commit: 'd8e7a8a9dd4ddd642c35f5fd1538396be2a68aa9' }),
  'CVE-2026-131843': poppler('CVE-2026-131843'),
  'CVE-2026-131846': poppler('CVE-2026-131846', { from: '0.76.1' }),
};
const RELEASES = [['26.10.0', '2026-10-01T22:00:00Z'], ['26.11.0', '2026-11-02T22:00:00Z'], ['26.12.0', '2026-12-02T23:54:42Z']];
const TODAY = Date.parse('2026-12-24');
const popplerRun = ({ records = RECORDS, sid: debian = {}, nvd = [], ...over } = {}) => auditAdvisories([{ owner: 'poppler', dep: 'poppler/poppler', version: '26.12.0' }], {
  config: { ecosystems: {}, none: {}, components: { 'poppler/poppler': { osv: { [POPPLER]: ['26.11.0', 'CVE-2026-131843'] }, nvd: { 'freedesktop:poppler': ['1', 'CVE-1'] }, debian: { poppler: ['1', 'CVE-1'] } } } },
  net: {
    batch: async (queries) => queries.map((q) => Object.values(records).filter((r) => !q.version || r.affected[0].versions.includes(`poppler-${q.version}`)).map((r) => r.id)),
    vuln: async (id) => records[id] ?? null,
    nvd: async () => [cve('CVE-1', cpe('freedesktop:poppler', {}, '1')), ...nvd],
    debian: async () => ({ poppler: { 'CVE-1': sid('1'), ...debian } }),
  },
  later: () => [],
  dates: () => RELEASES,
  now: TODAY,
  patched: () => new Set(),
  ...over,
});

test('OSV: "last affected" without a fix means the newest version of that day, so poppler 26.12.0 still has what 26.11.0 had', async () => {
  assert.equal(osvSays(RECORDS['CVE-2026-131843'], POPPLER, '26.11.0', { listed: true, now: TODAY }).disputed, false);
  assert.deepEqual(osvSays(RECORDS['CVE-2026-131843'], POPPLER, '26.12.0', { dates: RELEASES, now: TODAY }), { guess: true });
  const got = await popplerRun();
  assert.deepEqual(got.unchecked, []);
  assert.deepEqual(got.unfixed, [{ name: 'poppler (poppler/poppler)', problem: '26.12.0 has CVE-2026-131842 (the sources disagree whether we have the fix); CVE-2026-131843, CVE-2026-131846 (no release fixes it yet)' }]);
});

test('that ends when a source names a fix we have, when a newer version was out that day, and after two years', async () => {
  const only = { 'CVE-2026-131843': RECORDS['CVE-2026-131843'] };
  const none = async (over) => assert.deepEqual((await popplerRun({ records: only, ...over })).unfixed, []);
  await none({ sid: { 'CVE-2026-131843': sid('26.12.0-1', '26.12.0-1') } });
  await none({ nvd: [cve('CVE-2026-131843', cpe('freedesktop:poppler', { versionEndExcluding: '26.12.0' }))] });
  await none({ records: { 'CVE-2026-131843': { ...only['CVE-2026-131843'], published: '2026-12-10T00:00:00Z' } } });
  await none({ now: Date.parse('2028-12-01') });
  assert.equal((await popplerRun({ records: only, sid: { 'CVE-2026-131843': sid('26.07.0-4') } })).unfixed.length, 1, 'Debian has it open');
  assert.equal((await popplerRun({ records: only, dates: () => [] })).unfixed.length, 1, 'without dates the record counts');
});

test('a fix that OSV names only as a commit counts when it came after the last affected version; when it is older, the sources disagree', () => {
  const commit = 'd8e7a8a9dd4ddd642c35f5fd1538396be2a68aa9';
  const says = (record, version = '26.12.0', listed = false) => osvSays(record, POPPLER, version, { listed, dates: RELEASES, now: TODAY });
  assert.equal(says(poppler('CVE-1', { commit })), null, 'after 26.11.0, so 26.12.0 has it');
  assert.deepEqual(says(poppler('CVE-1', { commit, versions: [] })), { disputed: true, guess: true });
  assert.deepEqual(says(poppler('CVE-1', { commit, last: '26.12.0' })), { disputed: true }, 'the text says 26.12.0 has it, the commit says no');
  assert.deepEqual(says(poppler('CVE-1', { commit, last: '26.12.0', versions: ['poppler-26.12.0'] }), '26.12.0', true), { disputed: false });
});

test('a version inside the range a record gives counts, also when OSV does not list it for that version: php 8.5.13 and the 15 fixes of 8.5.14', () => {
  const PHP = 'https://github.com/php/php-src';
  const php = { id: 'CVE-2026-150185', published: '2026-12-17T14:18:14Z', affected: [{ versions: ['php-8.3.34'], ranges: [{ type: 'GIT', repo: PHP, events: [{ introduced: '0' }, { fixed: 'a'.repeat(40) }], database_specific: { extracted_events: [['8.4.0', '8.4.29'], ['8.5.0', '8.5.14']].map(([introduced, fixed]) => ({ range: [{ introduced }, { fixed }] })) } }] }] };
  assert.deepEqual(osvSays(php, PHP, '8.5.13', { now: TODAY }), { disputed: false });
  assert.equal(osvSays(php, PHP, '8.5.14', { now: TODAY }), null);
  assert.equal(osvSays({ ...php, withdrawn: '2026-12-18' }, PHP, '8.5.13', { now: TODAY }), null);
});

test('candidates are the newest release of our series and the newest of all', () => {
  assert.deepEqual(candidates('5.42.0', LATER), ['5.42.3', '5.44.0']);
  assert.deepEqual(candidates('5.42.0', ['5.42.3']), ['5.42.3']);
  assert.deepEqual(candidates('6.5', ['6.6']), ['6.6']);
  assert.deepEqual(candidates('1.0'), []);
});

test('a wheel in a recipe or in wheels.lock is asked about on PyPI, with the version that fixes it', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'advisories-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (name, file, text) => { mkdirSync(join(dir, 'packages', name), { recursive: true }); writeFileSync(join(dir, 'packages', name, file), text); };
  put('a', 'recipe.yaml', 'builder: host\nsources:\n  urllib3:\n    url: "https://files.pythonhosted.org/packages/py3/u/urllib3/urllib3-2.6.3-py3-none-any.whl"\n  jco:\n    version: "1.2.3"\n    url: "https://registry.npmjs.org/@x/jco/-/jco-{{version}}.tgz"\n  ours:\n    url: "https://registry.npmjs.org/@ai-ecoverse/wasm-xz/-/wasm-xz-5.8.5-1.tgz"\n  meson:\n    url: "https://files.pythonhosted.org/packages/source/m/meson/meson-1.12.1.tar.gz"\n');
  put('a', 'wheels.lock', '# x\nazure_core 1.2 pin wheel abc https://x\n');
  put('b', 'recipe.yaml', 'builder: retired\nsources:\n  six:\n    url: "https://files.pythonhosted.org/packages/py3/s/six/six-1.0-py3-none-any.whl"\n');
  const list = bundled(dir, []);
  assert.deepEqual(list.map((c) => `${c.ecosystem}:${c.dep} ${c.version}`), ['PyPI:urllib3 2.6.3', 'npm:@x/jco 1.2.3', 'PyPI:meson 1.12.1', 'PyPI:azure-core 1.2']);
  assert.throws(() => bundled(dir, [{ owner: 'a', dep: 'z', file: 'recipe.yaml', version: 'z (\\d+)' }]), /nobody knows its z/);
  const vuln = { id: 'GHSA-1', aliases: ['CVE-2026-44431'], affected: [{ package: { name: 'urllib3' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '1.23' }, { fixed: '2.7.0' }] }] }] };
  const got = await auditAdvisories(list.slice(0, 1), { config: { ...CONFIG, components: {} }, net: net({ batch: async (q) => q.map(({ package: p }) => (p.ecosystem === 'PyPI' && p.name === 'urllib3' ? ['GHSA-1'] : [])), vuln: async () => vuln }) });
  assert.deepEqual(got.security, [{ name: 'a (urllib3)', problem: '2.6.3 has CVE-2026-44431 (fixed in 2.7.0)' }]);
});

test('network reads every page, asks NVD one request at a time, and takes a missing record for no record', async () => {
  const seen = [];
  const get = async (url, body) => {
    seen.push(url);
    if (body) return { results: body.queries.map((q) => (q.page_token ? { vulns: [{ id: 'B' }] } : { vulns: [{ id: 'A' }], next_page_token: 'n' })) };
    if (/nvd/.test(url)) return { totalResults: 3, vulnerabilities: /startIndex=0/.test(url) ? [{ cve: 1 }, { cve: 2 }] : [{ cve: 3 }] };
    throw Object.assign(new Error('404'), { status: Number(/vulns\/(\d+)/.exec(url)?.[1] ?? 500) });
  };
  const n = network({ get, gap: 0 });
  assert.deepEqual(await n.batch([{ version: '1' }]), [['A', 'B']]);
  assert.deepEqual(await n.nvd('a:b'), [1, 2, 3]);
  assert.match(seen.at(-1), /virtualMatchString=cpe%3A2\.3%3Aa%3Aa%3Ab&startIndex=2$/);
  assert.equal(await n.vuln('404'), null);
  await assert.rejects(n.vuln('503'));
  await assert.rejects(n.debian());
  await assert.rejects(network({ get: async () => ({ results: [] }) }).batch([{}]), /only a part of the queries/);
  await assert.rejects(network({ get: async () => ({ totalResults: 2, vulnerabilities: [] }), gap: 0 }).nvd('a:b'), /only a part of the CVEs/);
});

test('a slow NVD gets 35 minutes; what is left is not checked, and the other sources still count (#2846)', async () => {
  let clock = 0;
  const asked = [];
  const slow = async (url, body, { timeout }) => {
    asked.push(timeout);
    clock += 20 * 60000;
    return { totalResults: 0, vulnerabilities: [] };
  };
  const n = network({ get: slow, gap: 0, now: () => clock });
  assert.deepEqual([await n.nvd('a:a'), await n.nvd('a:b')], [[], []]);
  await assert.rejects(n.nvd('a:c'), /too slow, and its 35 minutes were used up/);
  await assert.rejects(n.nvd('a:d'), /too slow/);
  assert.deepEqual(asked, [60000, 60000], 'nothing is asked once the time is used up');
  const got = await run({ net: net({ nvd: n.nvd }) });
  assert.match(got.unchecked[0].problem, /^not checked: services\.nvd\.nist\.gov was too slow.*: perl:perl$/);
  assert.match(got.security[0].problem, /CVE-2026-8376/);
});

test('every component we ship has a source with a vulnerability to test it by, or a reason why none can see it', () => {
  const list = components(pins(json('renovate.json')));
  const missing = list.filter((c) => !c.ecosystem && !sources.components[c.dep] && !sources.none[c.dep]).map((c) => `${c.owner} (${c.dep})`);
  assert.deepEqual(missing, [], 'add it to scripts/advisory-sources.json: docs/renovate.md, "The audit"');
  const inCrates = [...Object.values(sources.crates).map((c) => c.library).filter(Boolean), ...Object.values({ ...sources.languages, ...sources.bundles }).flatMap((l) => Object.keys(l.parts ?? {}))];
  for (const library of inCrates) assert.ok(sources.components[library], library);
  const deps = new Set([...list.map((c) => c.dep), ...inCrates]);
  for (const dep of [...Object.keys(sources.components), ...Object.keys(sources.none)]) assert.ok(deps.has(dep), `nothing ships ${dep} any more; drop it from scripts/advisory-sources.json`);
  for (const [dep, spec] of Object.entries(sources.components)) {
    const probes = ['osv', 'nvd', 'debian'].flatMap((s) => Object.entries(spec[s] ?? {}));
    assert.ok(probes.length, dep);
    for (const [name, probe] of probes) assert.ok(probe.length === 2 && /^\d/.test(probe[0]) && /^[A-Z]+-/.test(probe[1]), `${dep}: ${name}`);
  }
  for (const [dep, reason] of Object.entries(sources.none)) assert.ok(reason.length > 10 && !sources.components[dep], dep);
  for (const eco of new Set(list.map((c) => c.ecosystem).filter(Boolean))) assert.ok(Object.keys(sources.ecosystems).some((k) => k.startsWith(`${eco}:`)), eco);
});

test('each accepted advisory of a program or library names a component we ship, and a reason', () => {
  const list = components(pins(json('renovate.json')));
  const accepted = json('scripts/accepted-advisories.json').filter((a) => !a.lockfile);
  const { links: linking } = links(root);
  const own = releases(root);
  const pinning = readdirSync(join(root, 'packages')).filter((name) => existsSync(join(root, 'packages', name, 'package/package.json')) && Object.keys(json(`packages/${name}/package/package.json`).dependencies ?? {}).some((d) => d.startsWith('@ai-ecoverse/')));
  const inside = new Set([...rustPackages(root), ...goPackages(root)].map((p) => p.owner).concat(Object.keys({ ...json('scripts/advisory-sources.json').languages, ...json('scripts/advisory-sources.json').bundles }), pinning));
  assert.ok(accepted.length);
  for (const a of accepted) {
    assert.deepEqual(Object.keys(a), ['package', 'component', 'version', 'advisories', 'reason']);
    const makers = list.filter((c) => c.dep === a.component).map((c) => c.owner);
    assert.ok(makers.includes(a.package) || inside.has(a.package) || linking.some((l) => l.owner === a.package && makers.includes(own.get(l.name)?.recipe)), `${a.package} (${a.component})`);
    assert.match(a.version, /^\d/);
    assert.ok(a.advisories.length && a.advisories.every((id) => /^(?:(?:CVE|GHSA|TEMP|PSF|RUSTSEC)-|\d\S* without a number$)/.test(id)) && a.reason.length > 20, a.component);
  }
});

test("pnpm 12.9.1: 'fixed in' is the first version with the fix, 12.10.0, and 12.30.1 is only where we would move to", async () => {
  const repo = 'https://github.com/pnpm/pnpm';
  const range = [{ introduced: '12.0.0' }, { fixed: '12.10.0' }];
  const records = {
    'CVE-2026-145650': { id: 'CVE-2026-145650', aliases: ['GHSA-jg5c-8mvg-5wph'], published: '2026-12-06', affected: [{ ranges: [{ type: 'GIT', repo, events: [], database_specific: { extracted_events: [{ range }] } }] }] },
    'GHSA-jg5c-8mvg-5wph': { id: 'GHSA-jg5c-8mvg-5wph', aliases: ['CVE-2026-145650'], affected: [{ package: { name: 'pnpm', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: range }] }] },
  };
  const ask = (source) => auditAdvisories([{ owner: 'wasi-pnpm', dep: 'pnpm/pnpm', version: '12.9.1' }], {
    config: { ecosystems: {}, none: {}, components: { 'pnpm/pnpm': { osv: { [source]: ['12.0.0', source === repo ? 'CVE-2026-145650' : 'GHSA-jg5c-8mvg-5wph'] } } } },
    net: { batch: async (queries) => queries.map((q) => (q.version && compareUpstream(q.version, '12.10.0') >= 0 ? [] : [source === repo ? 'CVE-2026-145650' : 'GHSA-jg5c-8mvg-5wph'])), vuln: async (id) => records[id] ?? null, nvd: async () => [], debian: async () => ({}) },
    later: () => ['12.10.0', '12.29.0', '12.30.1'], patched: () => new Set(),
  });
  for (const source of [repo, 'npm:pnpm']) assert.deepEqual((await ask(source)).security, [{ name: 'wasi-pnpm (pnpm/pnpm)', problem: '12.9.1 has CVE-2026-145650 (fixed in 12.10.0, we would move to 12.30.1)' }], source);
});

test('the first fix is the latest one the sources give, and never a version that one of them calls affected', () => {
  assert.equal(firstFix(['12.10.0', '12.11.0'], '12.9.1', '12.30.1'), '12.11.0');
  assert.equal(firstFix(['12.10.0'], '12.9.1', '12.30.1', (v) => v === '12.10.0'), '12.30.1');
  assert.equal(firstFix([], '12.9.1', '12.30.1'), '12.30.1');
  assert.equal(firstFix(['13.0.0'], '12.9.1', '12.30.1'), '12.30.1');
});

test("OpenSSL 3.5.9: Debian's entry has no fix for our series, but OSV does, and 3.5.10 is it", async () => {
  const repo = 'https://github.com/openssl/openssl';
  const range = [[{ introduced: '4.0.0' }, { fixed: '4.0.4' }], [{ introduced: '3.5.0' }, { fixed: '3.5.10' }]];
  const vuln = { id: 'CVE-2026-107493', published: '2026-12-01', affected: [{ ranges: [{ type: 'GIT', repo, events: [], database_specific: { extracted_events: range.map((r) => ({ range: r })) } }] }] };
  const got = await auditAdvisories([{ owner: 'a', dep: 'openssl', version: '3.5.9' }], {
    config: { ecosystems: {}, none: {}, components: { openssl: { osv: { [repo]: ['3.5.9', vuln.id] }, debian: { openssl: ['3.5.9', vuln.id] } } } }, later: () => ['3.5.10'], patched: () => new Set(), now: Date.parse('2026-12-25'),
    net: { batch: async (q) => q.map((x) => (x.version === '3.5.10' ? [] : [vuln.id])), vuln: async () => vuln, nvd: async () => [], debian: async () => ({ openssl: { [vuln.id]: { releases: { sid: { status: 'resolved', fixed_version: '4.0.4-1' } } } } }) },
  });
  assert.deepEqual([got.security, got.unfixed], [[{ name: 'a (openssl)', problem: '3.5.9 has CVE-2026-107493 (fixed in 3.5.10)' }], []]);
});

test('an accepted advisory is outdated when its own package was checked, whatever else was not', async () => {
  const entry = { package: 'wasix-perl', component: 'perl', version: '5.42.0', advisories: ['CVE-2026-15534', 'CVE-2020-1'], reason: 'r' };
  const outdated = async (more) => (await run({ accepted: [entry], ...more })).stale.map((s) => `${s.name}: ${s.problem.split(' no longer')[0]}`);
  const gone = ['wasix-perl (perl 5.42.0): CVE-2020-1'];
  assert.deepEqual(await outdated({ notChecked: [{ name: 'js-v86 (v86)', problem: 'not checked: x' }, { name: 'wasix-perl', problem: 'not checked: x' }] }), gone);
  assert.deepEqual(await outdated({ net: net({ debian: down('x') }) }), [], 'its own source is down');
  assert.deepEqual(await outdated({ later: () => ['5.42.1'], notes: async () => ({ found: [], problem: 'no release notes for 5.42.1' }) }), [], 'its own release notes are missing');
  assert.deepEqual(await outdated({ net: net({ vuln: async () => { throw new Error('x'); } }) }), [], 'its own check failed');

  const old = { ...entry, version: '5.41.0' };
  const both = ['wasix-perl (perl 5.41.0): CVE-2020-1'];
  assert.deepEqual(await outdated({ accepted: [old], net: net({ debian: down('x') }) }), both, 'we no longer ship this version');
  for (const gaps of [[{ name: 'wasix-perl (File-Temp)' }], [{ name: 'other (perl)' }]]) assert.deepEqual(await outdated({ accepted: [old], gaps }), both);
  for (const name of ['wasix-perl', 'wasix-perl (perl)', 'wasix-perl (wasix-zlib@1.4.0-1)']) assert.deepEqual(await outdated({ accepted: [old], gaps: [{ name }] }), [], `${name} could not be read`);
  assert.deepEqual(await outdated({ accepted: [old], unread: new Set(['wasix-perl']) }), []);
});

test('when OSV no longer knows one ecosystem, no accepted advisory of a package in it is outdated', async () => {
  const outdated = async (knows) => (await auditAdvisories([{ owner: 'a', dep: 'rsa', version: '0.9.8', ecosystem: 'crates.io' }, { owner: 'b', dep: 'idna', version: '3.4', ecosystem: 'PyPI' }], {
    config: { ecosystems: { 'crates.io:mio': ['0.8.10', 'RUSTSEC-1'], 'PyPI:pillow': ['9.0.0', 'PYSEC-1'] }, none: {}, components: {} }, patched: () => new Set(),
    accepted: [{ package: 'a', component: 'rsa', version: '0.9.8', advisories: ['RUSTSEC-2'], reason: 'r' }, { package: 'b', component: 'idna', version: '3.4', advisories: ['PYSEC-2'], reason: 'r' }],
    net: { batch: async (q) => q.map((x) => (knows[x.package.name] ? [knows[x.package.name]] : [])), vuln: async (id) => ({ id, affected: [] }), debian: async () => ({}) },
  })).stale.map((s) => s.name);
  assert.deepEqual(await outdated({ mio: 'RUSTSEC-1', pillow: 'PYSEC-1' }), ['a (rsa 0.9.8)', 'b (idna 3.4)']);
  assert.deepEqual(await outdated({ pillow: 'PYSEC-1' }), ['b (idna 3.4)']);
});
