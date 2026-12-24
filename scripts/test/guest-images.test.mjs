import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { guestImages, kernelSays, packagesIn } from '../guest-images.mjs';
import { ISSUE_TITLE, plan } from '../renovate-audit.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { guests } = JSON.parse(readFileSync(new URL('../advisory-sources.json', import.meta.url), 'utf8'));
const TABLE = '| Package | Version | Source package | Copyright in the image |\n| --- | --- | --- | --- |\n| libssl3t64 | 3.5.7-1~deb13u3 | openssl | /usr |\n| openssl | 3.5.7-1~deb13u3 | openssl | /usr |\n| bsdutils | 1:2.41.5-0+deb13u1 | util-linux | /usr |';
const vuln = (id, name, fixed, ecosystem = 'Debian:13') => ({ id, affected: [{ package: { name, ecosystem }, ranges: [{ events: [{ introduced: '0' }, ...(fixed ? [{ fixed }] : [])] }] }] });
const VULNS = [vuln('DEBIAN-CVE-2026-1001', 'openssl', '3.5.10-1~deb13u1'), vuln('DEBIAN-CVE-2026-1002', 'openssl'), vuln('DEBIAN-CVE-2026-1003', 'openssl'), vuln('DEBIAN-CVE-2026-1006', 'openssl', '3.5.10-1~deb13u1'), vuln('DSA-1-1', 'openssl', '3.5.10-1~deb13u1'), vuln('DEBIAN-CVE-2026-1004', 'util-linux', '1:2.41.6-1'), vuln('ALPINE-CVE-2026-1005', 'zlib', '1.4-r0', 'Alpine:v3.23')];
const net = {
  batch: async (queries) => queries.map((q) => VULNS.filter((v) => v.affected[0].package.name === q.package.name && v.affected[0].package.ecosystem === q.package.ecosystem).map((v) => v.id)),
  vuln: async (id) => VULNS.find((v) => v.id === id),
  debian: async () => ({ openssl: { 'CVE-2026-1003': { releases: { trixie: { urgency: 'unimportant' } } }, 'CVE-2026-1006': { releases: { trixie: { urgency: 'unimportant' } } } } }),
};
const text = async () => JSON.stringify({ releases: [{ version: '7.4' }, { version: '7.3.11' }, { version: '6.18.71' }] });
const run = (list, texts, binaries = []) => guestImages(root, list, { net, text, pack: async () => ({ texts, binaries }) });

test('Debian: each source package once, fixes by package, the rest as a number, without what Debian rates unimportant', async () => {
  assert.deepEqual(packagesIn(guests['slicc-debian'], [TABLE]), [{ name: 'openssl', version: '3.5.7-1~deb13u3' }, { name: 'util-linux', version: '1:2.41.5-0+deb13u1' }]);
  assert.deepEqual(await run({ 'slicc-debian': guests['slicc-debian'] }, [TABLE]), [{ name: 'slicc-debian', problem: '2 CVEs with a fix in Debian 13: openssl 1, util-linux 1; 1 without a fix', urgent: true }]);
});

test('js-vpod has no network, so its line is there but asks for nothing', async () => {
  const guest = { ...guests['js-vpod'], packages: { zlib: guests['js-vpod'].packages.zlib } };
  assert.deepEqual(await run({ 'js-vpod': guest }, ['(Alpine linux-lts 6.18.0-r3, the kernel) (Alpine zlib 1.3.1-r2; Zlib)']), [{ name: 'js-vpod', problem: '1 CVE with a fix in Alpine 3.23: zlib 1; Linux 6.18.0, newest of its series 6.18.71; no network' }]);
});

test('a kernel is compared within its series', async () => {
  const releases = JSON.parse(await text()).releases;
  assert.equal(kernelSays('7.3.8', releases), 'Linux 7.3.8, newest of its series 7.3.11');
  assert.equal(kernelSays('7.3.11', releases), 'Linux 7.3.11, the newest of its series');
  assert.equal(kernelSays('6.17.2', releases), 'Linux 6.17.2, a series that kernel.org no longer lists');
  assert.deepEqual(await run({ unkernel: guests.unkernel }, [], ['Linux version %s (%s)\0Linux version 7.3.8+ (unkernel@unkernel)']), [{ name: 'unkernel', problem: 'Linux 7.3.8, newest of its series 7.3.11' }]);
});

test('what cannot be read is not checked, and only the images nobody can check are left at that', async () => {
  assert.deepEqual(await run({ 'slicc-debian': guests['slicc-debian'] }, ['a new layout']), [{ name: 'slicc-debian', problem: 'not checked: nothing lists its packages', urgent: true }]);
  assert.match((await run({ 'js-vpod': guests['js-vpod'] }, ['']))[0].problem, /^not checked: nothing says which busybox it has; no network$/);
  assert.deepEqual(await run({ 'wine64-fs': guests['wine64-fs'] }, ['']), [{ name: 'wine64-fs', problem: `not checked: ${guests['wine64-fs'].unread}` }]);
});

test('the images we ship are there, and slicc-box64 names its Debian packages in the recipe', () => {
  for (const owner of Object.keys(guests)) assert.ok(existsSync(`${root}/packages/${owner}/recipe.yaml`), owner);
  for (const owner of ['slicc-debian', 'slicc-alpine', 'slicc-box64', 'js-vpod', 'unkernel', 'boxedwine-fs', 'wine64-fs']) assert.ok(guests[owner], owner);
  const found = packagesIn(guests['slicc-box64'], [readFileSync(`${root}/packages/slicc-box64/recipe.yaml`, 'utf8')]);
  assert.deepEqual(found.map((p) => p.name), ['box64', 'glibc', 'gcc-14']);
  const recipe = 'version: "0.3.4"\nsources:\n  other:\n    version: "2.99"\n  libc6_amd64:\n    version: "2.41-12+deb13u6"\n  libgcc_s1_amd64_cross:\n    version: "14.2.0-19cross1"\n';
  assert.deepEqual(packagesIn(guests['slicc-box64'], [recipe]).map((p) => p.version), ['0.3.4', '2.41-12+deb13u6', '14.2.0-19']);
  assert.ok(found.every((p) => /^\d/.test(p.version) && !/cross/.test(p.version)));
});

test('the issue has a section for them, and only an image with a network and a fix keeps it open', () => {
  const report = (urgent) => ({ checked: 1, findings: [], guests: [{ name: 'a', problem: 'b', ...(urgent && { urgent }) }] });
  assert.match(plan(report(true), [], 'RUN').body, /^## Linux systems inside our packages\n\n- \*\*a\*\*: b\n/);
  assert.equal(plan(report(false), [{ title: ISSUE_TITLE, number: 1 }], 'RUN').action, 'close');
});
