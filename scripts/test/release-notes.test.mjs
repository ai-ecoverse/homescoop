import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auditAdvisories } from '../advisories.mjs';
import { noteReader, numbers, repoOf, saysSecurity, sections, tagged } from '../release-notes.mjs';

const sources = JSON.parse(readFileSync(new URL('../advisory-sources.json', import.meta.url), 'utf8')).notes;
const answer = (pages) => async (url) => {
  const body = Object.entries(pages).find(([start]) => String(url).startsWith(start))?.[1];
  return body === undefined ? new Response('', { status: 404 }) : new Response(typeof body === 'string' ? body : JSON.stringify(body));
};
const reader = (pages, more = {}) => noteReader({ sources, fetcher: answer(pages), wait: 0, token: '', ...more });
const ids = (r) => r.found.map((f) => `${f.id} ${f.fix}`);

const PHP = `<h3>Version 8.5.14</h3><ul><li>Fixed <a href="x">GHSA-6mvj-rw88-vq2q</a> (Use after free). (CVE-2026-151113)</li>
<li>Fixed GHSA-q3c8-9r63-7m6r.</li></ul>
<h3>Version 8.5.13</h3><ul><li>Fixed CVE-2026-100001.</li></ul>
<h3>Version 8.4.29</h3><ul><li>Fixed GHSA-6mvj-rw88-vq2q (CVE-2026-151113).</li></ul>`;
const PNPM = [
  { tag_name: 'v12.27.0', body: 'Updated tar: GHSA-7c32-79xj-j3jp.' },
  { tag_name: 'v11.29.1', body: 'Backport of GHSA-7c32-79xj-j3jp.' },
  { tag_name: 'v12.10.0', body: 'This release adds a linker. It also carries several security fixes.' },
  { tag_name: 'v12.9.1', body: 'Bug fixes.' },
];
const GH = [
  { tag_name: 'v2.106.0', body: '- GHSA-3j6c-526c-w465\n- GHSA-45h6-2fh4-pr93' },
  { tag_name: 'v2.103.0', body: 'Expiring tokens.' },
  { tag_name: 'v2.102.0', body: 'GHSA-aaaa-bbbb-cccc' },
];

test('php 8.5.13: the ChangeLog of 8.5.14 names what the release page leaves out, although 8.4.29 has it too', async () => {
  const got = await reader({ 'https://www.php.net/ChangeLog-8.php': PHP })({ dep: 'php/php-src', version: '8.5.13' }, ['8.5.14']);
  assert.deepEqual(ids(got), ['CVE-2026-151113 8.5.14', 'GHSA-q3c8-9r63-7m6r 8.5.14']);
  assert.deepEqual([got.problem, got.silent], [undefined, []]);
});

test('OpenSSH announces 10.7 and 10.7p1 in one heading, and libksba has a NEWS file', async () => {
  const at = (v, own = '') => `<h3><a href='txt/release-${v}' id='${v}'>OpenSSH ${v}</a>${own && `/<a href='txt/release-${v}' id='${own}'>${own}</a>`} (2026-12-28)</h3>`;
  const page = `${at('10.7', '10.7p1')}\nCVE-2026-100007\n${at('10.6p2')}\nCVE-2026-100006\n${at('10.6', '10.6p1')}\nCVE-2026-100005`;
  const news = 'Noteworthy changes in version 1.9.3 (2026-12-28) [C25/A17/R3]\n * Fix a bug. [CVE-2026-100009]\n\nNoteworthy changes in version 1.9.2 (2026-12-07) [C25/A17/R2]\n * CVE-2026-100008';
  const read = reader({ [sources.openssh.url]: page, [sources.libksba.url]: news });
  const openssh = await read({ dep: 'openssh', version: '10.6p2' }, ['10.7p1']);
  const libksba = await read({ dep: 'libksba', version: '1.9.2' }, ['1.9.3']);
  assert.deepEqual([ids(openssh), openssh.problem], [['CVE-2026-100007 10.7p1'], undefined]);
  assert.deepEqual([ids(libksba), libksba.problem], [['CVE-2026-100009 1.9.3'], undefined]);
});

test('pnpm 12.9.1 and gh 2.102.0: GitHub releases between ours and the newest, whatever a backport in another series says', async () => {
  const read = reader({ 'https://api.github.com/repos/pnpm/pnpm/releases': PNPM, 'https://api.github.com/repos/cli/cli/releases': GH }, { repos: new Map([['pnpm/pnpm', 'pnpm/pnpm'], ['cli/cli', 'cli/cli']]) });
  const pnpm = await read({ dep: 'pnpm/pnpm', version: '12.9.1' }, ['12.10.0', '12.27.0']);
  assert.deepEqual([ids(pnpm), pnpm.silent, pnpm.problem], [['GHSA-7c32-79xj-j3jp 12.27.0'], ['12.10.0'], undefined]);
  assert.deepEqual(ids(await read({ dep: 'cli/cli', version: '2.102.0' }, ['2.103.0', '2.106.0'])), ['GHSA-3j6c-526c-w465 2.106.0', 'GHSA-45h6-2fh4-pr93 2.106.0']);
});

test('what cannot be read is said, never taken for fine', async () => {
  const none = reader({});
  await assert.rejects(none({ dep: 'php/php-src', version: '8.5.13' }, ['8.5.14']), /www\.php\.net answered 404/);
  assert.match((await none({ dep: 'new', version: '1' }, ['2'])).problem, /nothing names a page/);
  assert.equal((await reader({ 'https://www.php.net/': PHP })({ dep: 'php/php-src', version: '8.5.13' }, ['8.5.14', '8.5.15'])).problem, 'no release notes for 8.5.15');
  assert.equal((await reader({ 'https://www.php.net/': '<h2>a new layout</h2>' })({ dep: 'php/php-src', version: '8.5.13' }, ['8.5.14'])).problem, 'no release notes for 8.5.14');
  assert.equal((await noteReader({ sources: { a: { unread: true } } })({ dep: 'a', version: '1' }, ['2'])).problem, 'its release notes are not read');
  assert.deepEqual(await none({ dep: 'go', version: '1.26.12' }, ['1.27.0']), { found: [] });
});

test('curl has a page of what is wrong with each version, and 8.23.0 is asked about under its own', async () => {
  const got = await reader({ 'https://curl.se/docs/vuln-8.23.0.html': '<td>CVE-2026-125700</td>' })({ dep: 'curl', version: '8.23.0' }, ['8.24.0']);
  assert.deepEqual([ids(got), got.problem], [['CVE-2026-125700 8.24.0'], undefined]);
});

test('vim has no release notes, so its commits are read, each for itself', async () => {
  const commits = ['patch 9.2.1537: [security]: CVE-2026-155334\n\nin the C completion', 'patch 9.2.1538: xxd: CVE-2026-155335'].map((message) => ({ commit: { message } }));
  const page = 'https://api.github.com/repos/vim/vim/compare/v9.2.1536...v9.2.1538';
  const read = (total) => reader({ [`${page}?per_page=100&page=1`]: { total_commits: total, commits }, [page]: { total_commits: total, commits: [] } });
  const got = await read(2)({ dep: 'vim/vim', version: '9.2.1536' }, ['9.2.1537', '9.2.1538']);
  assert.deepEqual(got.found.filter((f) => /\bxxd\b/.test(f.text)).map((f) => f.id), ['CVE-2026-155335']);
  await assert.rejects(read(3)({ dep: 'vim/vim', version: '9.2.1536' }, ['9.2.1538']), /only 2 of 3 commits/);
});

test('a release counts as a security release only when it says so of itself', () => {
  for (const yes of ['This is a security release.', 'This release consists of fixes to multiple security vulnerabilities because', 'It also carries several security fixes, including one', '* Security fixes by @someone', 'Fixes a security issue in the parser', 'Refuse such addresses.  [CPANSec]']) assert.ok(saysSecurity(yes), yes);
  for (const no of ['pnpm audit reports security advisories', 'and thus did not pose a security risk', 'This is not a security release', "improves uv's default security posture", 'v1 will keep receiving bug fixes and security patches', 'zlib was upgraded, which fixes multiple bugs and security issues', 'Reword security guarantees']) assert.ok(!saysSecurity(no), no);
});

test('numbers pairs a GHSA with its CVE; tags and headings give the versions', () => {
  assert.deepEqual(numbers('GHSA-6mvj-rw88-vq2q / CVE-2026-151113\ncve-2026-151113\nGHSA-Q3C8-9r63-7m6r, CVE-2026-1001, CVE-2026-1002'), ['CVE-2026-151113', 'GHSA-q3c8-9r63-7m6r', 'CVE-2026-1001', 'CVE-2026-1002']);
  assert.ok(tagged('v3_4_13', '3.4.13') && tagged('llvmorg-23.1.8', '23.1.8') && tagged('v1.54.0', 'v1.54.0'));
  assert.ok(!tagged('v12.10.0', '2.10.0') && !tagged('v2.10.0', '10.0'));
  assert.equal(repoOf('https://github.com/a/b.git'), 'a/b');
  assert.equal(repoOf('https://git.savannah.gnu.org/git/coreutils'), undefined);
  assert.deepEqual([...sections('* 2\nx\n* 1\ny', '^\\* (\\d)').keys()], ['2', '1']);
  for (const [dep, s] of Object.entries(sources)) {
    assert.ok(s.none || s.commits || (s.url ?? s.affected)?.startsWith('https://'), dep);
    if (s.heading) new RegExp(s.heading, 'gm');
  }
});

test('the audit lists what the notes name under the known vulnerabilities, unless a database clears our version or it is accepted', async () => {
  const osv = 'https://github.com/a/a';
  const record = { id: 'CVE-2026-1003', published: '2026-12-01', affected: [{ ranges: [{ type: 'GIT', repo: osv, events: [], database_specific: { extracted_events: [{ range: [{ introduced: '2.0.0' }, { fixed: '2.0.5' }] }] } }] }] };
  const run = (notes, more = {}) => auditAdvisories([{ owner: 'a', dep: 'a', version: '1.0.0' }], {
    config: { ecosystems: {}, none: {}, components: { a: { osv: { [osv]: ['0.1.0', 'CVE-1'] } } } },
    net: { batch: async (q) => q.map((x) => (x.version === '0.1.0' ? ['CVE-1'] : [])), vuln: async (id) => (id === record.id ? record : id === 'GHSA-aaaa-aaaa-aaaa' ? { id, aliases: ['CVE-2026-1001'] } : null), nvd: async () => [], debian: async () => ({}) },
    later: () => ['1.1.0', '1.2.0'], patched: () => new Set(), notes, ...more,
  });
  const found = [{ id: 'GHSA-aaaa-aaaa-aaaa', fix: '1.1.0', text: '' }, { id: 'GHSA-bbbb-bbbb-bbbb', fix: '1.2.0', text: '' }, { id: 'CVE-2026-1003', fix: '1.2.0', text: '' }];
  const got = await run(async () => ({ found, silent: ['1.2.0'] }));
  assert.deepEqual(got.unchecked, []);
  const outside = await auditAdvisories([{ owner: 'b', dep: 'b', version: '1.0.0' }], { config: { ecosystems: {}, none: { b: 'no database knows it' }, components: {} }, net: { batch: async () => [], vuln: async () => null, debian: async () => ({}) }, later: () => ['1.1.0'], patched: () => new Set(), notes: async () => ({ found: [{ id: 'GHSA-cccc-cccc-cccc', fix: '1.1.0', text: '' }], problem: 'x' }) });
  assert.deepEqual([outside.security.length, outside.unchecked.length], [1, 1], 'also for a component that no database knows');
  assert.deepEqual(got.security, [{ name: 'a (a)', problem: '1.0.0 has CVE-2026-1001 (fixed in 1.1.0, we would move to 1.2.0); GHSA-bbbb-bbbb-bbbb (fixed in 1.2.0); 1.2.0 says that it fixes security problems, without a number' }]);
  assert.equal((await run(async () => ({ found: [], silent: ['1.1.0', '1.2.0'] }))).security[0].problem, '1.0.0 is behind: 1.1.0, 1.2.0 say that they fix security problems, without a number');
  const accepted = [{ package: 'a', component: 'a', version: '1.0.0', advisories: ['CVE-2026-1001', 'GHSA-bbbb-bbbb-bbbb', '1.2.0 without a number'], reason: '' }];
  const clean = await run(async () => ({ found, silent: ['1.2.0'] }), { accepted });
  assert.deepEqual([clean.security, clean.stale], [[], []]);
  assert.deepEqual((await run(async () => ({ found: [], problem: 'no release notes for 1.2.0' }))).unchecked, [{ name: 'a (a)', problem: 'not checked: no release notes for 1.2.0' }]);
  assert.deepEqual((await run(async () => { throw new Error('x answered 503'); })).unchecked, [{ name: 'a (a)', problem: 'not checked: its release notes: x answered 503' }]);
});

test('Perl modules: libnet names its security fixes only with [CPANSec]', async () => {
  const page = 'Revision history\n\n3.20 Development\n\n3.19 2026-12-24\n\n    - Refuse such addresses.  [CPANSec]\n\n3.18 2026-12-12\n\n    - Validate the peer.  [CVE-2026-140091]\n';
  const notes = reader({ 'https://raw.githubusercontent.com/steve-m-hay/perl-libnet/': page });
  assert.deepEqual(await notes({ dep: 'Net::FTP', version: '3.18' }, ['3.19']), { found: [], silent: ['3.19'] });
  assert.deepEqual(ids(await notes({ dep: 'Net::FTP', version: '3.17' }, ['3.18'])), ['CVE-2026-140091 3.18']);
});
