import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit, blocked, ISSUE_TITLE, judge, missingPatches, pins, plan, PRERELEASE_OK } from '../renovate-audit.mjs';
import { recipePins } from './renovate-pins.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const json = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
const renovate = json('renovate.json');
const mainBeforeAudit = json('scripts/test/fixtures/renovate/main-bedb15d6.json');
const workflow = readFileSync(join(root, '.github/workflows/renovate-audit.yml'), 'utf8');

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
  for (const name of Object.keys(PRERELEASE_OK)) assert.ok(pin(name), `no recipe pins ${name}; drop it from PRERELEASE_OK`);
});

test('audit skips disabled pins, passes the resolved ignoreUnstable on, and never passes without having checked a pin', async () => {
  const deps = ['git', 'less', 'jq'].map((name) => ({ depName: name, packageFile: `packages/${name}/recipe.yaml`, currentValue: '1.0-1' }));
  const look = async ({ depName }) => ({
    git: { versioning, releases: [] },
    less: { disabled: true },
    jq: { versioning, releases: releases('1.0-1'), config: { ignoreUnstable: false } },
  })[depName];
  assert.deepEqual(await audit(deps, look), { checked: 2, findings: [{ name: 'git (git)', problem: 'Renovate finds no releases' }] });
  assert.deepEqual((await audit([], look)).findings, [{ name: 'renovate.json', problem: 'no pin was checked' }]);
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
  assert.match(plan(null, [], 'RUN').body, /didn't finish.*RUN$/);
  assert.equal(plan(null, open, 'RUN').action, 'edit');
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

test('wasi-llvm reads llvmorg tags and stays on 21.x, picocom\'s months are versions, unkernel\'s builds are offered', () => {
  const llvm = pin('llvm/llvm-project');
  const tags = ['llvmorg-23.1.8', 'llvmorg-22.1.0-rc1', 'llvmorg-21.1.8', 'llvmorg-21-init'];
  const read = tags.map((t) => new RegExp(llvm.extractVersion).exec(t)?.groups.version).filter(Boolean);
  assert.deepEqual(read, ['23.1.8', '21.1.8']);
  const allowed = new RegExp(rule('matchDepNames', 'llvm/llvm-project').allowedVersions.slice(1, -1));
  assert.deepEqual(read.filter((v) => allowed.test(v)), ['21.1.8']);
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
