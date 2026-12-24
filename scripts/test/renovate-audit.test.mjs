import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ISSUE_TITLE, UNFIXED_TITLE, MISSING_OK, NOT_TRACKED, PRERELEASE_OK, TRACKED_SINCE, audit, auditCrates, blocked, held, judge, lockedCrates, lockfiles, missingPatches, pins, pinsIn, plan, planUnfixed, untracked, waits } from '../renovate-audit.mjs';
import { pinKey } from '../advisories.mjs';
import { recipePins } from './renovate-pins.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const json = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
const renovate = json('renovate.json');
const mainBeforeAudit = json('scripts/test/fixtures/renovate/main-bedb15d6.json');
const workflow = readFileSync(join(root, '.github/workflows/renovate-audit.yml'), 'utf8');

const mainBeforeCoverage = json('scripts/test/fixtures/renovate/main-42ceebf0.json');

const versioning = {
  isVersion: (v) => /^\d/.test(v),
  isStable: (v) => !v.includes('-'),
  equals: (a, b) => a === b,
};
const releases = (...versions) => versions.map((version) => ({ version }));
const pin = (depName) => recipePins(renovate).find((p) => p.depName === depName);
const before = (depName) => recipePins(mainBeforeAudit).find((p) => p.depName === depName);

test('judge names what stops Renovate from following a pin, and passes one it can follow', () => {
  const dep = { depName: 'a/b', currentValue: '1.0.0' };
  assert.equal(judge(dep, { releases: releases('0.9.0', '1.0.0') }, versioning), null);
  assert.equal(judge(dep, { error: 'timeout' }, versioning), 'the lookup failed: timeout');
  for (const none of [undefined, [], releases('latest')]) assert.equal(judge(dep, { releases: none }, versioning), 'Renovate finds no releases');
  assert.equal(judge(dep, { releases: releases('0.9.0', '2.0.0') }, versioning), 'Renovate finds 2 releases, but not the 1.0.0 we ship');
  assert.equal(judge(dep, { releases: releases('1.0.0'), archived: 'a/b' }, versioning), 'a/b is archived, so it gets no new releases');
});

test('judge reports a version Renovate reads as a prerelease, unless prereleases are on or it is listed', () => {
  const dep = { depName: 'a/b', currentValue: '1.0.0-x' };
  const seen = { releases: releases('1.0.0-x', '1.1.0-x') };
  assert.match(judge(dep, seen, versioning), /reads 1\.0\.0-x as a prerelease/);
  assert.match(judge({ ...dep, currentValue: '1.0.0' }, { releases: [{ version: '1.0.0', isStable: false }] }, versioning), /as a prerelease/);
  assert.equal(judge({ ...dep, ignoreUnstable: false }, seen, versioning), null);
  assert.equal(judge({ ...dep, depName: 'vi/websocat' }, seen, versioning), null);
  assert.equal(judge({ ...dep, depName: 'danoon2/Boxedwine' }, { releases: releases('2.0.0') }, versioning), null);
  for (const name of Object.keys(MISSING_OK)) assert.ok(pin(name), `no recipe pins ${name}; drop it from MISSING_OK`);
  for (const name of Object.keys(PRERELEASE_OK)) assert.ok(pin(name), `no recipe pins ${name}; drop it from PRERELEASE_OK`);
});

test('audit skips disabled pins, passes the resolved ignoreUnstable on, and never passes without having checked a pin', async () => {
  const deps = ['git', 'less', 'jq'].map((name) => ({ depName: name, packageFile: `packages/${name}/recipe.yaml`, currentValue: '1.0-1' }));
  const look = async ({ depName }) => ({
    git: { versioning, releases: [] },
    less: { disabled: true },
    jq: { versioning, releases: releases('1.0-1'), config: { ignoreUnstable: false } },
  })[depName];
  assert.deepEqual(await audit(deps, look), { checked: 2, findings: [{ name: 'git (git)', problem: 'Renovate finds no releases' }], waiting: [] });
  assert.deepEqual((await audit([], look)).findings, [{ name: 'renovate.json', problem: 'no pin was checked' }]);
});

test('a pin Renovate may not move, such as those of the numpy stack, is not checked as a pin, but its newer releases still count for the advisories (#2846)', async () => {
  const dep = { depName: 'freetype', currentValue: '2.14.3', packageFile: 'packages/py-matplotlib/recipe.yaml' };
  const later = new Map();
  const report = await audit([dep], async () => ({ disabled: true, later: ['2.15.0'] }), { later });
  assert.deepEqual([report.checked, report.waiting], [0, []]);
  assert.deepEqual([...later], [[pinKey(dep), ['2.15.0']]]);
  let calls = 0;
  const flaky = async () => (calls++ ? { disabled: true, later: ['2.15.0'] } : { disabled: true, error: 'timeout' });
  const names = async (look) => (await audit([dep], look)).findings.map((f) => f.name);
  assert.deepEqual(await names(flaky), ['renovate.json'], 'a second try that works files nothing');
  const down = await audit([dep], async () => ({ disabled: true, error: 'timeout' }));
  assert.deepEqual(down.findings[0], { name: 'py-matplotlib (freetype)', problem: 'the lookup of its newer releases failed, so a security fix may be missing here: timeout' });
});

test('audit looks failing pins up again, one by one after all the others, so one dropped connection files nothing', async () => {
  const deps = ['a', 'b', 'c'].map((name) => ({ depName: name, packageFile: `packages/${name}/recipe.yaml`, currentValue: '1.0' }));
  const calls = [];
  let second = false;
  const look = async ({ depName }) => {
    calls.push(depName);
    return { versioning, releases: depName === 'b' || second ? releases('1.0') : [] };
  };
  const report = await audit(deps, look, { again: async () => { calls.push('again'); second = true; } });
  assert.deepEqual([report.checked, report.findings], [3, []]);
  assert.deepEqual(calls, ['a', 'b', 'c', 'again', 'a', 'c']);
});

const DAY = 864e5;
const start = Date.parse(TRACKED_SINCE);

test('waits counts from the day the oldest waiting release was old enough, and never from before pins were tracked', () => {
  const old = { version: '1.1', date: '2025-01-01T00:00:00Z', days: 7 };
  const recent = { version: '1.2', date: new Date(start + 20 * DAY).toISOString(), days: 7 };
  assert.deepEqual(waits([old, recent], start + 31 * DAY), { version: '1.2', days: 31 });
  assert.deepEqual(waits([old, recent], start + 21 * DAY), { version: '1.1', days: 21 });
  assert.deepEqual(waits([recent], start + 31 * DAY), { version: '1.2', days: 4 });
  assert.deepEqual(waits([{ version: '1.3' }], start + 5 * DAY), { version: '1.3', days: 5 });
  assert.equal(waits([recent], start + 21 * DAY), null);
  assert.equal(waits([], start), null);
});

test('held reports a wait of more than 30 days', () => {
  const newer = [{ version: '0.2.7', date: '2026-11-24T00:00:00Z', days: 7 }];
  assert.equal(held(newer, start + 30 * DAY), null);
  assert.match(held(newer, start + 31 * DAY), /^0\.2\.7 is ready; an update has waited 31 days/);
  assert.equal(held(undefined, start), null);
});

test('audit lists what waits for a tick, one line per package and version, and keeps every newer release for the advisories', async () => {
  const deps = ['a', 'a'].map((name) => ({ depName: 'x/y', datasource: 'github-releases', currentValue: '1.0', packageFile: `packages/${name}/recipe.yaml` }));
  const look = async () => ({ versioning, releases: releases('1.0'), later: ['1.1'], newer: [{ version: '1.1', date: '2026-01-01T00:00:00Z', days: 7 }] });
  const later = new Map();
  const report = await audit(deps, look, { now: start + 40 * DAY, later });
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.waiting.map((f) => f.name), ['a (x/y)']);
  assert.deepEqual([...later], [[pinKey(deps[0]), ['1.1']]]);
});

const DASHBOARD = `## PR Edited (Blocked)

 - [ ] <!-- rebase-branch=renovate/tukaani-project-xz-5.x -->chore(deps): update dependency tukaani-project/xz to v5.8.5
 - [ ] <!-- rebase-branch=renovate/jdx-fnox-1.x -->[chore(deps): update dependency jdx/fnox to v1.53.0](../pull/2779)

## Open

 - [ ] <!-- rebase-branch=renovate/other-1.x -->chore(deps): not blocked

- [ ] <!-- manual job -->Check this box
`;

test('blocked finds an update whose leftover branch has no open pull request (xz 5.8.5), not one with a pull request', () => {
  const found = blocked(DASHBOARD);
  assert.deepEqual(found.map((f) => f.name), ['renovate/tukaani-project-xz-5.x']);
  assert.match(found[0].problem, /xz to v5\.8\.5/);
  assert.deepEqual(blocked(DASHBOARD.replace(/## PR Edited[\s\S]*?(?=## Open)/, '')), []);
  assert.match(blocked('null')[0].problem, /not found/);
});

test('missingPatches lists the official bash patches the recipe does not name', () => {
  const listing = '<a href="bash53-001">bash53-001</a> <a href="bash53-001.sig">x</a> <a href="bash53-002">bash53-002</a> <a href="bash52-037">x</a>';
  assert.match(missingPatches(listing, 'version: "5.3"', '5.3').problem, /name 2 of upstream's patches for 5\.3.*: bash53-001, bash53-002$/);
  assert.match(missingPatches(listing, 'bash53-001', '5.3').problem, /: bash53-002$/);
  assert.equal(missingPatches(listing, 'bash53-001 patches/bash53-002.patch', '5.3'), null);
  assert.equal(missingPatches('<html></html>', '', '5.3'), null);
});

test('plan keeps one issue: it files, updates and closes it, and an audit that did not finish is a finding', () => {
  const open = [{ number: 5, title: 'something else' }, { number: 7, title: ISSUE_TITLE }];
  const bad = { checked: 1, findings: [{ name: 'git (git/git)', problem: 'Renovate finds no releases' }] };
  const good = { checked: 1, findings: [] };
  assert.equal(plan(bad, [], 'RUN').action, 'create');
  assert.match(plan(bad, [], 'RUN').body, /- \*\*git \(git\/git\)\*\*: Renovate finds no releases\n[\s\S]*RUN$/);
  assert.deepEqual([plan(bad, open, 'RUN').action, plan(bad, open, 'RUN').number], ['edit', 7]);
  assert.deepEqual(plan(good, open, 'RUN'), { action: 'close', number: 7, body: 'Every pin is fine again: RUN' });
  assert.deepEqual(plan(good, [], 'RUN'), { action: 'none' });
  const line = [{ name: 'a (x/y)', problem: '1.1 is ready' }];
  assert.match(plan({ ...good, waiting: line }, [], 'RUN').body, /^## Updates that have waited for a tick for more than 30 days\n\n- \*\*a \(x\/y\)\*\*: 1\.1 is ready\n/);
  assert.match(plan({ ...bad, security: line }, [], 'RUN').body, /^## Security fixes we don't ship yet\n[\s\S]*## Pins Renovate can't follow\n/);
  assert.equal(plan({ ...good, security: line }, open, 'RUN').action, 'edit');
  assert.match(plan(null, [], 'RUN').body, /didn't finish.*RUN$/);
  assert.equal(plan(null, open, 'RUN').action, 'edit');
});

test('what no release fixes has an issue of its own, which is rewritten and never closed, and does not keep the first one open (#2846)', () => {
  const open = [{ number: 7, title: ISSUE_TITLE }, { number: 9, title: UNFIXED_TITLE }];
  const report = { checked: 1, findings: [], unfixed: [{ name: 'jq (jqlang/jq)', problem: '1.8.2 has CVE-1 (no release fixes it yet)' }] };
  assert.equal(plan(report, open, 'RUN').action, 'close');
  assert.deepEqual(plan(report, [], 'RUN'), { action: 'none' });
  assert.doesNotMatch(plan({ ...report, findings: [{ name: 'a', problem: 'b' }] }, open, 'RUN').body, /CVE-1/);
  assert.equal(planUnfixed(report, [], 'RUN').action, 'create');
  const { action, number, body } = planUnfixed(report, open, 'RUN');
  assert.deepEqual([action, number], ['edit', 9]);
  assert.match(body, /\n- \*\*jq \(jqlang\/jq\)\*\*: 1\.8\.2 has CVE-1[\s\S]*RUN$/);
  assert.doesNotMatch(body, /may be incomplete/);
  assert.match(planUnfixed({ ...report, unchecked: [{}] }, open, 'RUN').body, /may be incomplete/);
  const empty = { checked: 1, findings: [], unfixed: [] };
  assert.deepEqual([planUnfixed(empty, open, 'RUN').action, planUnfixed(empty, [], 'RUN').action], ['edit', 'none']);
  assert.match(planUnfixed(empty, open, 'RUN').body, /None today\./);
  assert.deepEqual(planUnfixed(null, open, 'RUN'), { action: 'none' }, 'an audit that did not finish leaves the list alone');
});

test('a waiting update moves to its own section, without its CVEs, while an open pull request changes that recipe', () => {
  const report = { checked: 2, findings: [], security: [{ name: 'a (x/y)', problem: '1.0 has CVE-1' }, { name: 'b (x/y)', problem: '1.0 has CVE-1' }], waiting: [{ name: 'a (x/y)', problem: '1.1 is ready' }] };
  const pr = (number, path, login = 'someone', title = 'a 1.1-1') => ({ number, title, author: { login }, files: [{ path }] });
  const recipe = 'packages/a/recipe.yaml';
  const body = plan(report, [], 'RUN', [pr(1, recipe), pr(2, recipe, 'app/renovate', 'update dependency x/y to v1.1 in a'), pr(3, recipe, 'app/renovate', 'update dependency z to v2 in a'), pr(4, 'packages/b/cert/meta.json')]).body;
  assert.match(body, /^## Security fixes we don't ship yet\n\n- \*\*b \(x\/y\)\*\*: 1\.0 has CVE-1\n\n## Security fixes and old updates whose package has an open pull request\n\n- \*\*a \(x\/y\)\*\*: #1, #2\n\nWhat to do/);
  assert.match(plan(report, [], 'RUN').body, /- \*\*a \(x\/y\)\*\*: 1\.0 has CVE-1\n/);
});

const LOCK = (...crates) => `version = 4\n${crates.map(([name, version, source = 'registry+https://github.com/rust-lang/crates.io-index']) => `\n[[package]]\nname = "${name}"\nversion = "${version}"\n${source ? `source = "${source}"\n` : ''}`).join('')}`;
const vuln = (id, name, events, { aliases = [], informational = null } = {}) => ({ id, aliases, affected: [{ package: { name, ecosystem: 'crates.io' }, ranges: [{ type: 'SEMVER', events }], database_specific: { informational } }] });
const osvOf = (vulns) => async (path, body) => (body ? { results: body.queries.map((q) => ({ vulns: vulns.filter((v) => v.affected[0].package.name === q.package.name).map(({ id }) => ({ id })) })) } : vulns.find((v) => path === `vulns/${v.id}`));

test('the lockfiles are the shared crates\' and those of recipes that are not retired, and each names its crates', () => {
  const locks = lockfiles();
  assert.deepEqual(locks.map((l) => l.name).filter((n) => ['crates', 'wasi-dig', 'wasi-hf'].includes(n)), ['crates', 'wasi-dig']);
  for (const { file, text } of locks) assert.ok(lockedCrates(text).length > 10 && lockedCrates(text).every((c) => c.name && c.version), file);
});

test('auditCrates names each vulnerable crate once, with the version that fixes all of it', async () => {
  const api = osvOf([
    vuln('GHSA-1', 'url', [{ introduced: '0.0.0-0' }, { fixed: '2.5.9' }], { aliases: ['RUSTSEC-1'] }),
    vuln('RUSTSEC-1', 'url', [{ introduced: '0.0.0-0' }, { fixed: '2.5.9' }]),
    vuln('RUSTSEC-2', 'url', [{ introduced: '0.0.0-0' }, { fixed: '1.0.5' }, { introduced: '2.0.0' }, { fixed: '2.10.0' }]),
    vuln('RUSTSEC-3', 'mio', [{ introduced: '0.0.0-0' }]),
    vuln('RUSTSEC-4', 'old', [{ introduced: '0.0.0-0' }], { informational: 'unmaintained' }),
  ]);
  const got = await auditCrates([{ name: 'a', file: 'packages/a/Cargo.lock', text: LOCK(['url', '2.5.8'], ['mio', '1.0.3+wasix.1', ''], ['old', '1.0.0'], ['fine', '1.0.0']) }], api, []);
  assert.deepEqual(got, {
    checked: 4,
    accepted: 0,
    crates: [{ name: 'a (url)', problem: '2.5.8 has RUSTSEC-1, RUSTSEC-2; fixed in 2.10.0' }, { name: 'a (mio)', problem: '1.0.3 has RUSTSEC-3; no fixed version for RUSTSEC-3 yet' }],
    stale: [],
    unchecked: [],
  });
});

test('a lockfile OSV did not answer for is reported as not checked, never as clean, and the others are still checked', async () => {
  const one = [{ name: 'a', file: 'packages/a/Cargo.lock', text: LOCK(['url', '2.5.8']) }];
  const fine = osvOf([]);
  const down = async () => { throw new Error('api.osv.dev answered 503'); };
  const noDetails = async (path, body) => (body ? { results: [{ vulns: [{ id: 'RUSTSEC-1' }] }] } : down());
  for (const [locks, api, why] of [
    [one, down, 'api.osv.dev answered 503'],
    [one, noDetails, 'api.osv.dev answered 503'],
    [one, async () => ({ results: [] }), 'OSV answered only a part of the crates'],
    [one, async () => ({ results: [{ next_page_token: 'x' }] }), 'OSV answered only a part of the crates'],
    [[{ ...one[0], text: '' }], fine, 'no crate found in it'],
    [[{ ...one[0], text: LOCK(['fork', '1.0.0', 'git+https://example.org/fork']) }], fine, 'fork 1.0.0 not from crates.io'],
  ]) {
    const got = await auditCrates([...locks, { name: 'b', file: 'packages/b/Cargo.lock', text: LOCK(['x', '1.0.0']) }], api === down || api === noDetails ? async (path, body) => (body?.queries[0].package.name === 'x' ? { results: [{}] } : api(path, body)) : fine === api ? fine : async (path, body) => (body.queries[0].package.name === 'x' ? { results: [{}] } : api(path, body)), [{ lockfile: 'packages/a/Cargo.lock', crate: 'url', version: '2.5.8', advisories: ['RUSTSEC-9'], reason: 'r' }]);
    assert.deepEqual(got.unchecked, [{ name: 'packages/a/Cargo.lock', problem: `not checked: ${why}` }], why);
    assert.deepEqual([got.crates, got.stale], [[], []]);
    const { action, body } = plan({ checked: 1, findings: [], ...got }, [{ number: 7, title: ISSUE_TITLE }], 'RUN');
    assert.equal(action, 'edit');
    assert.match(body, /^## Not checked, so not known to be safe\n\n- \*\*packages\/a\/Cargo\.lock\*\*: not checked: /);
  }
});

test('an accepted advisory counts only for its lockfile, crate, version and id, and is reported once it matches nothing', async () => {
  const everything = [{ introduced: '0.0.0-0' }, { fixed: '3.0.0' }];
  const api = osvOf([vuln('RUSTSEC-1', 'url', everything), vuln('RUSTSEC-2', 'url', everything), vuln('RUSTSEC-3', 'mio', everything)]);
  const file = 'packages/a/Cargo.lock';
  const locks = [{ name: 'a', file, text: LOCK(['url', '2.5.8'], ['mio', '1.0.3+wasix.1']) }];
  const url = { lockfile: file, crate: 'url', version: '2.5.8', advisories: ['RUSTSEC-1'], reason: 'r' };
  const mio = { lockfile: file, crate: 'mio', version: '1.0.3+wasix.1', advisories: ['RUSTSEC-3'], reason: 'r' };
  const run = async (...accepted) => auditCrates(locks, api, accepted);

  const good = await run({ ...url, advisories: ['RUSTSEC-1', 'RUSTSEC-2'] }, mio);
  assert.deepEqual(good, { checked: 2, accepted: 3, crates: [], stale: [], unchecked: [] });
  assert.deepEqual(plan({ checked: 1, findings: [], ...good }, [], 'RUN'), { action: 'none' });
  assert.deepEqual((await run(url, mio)).crates, [{ name: 'a (url)', problem: '2.5.8 has RUSTSEC-2; fixed in 3.0.0' }], 'a new advisory shows up');

  for (const other of [{ version: '1.0.3' }, { version: '1.0.2+wasix.1' }, { crate: 'url' }, { lockfile: 'packages/b/Cargo.lock' }, { advisories: ['RUSTSEC-2'] }]) {
    const entry = { ...mio, ...other };
    const got = await run({ ...url, advisories: ['RUSTSEC-1', 'RUSTSEC-2'] }, entry);
    assert.deepEqual(got.crates.map((c) => c.name), ['a (mio)'], JSON.stringify(other));
    assert.deepEqual(got.stale, [{ name: `${entry.lockfile} (${entry.crate} ${entry.version})`, problem: `${entry.advisories[0]} no longer applies; remove it from scripts/accepted-advisories.json` }]);
  }

  const stale = await run({ ...url, advisories: ['RUSTSEC-1', 'RUSTSEC-2', 'RUSTSEC-9'] }, mio);
  const { action, body } = plan({ checked: 1, findings: [], ...stale }, [{ number: 7, title: ISSUE_TITLE }], 'RUN');
  assert.equal(action, 'edit');
  assert.match(body, /^## Accepted advisories that match nothing any more\n\n- \*\*packages\/a\/Cargo\.lock \(url 2\.5\.8\)\*\*: RUSTSEC-9 no longer applies/);
});

test('each accepted advisory names a lockfile the audit reads, a crate, a version and a reason', () => {
  const list = JSON.parse(readFileSync(join(root, 'scripts/accepted-advisories.json'), 'utf8'));
  const read = lockfiles().map((l) => l.file);
  for (const a of list.filter((a) => a.lockfile)) {
    assert.deepEqual(Object.keys(a), ['lockfile', 'crate', 'version', 'advisories', 'reason']);
    assert.ok(read.includes(a.lockfile), a.lockfile);
    assert.ok(a.crate && /^\d/.test(a.version) && a.reason.length > 20, a.crate);
    assert.ok(a.advisories.length && a.advisories.every((id) => /^(?:RUSTSEC|GHSA|CVE)-/.test(id)), a.crate);
  }
});

test('a vulnerable crate has its own section, and moves on with an open pull request for that lockfile', () => {
  const report = { checked: 1, findings: [], crates: [{ name: 'crates (tokio)', problem: '1.0.0 has RUSTSEC-1; fixed in 1.0.1' }] };
  assert.match(plan(report, [], 'RUN').body, /^## Crates in our own lockfiles with a known vulnerability\n\n- \*\*crates \(tokio\)\*\*: 1\.0\.0 has RUSTSEC-1; fixed in 1\.0\.1\n/);
  const pr = { number: 9, title: 'update rust crate tokio to v1.0.1', author: { login: 'app/renovate' }, files: [{ path: 'crates/Cargo.lock' }] };
  assert.match(plan(report, [], 'RUN', [pr]).body, /has an open pull request\n\n- \*\*crates \(tokio\)\*\*: #9\n/);
});

test('the pins that found nothing read a source with their releases; the recipes\' own lines are unchanged (#2800)', () => {
  const want = {
    'git/git': 'custom.git',
    'gwsw/less': 'github-tags',
    'https://git.savannah.gnu.org/git/which.git': 'custom.which',
    'file/file': 'custom.file',
    'ziglang/zig': 'custom.zig',
    'microsoft/typescript-go': 'npm',
  };
  for (const [name, datasource] of Object.entries(want)) assert.equal(pin(name).datasource, datasource, name);
  assert.equal(pin('microsoft/typescript-go').packageName, 'typescript');
  assert.equal(new RegExp(pin('microsoft/typescript-go').extractVersion).exec('7.1.2').groups.version, '7.1.2');
  for (const { datasource } of recipePins(renovate)) {
    if (datasource.startsWith('custom.')) assert.ok(renovate.customDatasources[datasource.slice('custom.'.length)], datasource);
  }
});

const rule = (key, value) => renovate.packageRules.find((r) => r[key]?.includes(value) && !('enabled' in r));

test('less takes only versions released for general use, from 713 on (CVE-2026-145754)', () => {
  const { extractVersion } = pin('gwsw/less');
  const tags = ['v716', 'v714', 'v710-rel', 'v710', 'v668-rel'];
  assert.deepEqual(tags.map((t) => new RegExp(extractVersion).exec(t)?.groups.version).filter(Boolean), ['710', '668']);
  assert.equal(rule('matchDepNames', 'gwsw/less').allowedVersions, '>=713');
});

test("wasi-uv takes uv 0.13's releases and waits for a worker from 0.14 on, whose default cache counts hard links", () => {
  assert.equal(pin('astral-sh/uv').currentValue.split('.').slice(0, 2).join('.'), '0.13');
  const allowed = new RegExp(rule('matchDepNames', 'astral-sh/uv').allowedVersions.slice(1, -1));
  assert.deepEqual(['0.13.17', '0.13.18', '0.14.0', '0.14.1', '0.130.0', '1.0.0'].filter((v) => allowed.test(v)), ['0.13.17', '0.13.18']);
});

test('wasi-llvm reads llvmorg tags and stays on 22.x, picocom\'s months are versions, unkernel\'s builds are offered', () => {
  const llvm = pin('llvm/llvm-project');
  const tags = ['llvmorg-23.1.8', 'llvmorg-22.1.8', 'llvmorg-22.1.0-rc1', 'llvmorg-21.1.8', 'llvmorg-21-init'];
  const read = tags.map((t) => new RegExp(llvm.extractVersion).exec(t)?.groups.version).filter(Boolean);
  assert.deepEqual(read, ['23.1.8', '22.1.8', '21.1.8']);
  const allowed = new RegExp(rule('matchDepNames', 'llvm/llvm-project').allowedVersions.slice(1, -1));
  assert.deepEqual(read.filter((v) => allowed.test(v)), ['22.1.8']);
  const picocom = pin('wsakernel/picocom');
  assert.match(picocom.versioning, /^regex:/);
  assert.deepEqual({ ...new RegExp(picocom.versioning.slice('regex:'.length)).exec(picocom.currentValue).groups }, { major: picocom.currentValue.slice(0, 4), minor: picocom.currentValue.slice(5) });
  assert.equal(rule('matchPackageNames', 'unkernel').ignoreUnstable, false);
});

test('NEGATIVE: main\'s renovate.json before this change reads git and less from releases they don\'t have, and zig and TypeScript from repositories they left', () => {
  assert.equal(before('git/git').datasource, 'github-releases');
  assert.equal(before('gwsw/less').datasource, 'github-releases');
  assert.equal(before('ziglang/zig').datasource, 'github-releases');
  assert.equal(before('microsoft/typescript-go').packageName, 'microsoft/typescript-go');
  assert.equal(before('llvm/llvm-project').extractVersion, undefined);
  assert.equal(before('wsakernel/picocom').versioning, undefined);
  assert.equal(new RegExp(before('file/file').extractVersion).exec('FILE5_48').groups.version, '5_48');
  assert.ok(pins(mainBeforeAudit).length > 90);
});

test('every active recipe and bundled source is tracked, or is in NOT_TRACKED with a reason that still applies (#2800)', () => {
  assert.deepEqual(untracked(renovate), [], 'add a # renovate: line above version:, a custom manager in renovate.json, or an entry with a reason in scripts/renovate-audit.mjs');
  for (const [name, reason] of Object.entries(NOT_TRACKED)) assert.ok(reason.length > 10, name);
});

test('NEGATIVE: main\'s renovate.json before this change tracks neither ruby, openssh and pnpm nor the libraries bundled in python and gnupg', () => {
  const missing = untracked(mainBeforeCoverage).map((f) => f.name);
  for (const name of ['wasix-ruby', 'wasix-openssh', 'wasix-gnupg', 'wasi-pnpm', 'wasi-gh', 'screen', 'nano', 'wasix-python/sqlite', 'wasix-python/xz', 'wasix-ruby/libyaml', 'py-pillow/freetype']) assert.ok(missing.includes(name), name);
});

const recipe = (name, text, file = 'recipe.yaml') => ({ name, file, packageFile: `packages/${name}/${file}`, text });
const names = (list, reasons = {}) => untracked(renovate, list, reasons).map((f) => f.name);

test('untracked reports a recipe, a bundled source and a download in build.sh that nothing tracks', () => {
  const bare = 'name: x\nbuilder: host\nversion: "1.0"\nsource:\n  url: "https://example.org/x-{{version}}.tar.gz"\n';
  assert.deepEqual(names([recipe('x', bare)]), ['x']);
  assert.deepEqual(names([recipe('x', bare.replace('version:', '# renovate: datasource=github-tags depName=a/x\nversion:'))]), []);
  assert.deepEqual(names([recipe('x', bare.replace('host', 'retired'))]), []);
  assert.deepEqual(names([recipe('x', bare)], { x: 'a reason' }), []);
  const sources = `${bare}sources:\n  libyaml:\n    url: "https://github.com/yaml/libyaml/releases/download/0.2.5/yaml-0.2.5.tar.gz"\n  data:\n    url: "https://example.org/data-{{version}}.tar.gz"\n  ours:\n    url: "https://registry.npmjs.org/@ai-ecoverse/wasix-zlib/-/wasix-zlib-1.3.1-3.tgz"\n  text:\n    url: "https://example.org/v1.2/LICENSE"\n  other:\n    version: "2.0"\n    url: "https://example.org/other-{{version}}.tar.gz"\ndependencies:\n  build: []\n`;
  assert.deepEqual(names([recipe('x', sources)]), ['x', 'x/other']);
  assert.deepEqual(names([recipe('x', sources)], { x: 'a reason', 'x/*': 'a reason' }), []);
  const patch = `${bare}sources:\n  bash53-001:\n    url: "https://mirrors.kernel.org/gnu/bash/bash-5.3-patches/bash53-001"\n`;
  assert.deepEqual(names([recipe('x', patch)], { x: 'a reason' }), [], 'missingPatches follows these');
  const build = 'homescoop_fetch https://example.org/lib-1.2.tar.gz abc\nhomescoop_fetch "$SRC_URL" "$SRC_SHA"\n';
  assert.deepEqual(untracked(renovate, [recipe('x', build, 'build.sh')], {}), [{ name: 'x/build.sh', problem: 'nothing tracks https://example.org/lib-1.2.tar.gz' }]);
  assert.deepEqual(names([recipe('x', `LIBS=(\n  "libother 1.2 ${'a'.repeat(64)}"\n)\n`, 'build.sh')]), ['x/build.sh']);
});

test('untracked reports an entry of NOT_TRACKED that nothing needs any more', () => {
  assert.deepEqual(untracked(renovate, [], { gone: 'a reason' }), [{ name: 'gone', problem: 'is in NOT_TRACKED, but no recipe needs it any more' }]);
});

test('untracked reports a toolchain version that nothing tracks, and leaves its sha256 pins alone', () => {
  const own = 'name: x\nsource:\n  in-tree: "src"\n';
  assert.deepEqual(names([recipe('x', `${own}toolchain:\n  go: "1.27.5"\n  go_sha256_linux_x64: "abc"\n`)]), []);
  assert.deepEqual(names([recipe('x', `${own}toolchain:\n  rust: "1.98.1"\n`)]), ['x/toolchain.rust']);
  assert.deepEqual(names([recipe('x', `${own}toolchain:\n  rust: "1.98.1"\n`)], { '*/toolchain.rust': 'a reason' }), []);
});

test('a wasi-sdk bump keeps the recipes\' 34.0 spelling, and Emscripten is read from the installer\'s comment', () => {
  const text = 'toolchain:\n  wasi-sdk: "34.0"\n';
  const [sdk] = pinsIn(renovate, 'packages/wasi-uv/recipe.yaml', text);
  assert.equal(sdk.currentValue, '34');
  assert.equal(text.replace(text.slice(sdk.at, sdk.end), text.slice(sdk.at, sdk.end).replaceAll('34', '35')), 'toolchain:\n  wasi-sdk: "35.0"\n');
  const [emsdk] = pins(renovate).filter((p) => p.packageFile === 'scripts/install-emsdk.sh');
  assert.match(readFileSync(join(root, emsdk.packageFile), 'utf8'), new RegExp(`^# emscripten-releases hash for ${emsdk.currentValue.replaceAll('.', '\\.')} `, 'm'));
});

test('GnuPG\'s libraries are tracked in build.sh and, once they move there, in recipe.yaml', () => {
  const build = pinsIn(renovate, 'packages/wasix-gnupg/build.sh', `LIBS=(\n  "libgcrypt 1.12.4 ${'a'.repeat(64)}"\n)\n`);
  const moved = pinsIn(renovate, 'packages/wasix-gnupg/recipe.yaml', 'sources:\n  libgcrypt:\n    version: "1.12.4"\n    url: "https://gnupg.org/ftp/gcrypt/libgcrypt/libgcrypt-{{version}}.tar.bz2"\n');
  for (const [dep] of [build, moved]) assert.deepEqual([dep.depName, dep.currentValue, dep.datasource], ['libgcrypt', '1.12.4', 'custom.gnupg']);
});

test('aws-cli\'s urllib3 and docutils are tracked on PyPI, each other wheel says why not, and nothing excuses these two', () => {
  const text = readFileSync(join(root, 'packages/aws-cli/recipe.yaml'), 'utf8');
  const found = pinsIn(renovate, 'packages/aws-cli/recipe.yaml', text).filter((p) => p.depType === 'bundled-source');
  assert.deepEqual(found.map((p) => [p.depName, p.datasource]), [['docutils', 'pypi'], ['urllib3', 'pypi']]);
  for (const p of found) assert.ok(text.slice(p.at, p.end).includes(`/${p.depName}-${p.currentValue}-`), p.depName);
  const aws = (config) => untracked(config, [recipe('aws-cli', text)]).filter((f) => f.name.startsWith('aws-cli')).map((f) => f.name);
  assert.deepEqual(aws(renovate), []);
  assert.deepEqual(aws(mainBeforeCoverage), ['aws-cli/docutils', 'aws-cli/urllib3'], 'NEGATIVE: the config before this change');
});

test('a version: above a bundled release\'s URL is inside the text Renovate rewrites, so both move', () => {
  const text = 'sources:\n  libde265:\n    version: "1.1.3"\n    url: "https://github.com/strukturag/libde265/releases/download/v1.1.3/libde265-1.1.3.tar.gz"\n';
  const [dep] = pinsIn(renovate, 'packages/libheif/recipe.yaml', text);
  assert.equal(text.slice(dep.at, dep.end).match(/1\.1\.3/g).length, 3);
});

test('renovate-audit.yml has no secrets and no publish rights, only its report job may write issues, and Renovate runs without install scripts', () => {
  assert.doesNotMatch(workflow, /secrets\.|id-token|contents: write|pull_request|packages:/);
  assert.match(workflow, /^permissions: \{\}$/m);
  const [auditJob, report] = workflow.split(/^ {2}report:$/m);
  assert.doesNotMatch(auditJob, /: write/);
  assert.deepEqual([...report.matchAll(/^ +(\S+: write)$/gm)].map(([, p]) => p), ['issues: write']);
  assert.doesNotMatch(report, /npm (install|ci)/);
  assert.match(auditJob, /RENOVATE: \d+\.\d+\.\d+\n\s+run: npm install .*--ignore-scripts .*"renovate@\$RENOVATE"/);
  assert.match(auditJob, /gate\.mjs renovate-audit -- node scripts\/renovate-audit\.mjs/);
});
