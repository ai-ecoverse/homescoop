import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, verdict } from '../em-lib-cert.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cli = (...args) => spawnSync(process.execPath, [join(root, 'scripts/em-lib-cert.mjs'), ...args], { encoding: 'utf8', cwd: root });
const FAILURE = "AssertionError [ERR_ASSERTION]: pkg-config --cflags libopenjp2 names include/openjpeg-2.5, upstream's header directory\n+ actual - expected\n    at Module.default (check.mjs:61:10)";

test('parseArgs: a recipe and --tarball, with an optional --expect text or /regex/flags', () => {
  assert.deepEqual(parseArgs(['openjpeg', '--tarball', 'x.tgz']), { name: 'openjpeg', tarball: 'x.tgz', expect: null, anyVersion: false });
  assert.deepEqual(parseArgs(['openjpeg', '--tarball', 'x.tgz', '--expect', 'names include']).expect, { text: 'names include' });
  assert.deepEqual(parseArgs(['openjpeg', '--tarball', 'x.tgz', '--expect', '/^FAIL/m']).expect, { re: '^FAIL', flags: 'm' });
  for (const bad of [[], ['--tarball', 'x.tgz'], ['openjpeg'], ['openjpeg', '--tarball']]) {
    assert.match(parseArgs(bad).error, /^usage: em-lib-cert\.mjs /, JSON.stringify(bad));
  }
  assert.match(parseArgs(['openjpeg', '--tarball', 'x.tgz', '--expect']).error, /^em-lib-cert\.mjs: --expect: expect is not a non-empty string/);
  assert.match(parseArgs(['openjpeg', '--tarball', 'x.tgz', '--expect', '/(/']).error, /^em-lib-cert\.mjs: --expect: expect \/\(\/ is not a regular expression/);
});

test('--any-version lets a NEGATIVE reach the rows of an older upstream version, and only a NEGATIVE', () => {
  assert.equal(parseArgs(['freetype', '--tarball', 'x@1', '--expect', 'a row', '--any-version']).anyVersion, true);
  assert.equal(parseArgs(['freetype', '--tarball', 'x@1', '--expect', 'a row']).anyVersion, false);
  assert.match(parseArgs(['freetype', '--tarball', 'x@1', '--any-version']).error, /^usage: /);
});

test('verdict without --expect: the cert passes or fails as it ran', () => {
  assert.deepEqual(verdict({ expect: null, label: 'p@1.0.0-2', failure: null, passed: 'its checks pass' }), { code: 0, lines: ['PASS p@1.0.0-2: its checks pass'] });
  assert.deepEqual(verdict({ expect: null, label: 'p@1.0.0-2', failure: FAILURE, passed: null }), { code: 1, lines: [`FAIL ${FAILURE}`] });
});

test('NEGATIVE: with --expect, a tarball that passes, or fails another row, proves nothing and fails', () => {
  const expect = { text: 'pkg-config --cflags libopenjp2 names include/openjpeg-2.5' };
  const passed = verdict({ expect, label: 'p@1.0.0-1', failure: null, passed: 'its checks pass' });
  assert.equal(passed.code, 1);
  assert.deepEqual(passed.lines, ['FAIL p@1.0.0-1 passed, so the row --expect "pkg-config --cflags libopenjp2 names include/openjpeg-2.5" names proves nothing there']);
  const other = verdict({ expect: { text: 'J2K lossless pixels round trip' }, label: 'p@1.0.0-1', failure: FAILURE, passed: null });
  assert.equal(other.code, 1);
  assert.match(other.lines.join('\n'), /^FAIL p@1\.0\.0-1 failed, but not with "J2K lossless pixels round trip": AssertionError/);
  assert.equal(verdict({ expect: { re: '^probe', flags: 'm' }, label: 'p@1.0.0-1', failure: FAILURE, passed: null }).code, 1);
});

test('with --expect, the failure it names passes and prints the matching line', () => {
  for (const expect of [{ text: 'names include/openjpeg-2.5' }, { re: "header directory$", flags: 'm' }]) {
    const v = verdict({ expect, label: 'p@1.0.0-1', failure: FAILURE, passed: null });
    assert.equal(v.code, 0);
    assert.equal(v.lines.length, 2);
    assert.match(v.lines[0], /^ {3}AssertionError \[ERR_ASSERTION\]: pkg-config/);
    assert.match(v.lines[1], /^PASS NEGATIVE p@1\.0\.0-1 fails as expected with .*: AssertionError \[ERR_ASSERTION\]: pkg-config --cflags libopenjp2 names include\/openjpeg-2\.5, upstream's header directory$/);
  }
});

test('the CLI exits 2 on a usage or --expect error, before it fetches or builds anything', () => {
  const usage = cli();
  assert.equal(usage.status, 2, usage.stdout + usage.stderr);
  assert.match(usage.stderr, /^usage: em-lib-cert\.mjs <recipe> --tarball <package\.tgz \| npm spec> \[--expect <text \| \/regex\/flags> \[--any-version\]\]$/m);
  const bad = cli('openjpeg', '--tarball', 'x.tgz', '--expect', '/(/');
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.match(bad.stderr, /--expect: expect \/\(\/ is not a regular expression/);
  assert.equal(bad.stdout, '');
});

test("openjpeg's ci runs its two NEGATIVEs with an --expect that check.mjs prints", () => {
  const meta = JSON.parse(readFileSync(join(root, 'packages/openjpeg/cert/meta.json'), 'utf8'));
  const neg = meta.ci.filter((c) => c.includes('--expect'));
  assert.deepEqual(neg, [
    "node scripts/em-lib-cert.mjs openjpeg --tarball @ai-ecoverse/wasm-openjpeg@2.5.4-1 --expect 'pkg-config --cflags libopenjp2 names include/openjpeg-2.5'",
    "node scripts/em-lib-cert.mjs openjpeg --tarball @ai-ecoverse/wasm-openjpeg@2.5.4-2 --expect 'the library is built with the fixes that no OpenJPEG release has'",
  ]);
  assert.ok(meta.ci.includes('node scripts/em-lib-cert.mjs openjpeg --tarball .homescoop-out/package.tgz'), 'the PR tarball is still certified first');
  const check = readFileSync(join(root, 'packages/openjpeg/test/check.mjs'), 'utf8');
  assert.match(check, /`pkg-config --cflags libopenjp2 names include\/\$\{sub\}, upstream's header directory`/);
  assert.ok(check.includes("'the library is built with the fixes that no OpenJPEG release has'"));
});

test("freetype's ci runs its NEGATIVE against the rows that test/probe.c prints", () => {
  const meta = JSON.parse(readFileSync(new URL('../../packages/freetype/cert/meta.json', import.meta.url), 'utf8'));
  const probe = readFileSync(new URL('../../packages/freetype/test/probe.c', import.meta.url), 'utf8');
  const [negative] = meta.ci.filter((c) => c.includes('--expect'));
  assert.match(negative, /--tarball @ai-ecoverse\/wasm-freetype@2\.13\.3-4 .* --any-version$/);
  const names = [...negative.matchAll(/FAIL ([^\\/]+)/g)].map((m) => m[1]);
  assert.equal(names.length, 3, negative);
  for (const name of names) assert.ok(probe.includes(`"${name}"`), name);
});
