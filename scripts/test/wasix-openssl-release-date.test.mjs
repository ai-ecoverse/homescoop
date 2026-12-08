import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lib from '../../packages/wasix-openssl/cert/lib/release.mjs';
import * as cli from '../../packages/wasix-openssl-cli/cert/lib/release.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const PKGS = ['wasix-openssl', 'wasix-openssl-cli'];
const DERIVE = /^(RELEASE_DATE=|SOURCE_DATE_EPOCH=|export SOURCE_DATE_EPOCH$|BUILT_ON=)/;
const deriveLines = (pkg) => read(`packages/${pkg}/build.sh`).split('\n').filter((l) => DERIVE.test(l));

const probeSays = (version, date, builtOn) => `${version ? `OpenSSL ${version} ${date}\n` : ''}${builtOn}\nok sha256(abc)\nsslprobe ok\n`;
const versionASays = (version, date, builtOn, platform = 'linux-generic32', libDate = date) =>
  `OpenSSL ${version} ${date} (Library: OpenSSL ${version} ${libDate})\n${builtOn}\nplatform: ${platform}\noptions:  bn(64,32)\nOPENSSLDIR: "/etc/ssl"\n`;

const PUBLISHED_PROBE = 'OpenSSL 3.5.9 29 Sep 2026\nbuilt on: Tue Sep 29 14:10:08 2026 UTC\nok sha256(abc)\nsslprobe ok\n';
const PUBLISHED_VERSION_A = versionASays('3.5.9', '29 Sep 2026', 'built on: Tue Sep 29 14:10:08 2026 UTC');
const STALE_PIN_VERSION_A = versionASays('3.5.10', '1 Dec 2026', 'built on: Tue Sep 29 14:10:08 2026 UTC');

function derive(pkg, releaseLine) {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-openssl-release-'));
  try {
    mkdirSync(join(dir, 'openssl-9.9.9'));
    writeFileSync(join(dir, 'openssl-9.9.9', 'VERSION.dat'), `MAJOR=9\nMINOR=9\nPATCH=9\nPRE_RELEASE_TAG=\n${releaseLine}\nSHLIB_VERSION=9\n`);
    execFileSync('tar', ['czf', join(dir, 'src.tar.gz'), '-C', dir, 'openssl-9.9.9']);
    const script = ['set -euo pipefail', ...deriveLines(pkg), 'printf "%s\\t%s" "$SOURCE_DATE_EPOCH" "$BUILT_ON"'].join('\n');
    const r = spawnSync('bash', ['-c', script], { env: { ...process.env, TB: join(dir, 'src.tar.gz'), VERSION: '9.9.9' }, encoding: 'utf8' });
    return { status: r.status, out: r.stdout, err: r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const perlBuiltOn = (epoch) => execFileSync('perl', ['-e', 'print "built on: " . gmtime($ARGV[0]) . " UTC"', String(epoch)], { encoding: 'utf8' });

test('both recipes, package.json and the cert helpers agree on the upstream', () => {
  assert.equal(lib.recipeVersion(), cli.recipeVersion());
  for (const pkg of PKGS) {
    const manifest = JSON.parse(read(`packages/${pkg}/package/package.json`));
    assert.equal(manifest.homescoop.upstream, lib.recipeVersion(), pkg);
    assert.match(manifest.version, new RegExp(`^${lib.recipeVersion().replaceAll('.', '\\.')}-\\d+$`), pkg);
  }
  assert.throws(() => lib.recipeVersion('name: wasix-openssl\n'), /names no X\.Y\.Z version/);
  assert.throws(() => cli.recipeVersion('version: "3.5"\n'), /names no X\.Y\.Z version/);
});

test('no spec or build.sh pins an OpenSSL version or build date, so a Renovate bump needs no edit', () => {
  for (const f of [
    'packages/wasix-openssl/cert/probe.mjs',
    'packages/wasix-openssl-cli/cert/checklist.mjs',
    'packages/wasix-openssl-cli/test/kernel.mjs',
    'packages/wasix-openssl/build.sh',
    'packages/wasix-openssl-cli/build.sh',
  ]) {
    const s = read(f);
    assert.doesNotMatch(s, /3\\?\.5\\?\.\d/, `${f} names an OpenSSL 3.5.x`);
    assert.doesNotMatch(s, /built on: [A-Z]/, `${f} names a build date`);
    assert.doesNotMatch(s, /SOURCE_DATE_EPOCH=\d/, `${f} pins SOURCE_DATE_EPOCH`);
  }
  assert.ok(read('packages/wasix-openssl/cert/probe.mjs').includes('checkVersion(assert, r.stdout, cmd)'));
  assert.ok(read('packages/wasix-openssl-cli/cert/checklist.mjs').includes('checkVersionA(assert, v.stdout)'));
  assert.ok(read('packages/wasix-openssl-cli/test/kernel.mjs').includes('checkVersionA(assert, r.stdout, OPENSSL)'));
});

test("builtOnLine is perl's scalar gmtime, as OpenSSL's util/mkbuildinf.pl writes OPENSSL_BUILT_ON", () => {
  for (const date of ['1 Dec 2026', '29 Sep 2026', '9 Jan 2027', '31 Oct 2030', '29 Feb 2028']) {
    const epoch = lib.releaseEpoch(date);
    assert.equal(cli.releaseEpoch(date), epoch, date);
    assert.equal(lib.builtOnLine(epoch), perlBuiltOn(epoch), date);
    assert.equal(cli.builtOnLine(epoch), perlBuiltOn(epoch), date);
  }
  assert.equal(lib.releaseEpoch('1 Dec 2026'), 1796083200);
  assert.equal(lib.builtOnLine(1796083200), 'built on: Tue Dec  1 00:00:00 2026 UTC');
  assert.equal(cli.builtOnLine(1790691008), 'built on: Tue Sep 29 14:10:08 2026 UTC');
});

test('NEGATIVE: a malformed or impossible release date is refused', () => {
  for (const bad of ['', '1 dec 2026', '01 Dec 2026', '2026-12-01', '31 Feb 2026', '29 Feb 2027', '0 Dec 2026', '1 Dec 26', undefined]) {
    assert.throws(() => lib.releaseEpoch(bad), /is not an OpenSSL release date/, String(bad));
    assert.throws(() => cli.releaseEpoch(bad), /is not an OpenSSL release date/, String(bad));
  }
});

test("build.sh (both) sets SOURCE_DATE_EPOCH to VERSION.dat's RELEASE_DATE at 00:00:00 UTC, the line the cert derives", () => {
  for (const pkg of PKGS) {
    assert.equal(deriveLines(pkg).length, 4, `${pkg}: the four derivation lines`);
    assert.deepEqual(deriveLines(pkg), deriveLines('wasix-openssl'), `${pkg} derives as wasix-openssl does`);
    for (const [date, epoch] of [['1 Dec 2026', 1796083200], ['7 Apr 2027', 1807056000]]) {
      const r = derive(pkg, `RELEASE_DATE="${date}"`);
      assert.equal(r.status, 0, `${pkg} ${date}: ${r.err}`);
      assert.equal(r.out, `${epoch}\t${lib.builtOnLine(lib.releaseEpoch(date))}`, `${pkg} ${date}`);
    }
  }
});

test('NEGATIVE: build.sh refuses a VERSION.dat without a D Mon YYYY RELEASE_DATE', () => {
  for (const pkg of PKGS) {
    for (const line of ['RELEASE_DATE=""', 'RELEASE_DATE="2026-12-01"', 'RELEASE_DATE="1 Foo 2026"', 'RELEASE_DATE="xx 1 Dec 2026"', 'BUILD_METADATA=']) {
      const r = derive(pkg, line);
      assert.notEqual(r.status, 0, `${pkg}: ${line} gave ${r.out}`);
    }
    assert.match(derive(pkg, 'RELEASE_DATE="2026-12-01"').err, /VERSION\.dat RELEASE_DATE "2026-12-01" is not D Mon YYYY/);
  }
});

test("wasix-openssl's probe row passes recipe.yaml's version built on its release date", () => {
  const want = lib.recipeVersion();
  for (const date of ['1 Dec 2026', '9 Jan 2027']) {
    lib.checkVersion(assert, probeSays(want, date, lib.builtOnLine(lib.releaseEpoch(date))), 'sslprobe');
  }
  lib.checkVersion(assert, probeSays('4.0.1', '7 Apr 2027', 'built on: Wed Apr  7 00:00:00 2027 UTC'), 'sslprobe', '4.0.1');
});

test("wasix-openssl-cli's version -a row passes recipe.yaml's version built on its release date", () => {
  const want = cli.recipeVersion();
  for (const date of ['1 Dec 2026', '9 Jan 2027']) {
    cli.checkVersionA(assert, versionASays(want, date, cli.builtOnLine(cli.releaseEpoch(date))));
  }
  cli.checkVersionA(assert, versionASays('4.0.1', '7 Apr 2027', 'built on: Wed Apr  7 00:00:00 2027 UTC'), '4.0.1');
});

test('NEGATIVE: the published wasix-openssl 3.5.9-4 fails the new version row', () => {
  const want = lib.recipeVersion();
  assert.notEqual(want, '3.5.9');
  assert.throws(() => lib.checkVersion(assert, PUBLISHED_PROBE, 'sslprobe', want), new RegExp(`sslprobe: OpenSSL_version names 3\\.5\\.9, recipe\\.yaml's version is ${want.replaceAll('.', '\\.')}`));
  assert.throws(() => lib.checkVersion(assert, PUBLISHED_PROBE, 'sslprobe', '3.5.9'), /OPENSSL_BUILT_ON is not SOURCE_DATE_EPOCH, the release date 29 Sep 2026/);
});

test('NEGATIVE: the published wasix-openssl-cli 3.5.9-1 fails the new version -a row', () => {
  const want = cli.recipeVersion();
  assert.notEqual(want, '3.5.9');
  assert.throws(() => cli.checkVersionA(assert, PUBLISHED_VERSION_A, want), new RegExp(`recipe\\.yaml's OpenSSL ${want.replaceAll('.', '\\.')}`));
  assert.throws(() => cli.checkVersionA(assert, PUBLISHED_VERSION_A, '3.5.9'), /built on its release date 29 Sep 2026/);
});

test("NEGATIVE: a 3.5.10 build with 3.5.9's date pin (this PR's first head, 6aa1dd52) fails the built-on row", () => {
  const pinned = 'built on: Tue Sep 29 14:10:08 2026 UTC';
  assert.throws(() => lib.checkVersion(assert, probeSays('3.5.10', '1 Dec 2026', pinned), 'sslprobe', '3.5.10'), /OPENSSL_BUILT_ON is not SOURCE_DATE_EPOCH, the release date 1 Dec 2026/);
  assert.throws(() => cli.checkVersionA(assert, STALE_PIN_VERSION_A, '3.5.10'), /built on its release date 1 Dec 2026/);
});

test('NEGATIVE: near misses fail (a version prefix, another library, platform or date, no build line)', () => {
  const good = (d) => cli.builtOnLine(cli.releaseEpoch(d));
  assert.throws(() => lib.checkVersion(assert, probeSays('3.5.1', '1 Dec 2026', good('1 Dec 2026')), 'sslprobe', '3.5.10'), /names 3\.5\.1,/);
  assert.throws(() => lib.checkVersion(assert, probeSays('3.5.100', '1 Dec 2026', good('1 Dec 2026')), 'sslprobe', '3.5.10'), /names 3\.5\.100,/);
  assert.throws(() => lib.checkVersion(assert, probeSays('', '', good('1 Dec 2026')), 'sslprobe', '3.5.10'), /no OpenSSL_version line/);
  assert.throws(() => lib.checkVersion(assert, 'OpenSSL 3.5.10 1 Dec 2026\nok sha256(abc)\n', 'sslprobe', '3.5.10'), /no OpenSSL_version line followed by OPENSSL_BUILT_ON/);
  assert.throws(() => lib.checkVersion(assert, probeSays('3.5.10', '1 dec 2026', good('1 Dec 2026')), 'sslprobe', '3.5.10'), /release date/);
  assert.throws(() => cli.checkVersionA(assert, versionASays('3.5.10', '1 Dec 2026', good('1 Dec 2026'), 'linux-generic64'), '3.5.10'), /platform linux-generic32/);
  assert.throws(() => cli.checkVersionA(assert, versionASays('3.5.10', '1 Dec 2026', good('1 Dec 2026'), 'linux-generic32', '29 Sep 2026'), '3.5.10'), /Library/);
  assert.throws(() => cli.checkVersionA(assert, versionASays('3.5.100', '1 Dec 2026', good('1 Dec 2026')), '3.5.10'), /recipe\.yaml's OpenSSL 3\.5\.10/);
  assert.throws(() => cli.checkVersionA(assert, 'OpenSSL 3.5.10 (Library: OpenSSL 3.5.10)\n', '3.5.10'), /names no release date/);
  assert.throws(() => cli.checkVersionA(assert, versionASays('3.5.10', '1 Dec 2026', good('2 Dec 2026')), '3.5.10'), /built on its release date 1 Dec 2026/);
});

test("NEGATIVE: under browser-cert's soft asserts a missing or bad line is one recorded failure, not a crash", () => {
  const soft = () => {
    const failed = [];
    const wrap = (fn) => (...args) => {
      try {
        fn(...args);
      } catch (e) {
        failed.push(e.message.split('\n')[0]);
      }
    };
    return { failed, assert: { ok: wrap(assert.ok), equal: wrap(assert.equal), match: wrap(assert.match) } };
  };
  for (const [out, want] of [['no version here\n', /no OpenSSL_version line/], [probeSays('3.5.10', '1 dec 2026', 'built on: x'), /release date/]]) {
    const s = soft();
    lib.checkVersion(s.assert, out, 'sslprobe', '3.5.10');
    assert.equal(s.failed.length, 1, s.failed.join('; '));
    assert.match(s.failed[0], want);
  }
  const s = soft();
  cli.checkVersionA(s.assert, 'OpenSSL 3.5.10 (Library: OpenSSL 3.5.10)\n', '3.5.10');
  assert.equal(s.failed.length, 1, s.failed.join('; '));
  assert.match(s.failed[0], /names no release date/);
});
