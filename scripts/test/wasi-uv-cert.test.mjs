import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PYTHON, REPORTS, esc, olderThan, pythonPin, pythonRelease, pythonUnderTest, recipeVersion, reportsVersion } from '../../packages/wasi-uv/cert/lib/version.mjs';
import { checkFind, checkPin, checkRuns } from '../../packages/wasi-uv/cert/python.mjs';
import { onePythonErrors, tarballManifest } from '../../packages/wasi-uv/cert/lib/one-python.mjs';
import { fakePython, lockFor, newestFrom } from '../browser-cert/python-range.mjs';
import { pythonSeries, seriesRange } from '../check-exact-pins.mjs';
import { COMMAND, FIXED_IN, SPURIOUS, checkExport, expectedExport, exportsSpurious } from '../../packages/wasi-uv/cert/export.mjs';
import { SINCE, WARNING, checkMissingTarget, checkPipInstall, checkPipList, checkPrefix, checkRedirectFile, checkSync, checkVenvClear, checkVenvKept } from '../../packages/wasi-uv/cert/redirect.mjs';
import { SINCE as LINKED_SINCE, UNTOUCHED, checkLink, checkLinkedPipInstall, checkUntouched, untouchedScript } from '../../packages/wasi-uv/cert/redirect-symlink.mjs';
import notices, { ASTRAL_CODEC, ASTRAL_CODEC_COMMIT, ASTRAL_CODEC_LICENCE, FIXED, PATCHED, checkFixed } from '../../packages/wasi-uv/cert/notices.mjs';
import { CONFIG, PROJECT_CACHE, PYPROJECT, SINCE as SETTINGS_SINCE, checkConfigFile, checkProjectCacheDir } from '../../packages/wasi-uv/cert/settings.mjs';
import * as pydata from '../../packages/wasi-uv/cert/pydata.mjs';
import * as network from '../../packages/wasi-uv/cert/network.mjs';
import { message as nativeMessage } from '../../packages/wasi-uv/cert/lib/natives.mjs';
import { MAKE, MAKE_HASHED, MAKE_SCRIPT_NAME, RAN, SCRIPT, SINCE as REFUSALS_SINCE, checkAllExtras, checkContiguous, checkNestedMarker, checkNoProject, checkNothingInstalled, checkScriptLock, checkScriptName, checkWrongHash, nested } from '../../packages/wasi-uv/cert/refusals.mjs';
import * as cache from '../../packages/wasi-uv/cert/cache.mjs';
import * as requested from '../../packages/wasi-uv/cert/requested.mjs';
import * as zstd from '../../packages/wasi-uv/cert/zstd.mjs';
import * as centralized from '../../packages/wasi-uv/cert/centralized.mjs';
import * as norecord from '../../packages/wasi-uv/cert/norecord.mjs';
import * as pyvenv from '../../packages/wasi-uv/cert/pyvenv.mjs';
import { expectMatches, parseExpect } from '../cert-negatives.mjs';

const dir = new URL('../../packages/wasi-uv/', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package/package.json', dir), 'utf8'));
const recipe = readFileSync(new URL('recipe.yaml', dir), 'utf8');
const certDir = new URL('cert/', dir);
const specs = readdirSync(certDir).filter((f) => f.endsWith('.mjs'));
const source = (f) => readFileSync(new URL(f, certDir), 'utf8');

const uvSays = (v) => `uv ${v} (wasm32-wasip1-threads)\n`;
const uvxSays = (v) => `uvx ${v} (wasm32-wasip1-threads)\n`;
const cfgSays = (v) => `home = /usr/bin\ninclude-system-site-packages = false\nversion_info = 3.14.2\nuv = ${v}\nlrwxrwxrwx 1 u u 15 Oct 27 03:14 /home/u/.venv/bin/python -> /usr/bin/python3\n`;

const EXPORTED_BY_0_13_2 = "bridge==1.0.0 ; sys_platform == 'linux'\nleaf-b==1.0.0\nshared==1.0.0 ; sys_platform == 'linux'\nshared==2.0.0 ; sys_platform != 'linux'\n";
const EXPORTED_BY_0_13_3 = "bridge==1.0.0 ; sys_platform == 'linux'\nleaf-b==1.0.0\nleaf-c==1.0.0 ; sys_platform != 'linux'\nshared==1.0.0 ; sys_platform == 'linux'\nshared==2.0.0 ; sys_platform != 'linux'\n";
const ran = (stdout, status = 0, stderr = '') => ({ status, stdout, stderr });

test('recipe.yaml, package.json and the spec agree on the upstream', () => {
  assert.equal(recipeVersion(), pkg.homescoop.upstream);
  assert.equal(recipeVersion(recipe), pkg.homescoop.upstream);
  assert.match(pkg.version, new RegExp(`^${pkg.homescoop.upstream.replaceAll('.', '\\.')}-\\d+$`));
});

test('no cert spec pins a uv version in an assertion, so a Renovate bump needs no cert edit', () => {
  for (const f of specs) {
    assert.doesNotMatch(source(f), /\^uvx? (?:= )?\d+\\\.\d+/, `${f} pins a uv version`);
  }
  const checklist = source('checklist.mjs');
  const v = recipeVersion();
  assert.ok(!checklist.includes(v), `checklist.mjs names ${v}`);
  assert.ok(!checklist.includes(v.replaceAll('.', '\\.')), `checklist.mjs names ${v} as a regex`);
  for (const what of Object.keys(REPORTS)) {
    assert.ok(checklist.includes(`reportsVersion(assert, '${what}'`), `checklist.mjs checks ${what} against recipe.yaml's version`);
  }
});

test("uv --version, pyvenv.cfg and uvx --version that name recipe.yaml's version pass", () => {
  const v = recipeVersion();
  reportsVersion(assert, 'uv --version', uvSays(v));
  reportsVersion(assert, 'pyvenv.cfg', cfgSays(v));
  reportsVersion(assert, 'uvx --version', uvxSays(v));
  reportsVersion(assert, 'uv --version', `uv ${v} (502f93ca6 2026-10-19 wasm32-wasip1-threads)\n`);
  reportsVersion(assert, 'uvx --version', `uvx ${v}\n`);
});

test('a future upstream passes with no spec change', () => {
  const v = recipeVersion(recipe.replace(/^version: ".*"$/m, 'version: "0.14.0"'));
  assert.equal(v, '0.14.0');
  reportsVersion(assert, 'uv --version', uvSays(v), v);
  reportsVersion(assert, 'pyvenv.cfg', cfgSays(v), v);
  reportsVersion(assert, 'uvx --version', uvxSays(v), v);
});

test('NEGATIVE: a deliberately wrong expected version fails', () => {
  const v = recipeVersion();
  for (const wrong of ['0.13.2', '0.13.30', '0.1.3', '1.13.3']) {
    assert.throws(() => reportsVersion(assert, 'uv --version', uvSays(v), wrong), new RegExp(`uv --version names uv ${wrong.replaceAll('.', '\\.')}, recipe\\.yaml's version`));
    assert.throws(() => reportsVersion(assert, 'pyvenv.cfg', cfgSays(v), wrong), /pyvenv\.cfg names uv/);
    assert.throws(() => reportsVersion(assert, 'uvx --version', uvxSays(v), wrong), /uvx --version names uv/);
  }
});

test('NEGATIVE: the previous published uv (0.13.2-1) fails the version rows', () => {
  assert.throws(() => reportsVersion(assert, 'uv --version', uvSays('0.13.2'), '0.13.3'), /uv --version names uv 0\.13\.3/);
  assert.throws(() => reportsVersion(assert, 'pyvenv.cfg', cfgSays('0.13.2'), '0.13.3'), /pyvenv\.cfg names uv 0\.13\.3/);
  assert.throws(() => reportsVersion(assert, 'uvx --version', uvxSays('0.13.2'), '0.13.3'), /uvx --version names uv 0\.13\.3/);
});

test('NEGATIVE: a near-miss version string fails (no prefix match, dots are literal)', () => {
  assert.throws(() => reportsVersion(assert, 'uv --version', uvSays('0.13.30'), '0.13.3'));
  assert.throws(() => reportsVersion(assert, 'uvx --version', uvxSays('0.13.30'), '0.13.3'));
  assert.throws(() => reportsVersion(assert, 'pyvenv.cfg', cfgSays('0.13.30'), '0.13.3'));
  assert.throws(() => reportsVersion(assert, 'uv --version', uvSays('0x13x3'), '0.13.3'));
  assert.throws(() => reportsVersion(assert, 'uv --version', 'uv 0.13.3 (aarch64-apple-darwin)\n', '0.13.3'));
});

test('NEGATIVE: a recipe with no X.Y.Z version, or an unknown row, fails', () => {
  assert.throws(() => recipeVersion(recipe.replace(/^version: ".*"$/m, 'version: "latest"')), /recipe\.yaml names no X\.Y\.Z version/);
  assert.throws(() => recipeVersion('name: wasi-uv\n'), /recipe\.yaml names no X\.Y\.Z version/);
  assert.throws(() => reportsVersion(assert, 'uv self version', 'uv 0.13.3\n', '0.13.3'), /no version pattern for uv self version/);
});

test('olderThan compares X.Y.Z numerically', () => {
  assert.equal(olderThan('0.13.3', '0.13.5'), true);
  assert.equal(olderThan('0.13.5', '0.13.5'), false);
  assert.equal(olderThan('0.13.10', '0.13.5'), false);
  assert.equal(olderThan('0.9.9', '0.13.0'), true);
  assert.equal(olderThan('1.0.0', '0.99.99'), false);
});

test('export: uv 0.13.3 and 0.13.4 export the spurious leaf-c; 0.13.2 and 0.13.5 on omit it (homescoop#1920)', () => {
  assert.equal(exportsSpurious('0.13.2'), false);
  assert.equal(exportsSpurious('0.13.3'), true);
  assert.equal(exportsSpurious('0.13.4'), true);
  assert.equal(exportsSpurious(FIXED_IN), false);
  assert.equal(exportsSpurious('0.13.6'), false);
  assert.equal(expectedExport('0.13.2'), EXPORTED_BY_0_13_2);
  assert.equal(expectedExport('0.13.3'), EXPORTED_BY_0_13_3);
  assert.equal(expectedExport('0.13.6'), EXPORTED_BY_0_13_2);
  assert.ok(EXPORTED_BY_0_13_3.includes(`${SPURIOUS}\n`));
  assert.match(COMMAND, /^uv export --extra feature --frozen /);
});

test("export: uv 0.13.3's output passes the row at recipe.yaml's version", () => {
  const v = recipeVersion();
  const want = exportsSpurious(v) ? EXPORTED_BY_0_13_3 : EXPORTED_BY_0_13_2;
  assert.match(checkExport(assert, ran(want), v), exportsSpurious(v) ? /homescoop#1920/ : /exports no leaf-c/);
});

test('NEGATIVE: the previous published uv (0.13.2-1) fails the export row at 0.13.3', () => {
  assert.throws(() => checkExport(assert, ran(EXPORTED_BY_0_13_2), '0.13.3'), /on uv 0\.13\.3 exports leaf-c==1\.0\.0 ; sys_platform != 'linux'/);
});

test("NEGATIVE: once upstream's fix is in (0.13.5), the spurious leaf-c fails the export row", () => {
  assert.throws(() => checkExport(assert, ran(EXPORTED_BY_0_13_3), FIXED_IN), /exports no leaf-c/);
  checkExport(assert, ran(EXPORTED_BY_0_13_2), FIXED_IN);
});

test("NEGATIVE: the previous published uv (0.13.4-1) fails the export row at recipe.yaml's version", () => {
  assert.throws(() => checkExport(assert, ran(EXPORTED_BY_0_13_3), recipeVersion()), /exports no leaf-c/);
});

test('NEGATIVE: a failing or crashing export fails the row', () => {
  assert.throws(() => checkExport(assert, ran(EXPORTED_BY_0_13_3, 2, 'error: Unable to find lockfile'), '0.13.3'), /rc=2/);
  assert.throws(() => checkExport(assert, ran('', 134, "thread 'main' panicked at crates/uv-lock"), '0.13.3'), /not a crash/);
  assert.throws(() => checkExport(assert, ran(EXPORTED_BY_0_13_3.replace('leaf-b==1.0.0\n', ''), 0), '0.13.3'));
});

const crateVersions = () => readdirSync(new URL('crates/', dir))
  .filter((f) => f.endsWith('.patch'))
  .map((f) => /^(.+)-(\d+\.\d+\.\d+)\.patch$/.exec(f).slice(1));
const firstPatch = readFileSync(new URL('0001-wasi-build-uv-for-wasm32-wasip1-threads.patch', dir), 'utf8');
const certMeta = JSON.parse(source('meta.json'));

function checkCrateRefresh (crates, patch, meta, patched) {
  for (const [name, version] of crates) {
    assert.ok(patch.includes(`+${name} = { path = "homescoop-crates/${name}-${version}" }`), `0001's [patch.crates-io] names ${name} ${version}`);
    assert.ok(`crates/${name}-${version}.patch` in meta.patches, `cert/meta.json lists ${name} ${version}`);
    assert.ok(patched.includes(`${name} ${version}`), `cert/notices.mjs's PATCHED names ${name} ${version}`);
  }
  assert.equal(patched.length, crates.length, `cert/notices.mjs's PATCHED names exactly the ${crates.length} crates/*.patch crates`);
}

test('every crates/*.patch version matches 0001, cert/meta.json and cert/notices.mjs', () => {
  assert.equal(crateVersions().length, 8);
  checkCrateRefresh(crateVersions(), firstPatch, certMeta, PATCHED);
});

test('NEGATIVE: a half-done crate refresh fails', () => {
  const crate = [['cargo-util', '0.2.32']];
  const cargoUtil = PATCHED.filter((c) => c.startsWith('cargo-util '));
  const stale = (text) => text.replaceAll('0.2.32', '0.2.31');
  assert.throws(() => checkCrateRefresh(crate, stale(firstPatch), certMeta, cargoUtil), /0001's \[patch\.crates-io\] names cargo-util 0\.2\.32/);
  assert.throws(() => checkCrateRefresh(crate, firstPatch, JSON.parse(stale(JSON.stringify(certMeta))), cargoUtil), /cert\/meta\.json lists cargo-util 0\.2\.32/);
  assert.throws(() => checkCrateRefresh(crate, firstPatch, certMeta, cargoUtil.map(stale)), /cert\/notices\.mjs's PATCHED names cargo-util 0\.2\.32/);
});

test("NEGATIVE: 0.13.9-1's cert/notices.mjs, which still names rustls-native-certs 0.8.4, fails the crates/ refresh", () => {
  const [, current] = crateVersions().find(([name]) => name === 'rustls-native-certs');
  const patched09 = PATCHED.map((c) => (c.startsWith('rustls-native-certs ') ? 'rustls-native-certs 0.8.4' : c));
  assert.throws(() => checkCrateRefresh(crateVersions(), firstPatch, certMeta, patched09), new RegExp(`cert/notices\\.mjs's PATCHED names rustls-native-certs ${current.replaceAll('.', '\\.')}`));
});

const astralSections = (crates, licence) => crates.map((c) => `## ${c} (MIT OR Apache-2.0)\n\n${licence}\n\nPermission is hereby granted, free of charge, to any person\n`);
const lockMoves = JSON.parse(readFileSync(new URL('lock.json', dir), 'utf8')).versions;
const movedCrates = (key) => lockMoves.map((v) => `## ${v.name} ${v[key]} (MIT OR Apache-2.0)\n`);
const noticesOf = (crates, astral = astralSections(ASTRAL_CODEC, ASTRAL_CODEC_LICENCE)) => [
  '# Third-party notices\n',
  '## Rust 1.100.1 standard library (MIT OR Apache-2.0)\n',
  '## homescoop: wasi-libc path lookup (scripts/wasi-libc-paths.c, Apache-2.0)\n',
  ...crates.map(([name, version]) => `## ${name} ${version} (MIT)\n`),
  ...movedCrates('version'),
  ...astral,
].join('\n');
const runNotices = (text) => notices({ read: async () => text, assert, npmName: pkg.name });

test('notices: a THIRD-PARTY-NOTICES.md with a heading for every crates/*.patch crate passes', async () => {
  await runNotices(noticesOf(crateVersions()));
});

test('notices: the versions lock.json moves crates to have the security fixes, and so do newer ones', () => {
  checkFixed(assert, movedCrates('version').join('\n'));
  checkFixed(assert, '## zstd-sys 2.10.0+zstd.1.10.0 (MIT)\n## zstd-safe 9.0.0 (MIT)\n## zstd 0.15.0 (MIT)\n## serde_json 1.1.0 (MIT)\n## url 2.6.0 (MIT)\n');
  assert.deepEqual(new Set(lockMoves.map((v) => v.name).filter((n) => n !== 'form_urlencoded')), new Set(Object.keys(FIXED)));
});

test("NEGATIVE: the published 0.13.17-1 names an older version of each, and cert/meta.json's negatives expects that failure (2026-12-24)", () => {
  const [entry, ...more] = negativeOf('notices.mjs', '0.13.17-1');
  assert.deepEqual(more, []);
  const message = failure(() => checkFixed(assert, movedCrates('from').join('\n')));
  assert.ok(expectMatches(parseExpect(entry.expect), message), message);
  for (const { name, from, version } of lockMoves.filter((v) => v.name !== 'form_urlencoded')) {
    const one = movedCrates('version').join('\n').replace(`## ${name} ${version} `, `## ${name} ${from} `);
    assert.throws(() => checkFixed(assert, one), new RegExp(`: ${name} ${from.split('+')[0].replaceAll('.', '\\.')} \\(fixed in`));
  }
  assert.throws(() => checkFixed(assert, movedCrates('version').filter((l) => !l.startsWith('## url ')).join('\n')), /names url/);
});

test('NEGATIVE: notices without the path lookup section fail cert/notices.mjs', async () => {
  const without = noticesOf(crateVersions()).replace(/^## homescoop: wasi-libc path lookup .*$/m, '');
  await assert.rejects(runNotices(without), /must name the path lookup uv\.wasm links/);
});

test('NEGATIVE: the published 0.13.9-1 notices, with ## rustls-native-certs 0.8.4, fail cert/notices.mjs', async () => {
  const [, current] = crateVersions().find(([name]) => name === 'rustls-native-certs');
  const published = crateVersions().map(([name, version]) => [name, name === 'rustls-native-certs' ? '0.8.4' : version]);
  await assert.rejects(runNotices(noticesOf(published)), new RegExp(`patched homescoop-crates crate rustls-native-certs ${current.replaceAll('.', '\\.')}`));
});

const crateLicences = JSON.parse(readFileSync(new URL('../crate-licences.json', import.meta.url), 'utf8'));
const ASTRAL_CODEC_MIT_SHA256 = '1cc45f0d9906624c92d834f7890c75f1f6fc6e5216743a8a26cb089dd0ca72b3';

test("notices: every ASTRAL_CODEC crate is pinned in scripts/crate-licences.json to the astral-codec LICENSE-MIT the spec checks for", () => {
  assert.equal(ASTRAL_CODEC.length, 3);
  assert.match(ASTRAL_CODEC_COMMIT, /^[0-9a-f]{40}$/);
  for (const crate of ASTRAL_CODEC) {
    const pin = crateLicences[crate];
    assert.ok(pin, `${crate} ships no licence file, so scripts/crate-licences.json must pin one or rust-crate-notices.mjs throws`);
    assert.equal(pin.url, ASTRAL_CODEC_LICENCE, `${crate}'s pin is astral-codec's LICENSE-MIT at ${ASTRAL_CODEC_COMMIT}`);
    assert.equal(pin.sha256, ASTRAL_CODEC_MIT_SHA256);
  }
});

test('NEGATIVE: the published 0.13.10-2 notices, with astral-codec 0.0.16 at 072c722c, fail cert/notices.mjs', async () => {
  const published0162 = 'https://raw.githubusercontent.com/astral-sh/astral-codec/072c722cbe4632ac4e938fa53bf15ce27ad4d5df/LICENSE-MIT';
  const published = astralSections(['archive-trait 0.0.16', 'tar-codec 0.0.16', 'tar-framing 0.0.16'], published0162);
  const first = ASTRAL_CODEC[0].replaceAll('.', '\\.');
  await assert.rejects(runNotices(noticesOf(crateVersions(), published)), new RegExp(`THIRD-PARTY-NOTICES\\.md must name ${first}, the astral-codec release uv links`));
  const stale = astralSections(ASTRAL_CODEC, published0162);
  await assert.rejects(runNotices(noticesOf(crateVersions(), stale)), new RegExp(`${first} ships no licence file: its section carries astral-codec's LICENSE-MIT at ${ASTRAL_CODEC_COMMIT.slice(0, 8)}`));
});

const PIN_0_0_18 = 'https://raw.githubusercontent.com/astral-sh/astral-codec/94c76a0b8820799776ad137363fd93c298a70ead/LICENSE-MIT';

test('NEGATIVE: the published 0.13.13-2 notices, with astral-codec 0.0.18 at 94c76a0b, fail cert/notices.mjs', async () => {
  const published = astralSections(['archive-trait 0.0.18', 'tar-codec 0.0.18', 'tar-framing 0.0.18'], PIN_0_0_18);
  await assert.rejects(runNotices(noticesOf(crateVersions(), published)), /THIRD-PARTY-NOTICES\.md must name archive-trait 0\.0\.21, the astral-codec release uv links/);
  await assert.rejects(runNotices(noticesOf(crateVersions(), astralSections(ASTRAL_CODEC, PIN_0_0_18))), /archive-trait 0\.0\.21 ships no licence file: its section carries astral-codec's LICENSE-MIT at 0e9ec1de/);
  assert.equal(crateLicences['archive-trait 0.0.18'].url, PIN_0_0_18, "0.0.18's pin stays for the published builds");
  assert.notEqual(crateLicences['archive-trait 0.0.18'].sha256, ASTRAL_CODEC_MIT_SHA256, "astral-codec's LICENSE-MIT changed between the two commits");
});

test('notices: rust-crate-notices.mjs gives the astral-codec crates their pinned licence, and the result passes cert/notices.mjs', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wasi-uv-notices-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const packages = ASTRAL_CODEC.map((crate) => {
    const [name, version] = crate.split(' ');
    const crateDir = join(root, `${name}-${version}`);
    mkdirSync(crateDir);
    writeFileSync(join(crateDir, 'Cargo.toml'), '');
    return { name, version, license: 'MIT OR Apache-2.0', source: 'registry+https://github.com/rust-lang/crates.io-index', manifest_path: join(crateDir, 'Cargo.toml') };
  });
  writeFileSync(join(root, 'meta.json'), JSON.stringify({ packages }));
  writeFileSync(join(root, 'tree.txt'), [`uv v${recipeVersion()} (/work/uv/crates/uv)`, ...ASTRAL_CODEC.map((c) => c.replace(' ', ' v'))].join('\n'));
  const r = spawnSync(process.execPath, [new URL('../rust-crate-notices.mjs', import.meta.url).pathname, join(root, 'meta.json'), join(root, 'tree.txt')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Copyright \(c\) 2025-2026 Astral Software Inc\.\nCopyright \(c\) 2026 OpenAI/);
  return runNotices(noticesOf(crateVersions(), [r.stdout]));
});

test("timeout.mjs logs the timeout it causes on purpose as expected, not as a 'wasi-uv: FAIL' line", async () => {
  const { expected } = await import('../../packages/wasi-uv/cert/timeout.mjs');
  const line = "wasi-uv: FAIL uv run --no-project python -c 'import time; time.sleep(600)': no exit within 15 s (detached, polled; 16 s)";
  assert.doesNotMatch(expected(line), /^wasi-uv: FAIL/);
  assert.match(expected(line), /^timeout: expected, the row hangs uv on purpose: uv run .*: no exit within 15 s \(detached, polled; 16 s\)$/);
  const start = 'wasi-uv: /home/t$ uv run --no-project python (detached, polled, budget 15 s)';
  assert.equal(expected(start), start);
});

const negativeOf = (spec, version) => certMeta.negatives.filter((n) => n.version === version && n.specs.includes(spec));
const failure = (check) => {
  try {
    check();
  } catch (err) {
    return err.message;
  }
  return assert.fail('the check passed');
};

const REDIRECT_WARNING = 'warning: Using `.venv` redirect files is experimental and may change without warning. Pass `--preview-features venv-redirect-files` to disable this warning.\n';
const INSTALLED = 'Resolved 1 package in 4ms\nPrepared 1 package in 7ms\nInstalled 1 package in 11ms\n + idna==3.20\n';
const PY = pythonRelease(pythonPin(pkg));
const INSTALL_0_13_17 = `Using Python ${PY.patch} environment at: /home/uvr/proj/../envs/default\n${INSTALLED}`;
const MISSING_0_13_9 = 'error: Broken virtual environment `/home/uvr/proj/missing`: missing `pyvenv.cfg`\n';
const SYNC_0_13_17 = `Resolved 2 packages in 6ms\n${INSTALLED.split('\n').slice(1).join('\n')}`;
const NO_VENV_0_13_8 = 'error: No virtual environment found; run `uv venv` to create an environment, or pass `--system` to install into a non-virtual environment\n';
const LIST = 'Package Version\n------- -------\nidna    3.20\n';
const VENV_AT = (path) => `Using CPython ${PY.patch} interpreter at: /usr/bin/python\nCreating virtual environment at: ${path}\n`;
const VENV_KEPT_0_13_17 = `${VENV_AT('../envs/default')}error: Failed to create virtual environment\n  cause: A virtual environment already exists at: ../envs/default\n\nhint: Use the \`--clear\` flag or set \`UV_VENV_CLEAR=1\` to replace the existing virtual environment\n`;
const VENV_CLEAR_0_13_17 = `${VENV_AT('../envs/default')}Activate with: source ../envs/default/bin/activate\n`;
const VENV_0_13_16 = `${VENV_AT('.venv')}error: Failed to create virtual environment\n  cause: File exists at \`.venv\`\n`;

test("redirect: uv 0.13.17's .venv redirect output passes every row", () => {
  assert.equal(olderThan(recipeVersion(), '0.13.17'), false, "recipe.yaml's uv is 0.13.17 or newer");
  assert.equal(olderThan(SINCE, '0.13.17'), true);
  assert.match(REDIRECT_WARNING, WARNING);
  checkPipInstall(assert, 'uv pip install idna', ran('', 0, INSTALL_0_13_17), PY.minor);
  checkPipInstall(assert, 'uv pip install idna', ran('', 0, INSTALL_0_13_17.replace('/home/uvr/proj/../envs/default', '/home/uvr/envs/default')), PY.minor);
  checkPipList(assert, 'uv pip list', ran(LIST));
  checkMissingTarget(assert, 'uv pip install idna', ran('', 2, MISSING_0_13_9));
  checkVenvKept(assert, 'uv venv', ran('', 2, VENV_KEPT_0_13_17));
  checkVenvClear(assert, 'uv venv --clear', ran('', 0, VENV_CLEAR_0_13_17));
  checkSync(assert, 'uv sync', ran('', 0, SYNC_0_13_17));
  checkPrefix(assert, 'python', ran('3.20 /home/uvr/envs/app\n'), '/home/uvr/envs/app');
  checkRedirectFile(assert, 'cat proj/.venv', ran('../envs/default\n'), '../envs/default\n');
});

test('NEGATIVE: the published 0.13.8-1 skips a .venv redirect file and fails the redirect rows', () => {
  assert.throws(() => checkPipInstall(assert, 'uv pip install idna', ran('', 2, NO_VENV_0_13_8), PY.minor), /rc=2[\s\S]*an older uv skips a \.venv that is a file/);
  assert.throws(() => checkMissingTarget(assert, 'uv pip install idna', ran('', 2, NO_VENV_0_13_8)), /a redirect to a missing environment is uv's error/);
});

test("NEGATIVE: the published 0.13.16-2 calls redirect files experimental, stops uv venv at one, and cert/meta.json's negatives expects that failure (slicc-kernel 1.195.29, 2026-12-24)", () => {
  const messages = {
    'redirect.mjs': failure(() => checkPipInstall(assert, 'uv pip install idna', ran('', 0, `${REDIRECT_WARNING}${INSTALL_0_13_17}`), PY.minor)),
    'redirect-symlink.mjs': failure(() => checkLinkedPipInstall(assert, 'uv pip install idna', ran('', 0, `${REDIRECT_WARNING}${LINKED_INSTALL_0_13_17}`), PY.minor)),
  };
  for (const [spec, message] of Object.entries(messages)) {
    const [entry, ...more] = negativeOf(spec, '0.13.16-2');
    assert.deepEqual(more, []);
    assert.ok(expectMatches(parseExpect(entry.expect), message), message);
  }
  assert.throws(() => checkPipList(assert, 'uv pip list', ran(LIST, 0, REDIRECT_WARNING)), /without a warning since 0\.13\.17/);
  assert.throws(() => checkSync(assert, 'uv sync', ran('', 0, `${REDIRECT_WARNING}${SYNC_0_13_17}`)), /without a warning since 0\.13\.17/);
  assert.throws(() => checkVenvKept(assert, 'uv venv', ran('', 2, VENV_0_13_16)), /an older uv stops at the redirect file itself/);
  assert.throws(() => checkVenvClear(assert, 'uv venv --clear', ran('', 2, VENV_0_13_16)), /rc=2/);
});

test('NEGATIVE: a redirect row fails on a crash, the wrong environment or a rewritten redirect file', () => {
  assert.throws(() => checkPipInstall(assert, 'uv pip install idna', ran('', 134, "thread 'main' panicked at crates/uv-fs\nuv: wasm trap in thread 2: unreachable\n"), PY.minor), /not a crash/);
  assert.throws(() => checkPipInstall(assert, 'uv pip install idna', ran('', 0, INSTALL_0_13_17.replace('envs/default', 'proj/sub/.venv')), PY.minor), /the redirect's environment/);
  assert.throws(() => checkPipInstall(assert, 'uv pip install idna', ran('', 0, INSTALL_0_13_17.replace(`Using Python ${PY.patch}`, 'Using Python 3.14.2')), PY.minor), new RegExp(`the redirect's environment, on python ${PY.minor.replaceAll('.', '\\.')}`));
  assert.throws(() => checkPipInstall(assert, 'uv pip install idna', ran('', 0, INSTALL_0_13_17.replace(' + idna==3.20\n', '')), PY.minor), /idna is installed/);
  assert.throws(() => checkPipList(assert, 'uv pip list', ran('Package Version\n------- -------\n')), /reads the redirect's environment/);
  assert.throws(() => checkVenvKept(assert, 'uv venv', ran('', 2, VENV_KEPT_0_13_17.replace(/^hint: .*\n/m, ''))), /names the flag/);
  assert.throws(() => checkVenvClear(assert, 'uv venv --clear', ran('', 0, VENV_AT('.venv'))), /makes the environment \.venv redirects to anew/);
  assert.throws(() => checkMissingTarget(assert, 'uv pip install idna', ran('', 0, '')), /rc=0/);
  assert.throws(() => checkSync(assert, 'uv sync', ran('', 2, 'error: Project virtual environment directory `/home/uvr/app/.venv` cannot be used because it is not a valid Python environment (no Python executable was found)\n')), /rc=2/);
  assert.throws(() => checkSync(assert, 'uv sync', ran('', 0, 'Resolved 2 packages in 6ms\nChecked 1 package in 1ms\n')), /idna is installed/);
  assert.throws(() => checkPrefix(assert, 'python', ran('3.20 /home/uvr/app/.venv\n'), '/home/uvr/envs/app'), /imports from \/home\/uvr\/envs\/app/);
  assert.throws(() => checkRedirectFile(assert, 'cat app/.venv', ran('', 1), '../envs/app\n'), /still a regular file/);
  assert.throws(() => checkRedirectFile(assert, 'cat app/.venv', ran('/home/uvr/envs/app\n'), '../envs/app\n'), /leaves the redirect file as it was/);
});

const LINKED_INSTALL_0_13_17 = `Using Python ${PY.patch} environment at: /home/uvs/shared/env\n${INSTALLED}`;
const LINKED_INSTALL_0_13_12 = `Using Python ${PY.patch} environment at: env\n${INSTALLED}`;
const LINK = '../shared/redirect\nenv\n';

test("redirect-symlink: uv 0.13.17's output for a .venv symlink to a redirect file passes every row", () => {
  assert.equal(olderThan(recipeVersion(), LINKED_SINCE), false, `recipe.yaml's uv is ${LINKED_SINCE} or newer`);
  checkLinkedPipInstall(assert, 'uv pip install idna', ran('', 0, LINKED_INSTALL_0_13_17), PY.minor);
  checkLinkedPipInstall(assert, 'uv pip install idna', ran('', 0, LINKED_INSTALL_0_13_17.replace('/home/uvs/shared/env', '/home/uvs/link/../shared/env')), PY.minor);
  checkPrefix(assert, 'python', ran('3.20 /home/uvs/shared/env\n'), '/home/uvs/shared/env');
  checkUntouched(assert, untouchedScript('link/env'), ran(UNTOUCHED), 'link/env');
  checkLink(assert, 'readlink link/.venv', ran(LINK), LINK);
  checkSync(assert, 'uv sync', ran('', 0, SYNC_0_13_17));
  checkPrefix(assert, 'uv run python', ran('3.20 /home/uvs/appshared/env\n'), '/home/uvs/appshared/env');
  checkUntouched(assert, untouchedScript('app/env'), ran(UNTOUCHED), 'app/env');
});

test('redirect-symlink: the untouched check asks the environment beside the link for idna and its keep file', () => {
  const script = untouchedScript('link/env');
  assert.match(script, /^link\/env\/bin\/python -c '[^']*find_spec\("idna"\)[^']*' && test -f link\/env\/keep && echo kept$/);
});

test("NEGATIVE: the published 0.13.12-1 resolves a symlinked redirect from the link's directory and fails the redirect-symlink rows", () => {
  assert.equal(olderThan('0.13.12', LINKED_SINCE), true);
  assert.throws(() => checkLinkedPipInstall(assert, 'uv pip install idna', ran('', 0, LINKED_INSTALL_0_13_12), PY.minor), /an older uv resolves it from the link's directory and takes link\/env/);
  assert.throws(() => checkUntouched(assert, untouchedScript('link/env'), ran('present\nkept\n'), 'link/env'), /link\/env, beside the \.venv symlink, is not the redirect's environment/);
  assert.throws(() => checkPrefix(assert, 'uv run python', ran('3.20 /home/uvs/app/env\n'), '/home/uvs/appshared/env'), /imports from \/home\/uvs\/appshared\/env/);
  assert.throws(() => checkUntouched(assert, untouchedScript('app/env'), ran('present\nkept\n'), 'app/env'), /app\/env, beside the \.venv symlink/);
});

test('NEGATIVE: a redirect-symlink row fails on a crash, no install, a lost keep file or a replaced link', () => {
  assert.throws(() => checkLinkedPipInstall(assert, 'uv pip install idna', ran('', 134, "thread 'main' panicked at crates/uv-fs\n"), PY.minor), /not a crash/);
  assert.throws(() => checkLinkedPipInstall(assert, 'uv pip install idna', ran('', 2, 'error: Operation not supported (os error 58)\n'), PY.minor), /rc=2/);
  assert.throws(() => checkLinkedPipInstall(assert, 'uv pip install idna', ran('', 0, LINKED_INSTALL_0_13_17.replace(`Using Python ${PY.patch}`, 'Using Python 3.14.2')), PY.minor), /physical directory/);
  assert.throws(() => checkLinkedPipInstall(assert, 'uv pip install idna', ran('', 0, LINKED_INSTALL_0_13_17.replace(' + idna==3.20\n', '')), PY.minor), /idna is installed/);
  assert.throws(() => checkUntouched(assert, untouchedScript('link/env'), ran('absent\n', 1), 'link/env'), /rc=1/);
  assert.throws(() => checkLink(assert, 'readlink link/.venv', ran('', 1), LINK), /still a symlink/);
  assert.throws(() => checkLink(assert, 'readlink link/.venv', ran('/home/uvs/shared/env\nenv\n'), LINK), /leaves the symlink and the redirect file as they were/);
});

const PUBLISHED_0_13_10_1 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.10-1.package.json', import.meta.url), 'utf8'));
const catalogPython = JSON.parse(readFileSync(new URL('../../packages/wasix-python/package/package.json', import.meta.url), 'utf8')).version;
const packagesDir = new URL('../../packages/', import.meta.url);
const pyFloors = () => readdirSync(packagesDir)
  .filter((p) => p.startsWith('py-'))
  .map((p) => { try { return JSON.parse(readFileSync(new URL(`${p}/package/package.json`, packagesDir), 'utf8')); } catch { return null; } })
  .filter((m) => m?.dependencies?.[PYTHON])
  .map((m) => [m.name, seriesRange(m.dependencies[PYTHON])?.floor ?? m.dependencies[PYTHON]]);
const ONE_PYTHON = 'node packages/wasi-uv/cert/lib/one-python.mjs --tarball .homescoop-out/package.tgz';
const listSays = (...patches) => `/usr/bin/python3\n${patches.map((p) => `cpython-${p}-wasi-wasm32-none    /usr/bin/python3\n`).join('')}`;

function manifestTarball (work, manifest) {
  const d = mkdtempSync(join(work, 'uv-'));
  mkdirSync(join(d, 'package'));
  writeFileSync(join(d, 'package', 'package.json'), JSON.stringify(manifest));
  const tgz = join(d, 'wasi-uv.tgz');
  const r = spawnSync('tar', ['czf', tgz, '-C', d, 'package']);
  assert.equal(r.status, 0, String(r.stderr));
  return tgz;
}

test("python: package.json pins one exact wasix-python in the series of the catalog's python and of every py-* (homescoop#2431)", () => {
  assert.equal(pythonPin(pkg), pkg.dependencies[PYTHON]);
  assert.equal(PY.minor, pythonRelease(catalogPython).minor, `wasi-uv's ${PYTHON} ${PY.version} is in the series of packages/wasix-python's ${catalogPython}`);
  const floors = pyFloors();
  assert.ok(floors.length > 10, `py-* packages that take ${PYTHON}: ${floors.length}`);
  for (const [name, floor] of floors) assert.equal(pythonRelease(floor).minor, PY.minor, `${name} takes ${PYTHON} from ${floor}, wasi-uv pins ${PY.version}`);
  assert.equal(newestFrom(certMeta), PY.version, 'cert/meta.json needsInstall runs uv on the python package.json pins');
  assert.ok(certMeta.ci.includes(ONE_PYTHON), `cert/meta.json ci runs ${ONE_PYTHON}`);
});

test("NEGATIVE: the published 0.13.10-1 pins wasix-python 3.14.2-24, outside the catalog's series, and fails python.mjs beside the catalog's python", () => {
  assert.equal(PUBLISHED_0_13_10_1.name, pkg.name);
  assert.equal(PUBLISHED_0_13_10_1.version, '0.13.10-1');
  const old = pythonRelease(pythonPin(PUBLISHED_0_13_10_1));
  assert.equal(old.version, '3.14.2-24');
  assert.notEqual(old.minor, pythonRelease(catalogPython).minor);
  assert.throws(() => checkPin(assert, PUBLISHED_0_13_10_1, PY), new RegExp(`@ai-ecoverse/wasi-uv@0\\.13\\.10-1 pins @ai-ecoverse/wasix-python 3\\.14\\.2-24, but the python beside it is ${PY.version.replaceAll('.', '\\.')}: npm nests 3\\.14\\.2-24 under uv`));
  assert.throws(() => checkFind(assert, 'uv python find', ran(listSays('3.14.2')), PY), /no other python/);
});

test('python.mjs: the python beside uv is the one it pins, and uv finds and runs it', async () => {
  assert.deepEqual(checkPin(assert, pkg, PY), PY);
  checkFind(assert, 'uv python find', ran(listSays(PY.patch)), PY);
  checkFind(assert, 'uv python find', ran(listSays(PY.patch, PY.patch)), PY);
  checkRuns(assert, 'uv run', ran(`${PY.patch}\n`), PY);
  const read = async (p) => (p === `/node_modules/${PYTHON}/package.json` ? JSON.stringify({ name: PYTHON, version: PY.version }) : null);
  assert.deepEqual(await pythonUnderTest(read), PY);
  await assert.rejects(pythonUnderTest(async () => null), /no @ai-ecoverse\/wasix-python beside uv/);
});

test('NEGATIVE: python.mjs fails a second python, a crash, another version and a pin that is not one exact release', () => {
  assert.throws(() => checkFind(assert, 'uv python find', ran(listSays(PY.patch, '3.14.2')), PY), /no other python/);
  assert.throws(() => checkFind(assert, 'uv python find', ran('', 134, "thread 'main' panicked\nuv: wasm trap in thread 1: unreachable\n"), PY), /not a crash/);
  assert.throws(() => checkFind(assert, 'uv python find', ran('error: No interpreter found\n', 2), PY), /rc=2/);
  assert.throws(() => checkRuns(assert, 'uv run', ran('3.14.2\n'), PY), new RegExp(`CPython ${PY.patch.replaceAll('.', '\\.')}`));
  for (const spec of [pythonSeries('3.15.0-1'), '^3.15.2-2', '3.15.2', 'latest', undefined]) {
    assert.throws(() => pythonPin({ name: pkg.name, version: pkg.version, dependencies: spec === undefined ? {} : { [PYTHON]: spec } }), /not one exact X\.Y\.Z-N/, String(spec));
  }
  assert.throws(() => pythonRelease('3.15'), /not an X\.Y\.Z-N release/);
});

test('no cert spec names a python X.Y: they read it from the wasix-python beside uv, so a re-pin needs no spec edit', () => {
  for (const f of specs) {
    const text = source(f).replaceAll('3.14.0.1', '').replaceAll('3\\.14\\.0\\.1', '');
    assert.doesNotMatch(text, /(?<![\d.])3(?:\.|\\\.)1\d(?!\d)/, `${f} names a python X.Y`);
  }
  assert.match(source('compile.mjs'), /--python-version 3\.14\.0\.1/, "compile.mjs's invalid four-part request is the one exception, whatever the python");
});

test("npm: next to the catalog's python the package resolves one python, and the published 0.13.10-1 needs a second (homescoop#2431)", () => {
  const work = mkdtempSync(join(tmpdir(), 'wasi-uv-one-python-'));
  const offline = ['--offline', '--cache', join(work, 'cache'), '--loglevel', 'error'];
  try {
    const tgz = manifestTarball(work, pkg);
    assert.deepEqual(tarballManifest(tgz), pkg);
    const lock = lockFor(tgz, fakePython(PY.version, work), work, [], offline);
    assert.deepEqual(onePythonErrors({ manifest: pkg, meta: certMeta, catalog: PY.version, lock }), []);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_13_10_1), fakePython(PY.version, work), work, [], offline), /ENOTCACHED/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("NEGATIVE: one-python.mjs fails the published 0.13.10-1 as npm resolves it next to wasix-python 3.15.2-2 (2026-12-07)", () => {
  const lock = { packages: {
    '': { name: 'neg' },
    'node_modules/@ai-ecoverse/wasi-uv': { version: '0.13.10-1' },
    'node_modules/@ai-ecoverse/wasi-uv/node_modules/@ai-ecoverse/wasix-python': { version: '3.14.2-24' },
    'node_modules/@ai-ecoverse/wasix-python': { version: '3.15.2-2' },
  } };
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.14.2-24` : n)) };
  assert.deepEqual(onePythonErrors({ manifest: PUBLISHED_0_13_10_1, meta, catalog: '3.15.2-2', lock }), [
    "@ai-ecoverse/wasi-uv@0.13.10-1 pins @ai-ecoverse/wasix-python 3.14.2-24, but the catalog's python (npm latest) is 3.15.2-2",
    'a second python: node_modules/@ai-ecoverse/wasi-uv/node_modules/@ai-ecoverse/wasix-python 3.14.2-24',
  ]);
  assert.match(onePythonErrors({ manifest: PUBLISHED_0_13_10_1, meta: certMeta, catalog: '3.15.2-2', lock })[0], new RegExp(`needsInstall runs uv on @ai-ecoverse/wasix-python@${PY.version.replaceAll('.', '\\.')}, not the 3\\.14\\.2-24`));
  assert.match(onePythonErrors({ manifest: { name: pkg.name, version: '0.13.10-9', dependencies: { [PYTHON]: pythonSeries('3.15.2-1') } }, meta: certMeta, catalog: '3.15.2-2', lock: { packages: { [`node_modules/${PYTHON}`]: { version: '3.15.2-2' } } } })[0], /not one exact X\.Y\.Z-N/);
});

const PUBLISHED_0_13_13_1 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.13-1.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_13_13_2 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.13-2.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_13_14_1 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.14-1.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_13_14_2 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.14-2.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_13_14_3 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.14-3.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_13_15_1 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.15-1.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_13_15_4 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.15-4.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_13_15_6 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.15-6.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_13_15_7 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.15-7.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_13_16_1 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.13.16-1.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_14_0_1 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.14.0-1.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_14_0_2 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.14.0-2.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_14_0_3 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.14.0-3.package.json', import.meta.url), 'utf8'));
const PUBLISHED_0_14_0_4 = JSON.parse(readFileSync(new URL('./fixtures/wasi-uv/wasi-uv-0.14.0-4.package.json', import.meta.url), 'utf8'));
const NESTED = `node_modules/${pkg.name}/node_modules/${PYTHON}`;

function checkNestsOld (published, oldPin, manifest, meta = certMeta) {
  const py = pythonRelease(pythonPin(manifest));
  const old = pythonPin(published);
  assert.equal(old, oldPin);
  assert.notEqual(old, py.version, `${manifest.name}@${manifest.version} still pins ${PYTHON} ${py.version}, the python ${published.version} pins`);
  assert.equal(published.name, manifest.name);
  assert.notEqual(published.version, manifest.version);
  assert.equal(pythonRelease(old).minor, py.minor, 'the same 3.15 series: only the exact pin nests a second python');
  const lock = { packages: {
    '': { name: 'neg' },
    [`node_modules/${manifest.name}`]: { version: published.version },
    [NESTED]: { version: old },
    [`node_modules/${PYTHON}`]: { version: py.version },
  } };
  assert.deepEqual(onePythonErrors({ manifest: published, meta, catalog: py.version, lock }), [
    `cert/meta.json needsInstall runs uv on ${PYTHON}@${newestFrom(meta)}, not the ${old} ${manifest.name}@${published.version} pins`,
    `${manifest.name}@${published.version} pins ${PYTHON} ${old}, but the catalog's python (npm latest) is ${py.version}`,
    `a second python: ${NESTED} ${old}`,
  ]);
  assert.deepEqual(onePythonErrors({ manifest, meta, catalog: py.version, lock: { packages: { '': { name: 'pos' }, [`node_modules/${manifest.name}`]: { version: manifest.version }, [`node_modules/${PYTHON}`]: { version: py.version } } } }), []);
  assert.throws(() => checkPin(assert, published, py), new RegExp(`@ai-ecoverse/wasi-uv@${esc(published.version)} pins @ai-ecoverse/wasix-python ${esc(old)}, but the python beside it is ${esc(py.version)}: npm nests ${esc(old)} under uv`));
  return { py, old };
}

function checkRePinNegative (manifest, meta = certMeta) {
  assert.equal(PUBLISHED_0_13_13_1.version, '0.13.13-1');
  assert.equal(PUBLISHED_0_13_13_2.version, '0.13.13-2');
  const { dependencies, version, ...rest } = PUBLISHED_0_13_13_1;
  const { dependencies: rePinned, version: rePinnedVersion, ...same } = PUBLISHED_0_13_13_2;
  assert.deepEqual(rest, same, 'the published 0.13.13-1 and its re-pin 0.13.13-2 differ only in their version and their python');
  assert.deepEqual(Object.keys(dependencies), Object.keys(rePinned));
  assert.notEqual(version, rePinnedVersion);
  assert.equal(pythonPin(PUBLISHED_0_13_13_2), '3.15.3-1');
  const { py, old } = checkNestsOld(PUBLISHED_0_13_13_1, '3.15.2-2', manifest, meta);
  assert.throws(() => checkFind(assert, 'uv python find', ran(listSays(pythonRelease(old).patch)), py), /no other python/);
}

test("NEGATIVE: the published 0.13.13-1 pins wasix-python 3.15.2-2 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  checkRePinNegative(pkg);
});

test('the 0.13.13-1 NEGATIVE compares the two published manifests, so an upstream bump or a later -N needs no edit', () => {
  const bumped = { ...pkg, version: '0.14.0-5', homescoop: { ...pkg.homescoop, upstream: '0.14.0' } };
  checkRePinNegative(bumped);
  assert.notDeepEqual(PUBLISHED_0_13_13_1.homescoop, bumped.homescoop);
});

test("NEGATIVE: with the pin before 0.13.13-2's re-pin (#2533): 3.15.2-2, with cert/meta.json's needsInstall on it or not, the 0.13.13-1 NEGATIVE fails", () => {
  const unpinned = { ...pkg, dependencies: { ...pkg.dependencies, [PYTHON]: '3.15.2-2' } };
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.2-2` : n)) };
  assert.throws(() => checkRePinNegative(unpinned, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.2-2, the python 0\.13\.13-1 pins/);
  assert.throws(() => checkRePinNegative(unpinned), /still pins @ai-ecoverse\/wasix-python 3\.15\.2-2, the python 0\.13\.13-1 pins/);
});

test("NEGATIVE: the published 0.13.14-1 pins wasix-python 3.15.3-1 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_13_14_1.version, '0.13.14-1');
  checkNestsOld(PUBLISHED_0_13_14_1, '3.15.3-1', pkg);
  const bumped = { ...pkg, version: '0.14.0-5', homescoop: { ...pkg.homescoop, upstream: '0.14.0' } };
  checkNestsOld(PUBLISHED_0_13_14_1, '3.15.3-1', bumped);
});

test("NEGATIVE: with the pin before 0.13.14-2's re-pin: 3.15.3-1, with cert/meta.json's needsInstall on it or not, the 0.13.14-1 NEGATIVE fails", () => {
  const unpinned = { ...pkg, dependencies: { ...pkg.dependencies, [PYTHON]: '3.15.3-1' } };
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-1` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_14_1, '3.15.3-1', unpinned, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-1, the python 0\.13\.14-1 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_14_1, '3.15.3-1', unpinned), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-1, the python 0\.13\.14-1 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_14_1, '3.15.3-1', PUBLISHED_0_13_14_1), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-1, the python 0\.13\.14-1 pins/);
});

test("NEGATIVE: the published 0.13.14-2 pins wasix-python 3.15.3-3 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_13_14_2.version, '0.13.14-2');
  const { dependencies, version, ...rest } = PUBLISHED_0_13_14_1;
  const { dependencies: rePinned, version: rePinnedVersion, ...same } = PUBLISHED_0_13_14_2;
  assert.deepEqual(rest, same, 'the published 0.13.14-1 and its re-pin 0.13.14-2 differ only in their version and their python');
  assert.deepEqual(Object.keys(dependencies), Object.keys(rePinned));
  assert.notEqual(version, rePinnedVersion);
  assert.equal(pythonPin(PUBLISHED_0_13_14_1), '3.15.3-1');
  checkNestsOld(PUBLISHED_0_13_14_2, '3.15.3-3', pkg);
  const bumped = { ...pkg, version: '0.14.0-5', homescoop: { ...pkg.homescoop, upstream: '0.14.0' } };
  checkNestsOld(PUBLISHED_0_13_14_2, '3.15.3-3', bumped);
});

test("NEGATIVE: with the pin before 0.13.14-3's re-pin: 3.15.3-3, with cert/meta.json's needsInstall on it or not, the 0.13.14-2 NEGATIVE fails", () => {
  const unpinned = { ...pkg, dependencies: { ...pkg.dependencies, [PYTHON]: '3.15.3-3' } };
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-3` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_14_2, '3.15.3-3', unpinned, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-3, the python 0\.13\.14-2 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_14_2, '3.15.3-3', unpinned), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-3, the python 0\.13\.14-2 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_14_2, '3.15.3-3', PUBLISHED_0_13_14_2), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-3, the python 0\.13\.14-2 pins/);
});

test("NEGATIVE: the published 0.13.14-3 pins wasix-python 3.15.3-4 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_13_14_3.version, '0.13.14-3');
  const { dependencies, version, ...rest } = PUBLISHED_0_13_14_2;
  const { dependencies: rePinned, version: rePinnedVersion, ...same } = PUBLISHED_0_13_14_3;
  assert.deepEqual(rest, same, 'the published 0.13.14-2 and its re-pin 0.13.14-3 differ only in their version and their python');
  assert.deepEqual(Object.keys(dependencies), Object.keys(rePinned));
  assert.notEqual(version, rePinnedVersion);
  assert.equal(pythonPin(PUBLISHED_0_13_14_2), '3.15.3-3');
  checkNestsOld(PUBLISHED_0_13_14_3, '3.15.3-4', pkg);
  const bumped = { ...pkg, version: '0.14.0-5', homescoop: { ...pkg.homescoop, upstream: '0.14.0' } };
  checkNestsOld(PUBLISHED_0_13_14_3, '3.15.3-4', bumped);
});

test("NEGATIVE: with the pin before 0.13.14-4's re-pin: 3.15.3-4, with cert/meta.json's needsInstall on it or not, the 0.13.14-3 NEGATIVE fails", () => {
  const unpinned = { ...pkg, dependencies: { ...pkg.dependencies, [PYTHON]: '3.15.3-4' } };
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-4` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_14_3, '3.15.3-4', unpinned, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-4, the python 0\.13\.14-3 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_14_3, '3.15.3-4', unpinned), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-4, the python 0\.13\.14-3 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_14_3, '3.15.3-4', PUBLISHED_0_13_14_3), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-4, the python 0\.13\.14-3 pins/);
});

test("NEGATIVE: the published 0.13.15-1 pins wasix-python 3.15.3-5 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_13_15_1.version, '0.13.15-1');
  const { dependencies, version, homescoop, ...rest } = PUBLISHED_0_13_14_3;
  const { dependencies: rePinned, version: rePinnedVersion, homescoop: bumpedHomescoop, ...same } = PUBLISHED_0_13_15_1;
  assert.deepEqual(rest, same, 'the published 0.13.14-3 and 0.13.15-1 differ only in their version, their upstream and their python');
  assert.deepEqual({ ...homescoop, upstream: bumpedHomescoop.upstream }, bumpedHomescoop);
  assert.equal(bumpedHomescoop.upstream, '0.13.15');
  assert.deepEqual(Object.keys(dependencies), Object.keys(rePinned));
  assert.notEqual(version, rePinnedVersion);
  assert.equal(pythonPin(PUBLISHED_0_13_14_3), '3.15.3-4');
  checkNestsOld(PUBLISHED_0_13_15_1, '3.15.3-5', pkg);
  const bumped = { ...pkg, version: '0.14.0-5', homescoop: { ...pkg.homescoop, upstream: '0.14.0' } };
  checkNestsOld(PUBLISHED_0_13_15_1, '3.15.3-5', bumped);
});

test("NEGATIVE: with the pin before 0.13.15-2's re-pin: 3.15.3-5, with cert/meta.json's needsInstall on it or not, the 0.13.15-1 NEGATIVE fails", () => {
  const unpinned = { ...pkg, dependencies: { ...pkg.dependencies, [PYTHON]: '3.15.3-5' } };
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-5` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_15_1, '3.15.3-5', unpinned, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-5, the python 0\.13\.15-1 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_15_1, '3.15.3-5', unpinned), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-5, the python 0\.13\.15-1 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_15_1, '3.15.3-5', PUBLISHED_0_13_15_1), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-5, the python 0\.13\.15-1 pins/);
});

test("NEGATIVE: the published 0.13.15-4 pins wasix-python 3.15.3-6 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_13_15_4.version, '0.13.15-4');
  const { dependencies, version, ...rest } = PUBLISHED_0_13_15_1;
  const { dependencies: rePinned, version: rePinnedVersion, ...same } = PUBLISHED_0_13_15_4;
  assert.deepEqual(rest, same, 'the published 0.13.15-1 and 0.13.15-4 differ only in their version and their python');
  assert.deepEqual(Object.keys(dependencies), Object.keys(rePinned));
  assert.notEqual(version, rePinnedVersion);
  assert.equal(pythonPin(PUBLISHED_0_13_15_1), '3.15.3-5');
  checkNestsOld(PUBLISHED_0_13_15_4, '3.15.3-6', pkg);
  const bumped = { ...pkg, version: '0.14.0-5', homescoop: { ...pkg.homescoop, upstream: '0.14.0' } };
  checkNestsOld(PUBLISHED_0_13_15_4, '3.15.3-6', bumped);
});

test("NEGATIVE: with the pin before 0.13.15-5's re-pin: 3.15.3-6, with cert/meta.json's needsInstall on it or not, the 0.13.15-4 NEGATIVE fails", () => {
  const unpinned = { ...pkg, dependencies: { ...pkg.dependencies, [PYTHON]: '3.15.3-6' } };
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-6` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_15_4, '3.15.3-6', unpinned, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-6, the python 0\.13\.15-4 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_15_4, '3.15.3-6', unpinned), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-6, the python 0\.13\.15-4 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_15_4, '3.15.3-6', PUBLISHED_0_13_15_4), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-6, the python 0\.13\.15-4 pins/);
});

test("NEGATIVE: the published 0.13.15-6 pins wasix-python 3.15.3-7 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_13_15_6.version, '0.13.15-6');
  const { dependencies, version, ...rest } = PUBLISHED_0_13_15_4;
  const { dependencies: rePinned, version: rePinnedVersion, ...same } = PUBLISHED_0_13_15_6;
  assert.deepEqual(rest, same, 'the published 0.13.15-4 and 0.13.15-6 differ only in their version and their python');
  assert.deepEqual(Object.keys(dependencies), Object.keys(rePinned));
  assert.notEqual(version, rePinnedVersion);
  assert.equal(pythonPin(PUBLISHED_0_13_15_4), '3.15.3-6');
  checkNestsOld(PUBLISHED_0_13_15_6, '3.15.3-7', pkg);
  const bumped = { ...pkg, version: '0.14.0-5', homescoop: { ...pkg.homescoop, upstream: '0.14.0' } };
  checkNestsOld(PUBLISHED_0_13_15_6, '3.15.3-7', bumped);
});

test("NEGATIVE: with the pin before 0.13.15-7's re-pin: 3.15.3-7, with cert/meta.json's needsInstall on it or not, the 0.13.15-6 NEGATIVE fails", () => {
  const unpinned = { ...pkg, dependencies: { ...pkg.dependencies, [PYTHON]: '3.15.3-7' } };
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-7` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_15_6, '3.15.3-7', unpinned, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-7, the python 0\.13\.15-6 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_15_6, '3.15.3-7', unpinned), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-7, the python 0\.13\.15-6 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_15_6, '3.15.3-7', PUBLISHED_0_13_15_6), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-7, the python 0\.13\.15-6 pins/);
});

test('the published 0.13.15-7 is the 0.13.15-6 re-pin to wasix-python 3.15.3-8, and its manifest needs one python beside 3.15.3-8', () => {
  assert.equal(PUBLISHED_0_13_15_7.version, '0.13.15-7');
  const { dependencies, version, ...rest } = PUBLISHED_0_13_15_6;
  const { dependencies: rePinned, version: rePinnedVersion, ...same } = PUBLISHED_0_13_15_7;
  assert.deepEqual(rest, same, 'the published 0.13.15-6 and 0.13.15-7 differ only in their version and their python');
  assert.deepEqual(Object.keys(dependencies), Object.keys(rePinned));
  assert.notEqual(version, rePinnedVersion);
  const pin = pythonPin(PUBLISHED_0_13_15_7);
  assert.equal(pin, '3.15.3-8');
  assert.deepEqual(checkPin(assert, PUBLISHED_0_13_15_7, pythonRelease(pin)), pythonRelease(pin));
  const lock = { packages: { '': { name: 'pos' }, [`node_modules/${pkg.name}`]: { version: PUBLISHED_0_13_15_7.version }, [`node_modules/${PYTHON}`]: { version: pin } } };
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@${pin}` : n)) };
  assert.deepEqual(onePythonErrors({ manifest: PUBLISHED_0_13_15_7, meta, catalog: pin, lock }), []);
});

test("NEGATIVE: the published 0.13.16-1 pins wasix-python 3.15.3-8 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_13_16_1.version, '0.13.16-1');
  const { version, homescoop, ...rest } = PUBLISHED_0_13_15_7;
  const { version: newVersion, homescoop: newHomescoop, ...same } = PUBLISHED_0_13_16_1;
  assert.deepEqual(rest, same, 'the published 0.13.15-7 and 0.13.16-1 differ only in their version and their upstream');
  assert.deepEqual({ ...homescoop, upstream: '0.13.16' }, newHomescoop);
  assert.notEqual(version, newVersion);
  checkNestsOld(PUBLISHED_0_13_16_1, '3.15.3-8', pkg);
  const bumped = { ...pkg, version: '0.14.0-5', homescoop: { ...pkg.homescoop, upstream: '0.14.0' } };
  checkNestsOld(PUBLISHED_0_13_16_1, '3.15.3-8', bumped);
});

test("NEGATIVE: with the pin before 0.13.16-2's re-pin: 3.15.3-8, with cert/meta.json's needsInstall on it or not, the 0.13.16-1 NEGATIVE fails", () => {
  const unpinned = { ...pkg, dependencies: { ...pkg.dependencies, [PYTHON]: '3.15.3-8' } };
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-8` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_16_1, '3.15.3-8', unpinned, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-8, the python 0\.13\.16-1 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_16_1, '3.15.3-8', unpinned), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-8, the python 0\.13\.16-1 pins/);
  assert.throws(() => checkNestsOld(PUBLISHED_0_13_16_1, '3.15.3-8', PUBLISHED_0_13_16_1), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-8, the python 0\.13\.16-1 pins/);
});

test("NEGATIVE: the published 0.14.0-1 pins wasix-python 3.15.3-9 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_14_0_1.version, '0.14.0-1');
  checkNestsOld(PUBLISHED_0_14_0_1, '3.15.3-9', pkg);
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-9` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_14_0_1, '3.15.3-9', PUBLISHED_0_14_0_1, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-9, the python 0\.14\.0-1 pins/);
});

test("NEGATIVE: the published 0.14.0-2 pins wasix-python 3.15.3-10 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_14_0_2.version, '0.14.0-2');
  checkNestsOld(PUBLISHED_0_14_0_2, '3.15.3-10', pkg);
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-10` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_14_0_2, '3.15.3-10', PUBLISHED_0_14_0_2, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-10, the python 0\.14\.0-2 pins/);
});

test("NEGATIVE: the published 0.14.0-3 pins wasix-python 3.15.3-11 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_14_0_3.version, '0.14.0-3');
  checkNestsOld(PUBLISHED_0_14_0_3, '3.15.3-11', pkg);
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-11` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_14_0_3, '3.15.3-11', PUBLISHED_0_14_0_3, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-11, the python 0\.14\.0-3 pins/);
});

test("NEGATIVE: the published 0.14.0-4 pins wasix-python 3.15.3-12 and fails one-python.mjs and python.mjs next to the python this package pins as npm latest", () => {
  assert.equal(PUBLISHED_0_14_0_4.version, '0.14.0-4');
  checkNestsOld(PUBLISHED_0_14_0_4, '3.15.3-12', pkg);
  const meta = { ...certMeta, needsInstall: certMeta.needsInstall.map((n) => (n.startsWith(`${PYTHON}@`) ? `${PYTHON}@3.15.3-12` : n)) };
  assert.throws(() => checkNestsOld(PUBLISHED_0_14_0_4, '3.15.3-12', PUBLISHED_0_14_0_4, meta), /still pins @ai-ecoverse\/wasix-python 3\.15\.3-12, the python 0\.14\.0-4 pins/);
});

test("the README's install line names no version", () => {
  const readme = readFileSync(new URL('../../packages/wasi-uv/package/README.md', import.meta.url), 'utf8');
  assert.match(readme, /^pnpm add -g @ai-ecoverse\/wasi-uv$/m);
  assert.doesNotMatch(readme, /@ai-ecoverse\/wasi-uv@\d/);
});

test("npm: the published 0.13.13-1, 0.13.14-1, 0.13.14-2, 0.13.14-3, 0.13.15-1, 0.13.15-4, 0.13.15-6, 0.13.16-1, 0.14.0-1, 0.14.0-2 and 0.14.0-3 need a second python next to the one this package pins; this package needs none, nor does 0.13.15-7 next to 3.15.3-8", () => {
  const work = mkdtempSync(join(tmpdir(), 'wasi-uv-one-python-'));
  const offline = ['--offline', '--cache', join(work, 'cache'), '--loglevel', 'error'];
  try {
    const python = fakePython(PY.version, work);
    const lock = lockFor(manifestTarball(work, pkg), python, work, [], offline);
    assert.equal(lock.packages[`node_modules/${PYTHON}`].version, PY.version);
    assert.equal(lock.packages[NESTED], undefined);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_13_13_1), python, work, [], offline), /ENOTCACHED/);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_13_14_1), python, work, [], offline), /ENOTCACHED/);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_13_14_2), python, work, [], offline), /ENOTCACHED/);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_13_14_3), python, work, [], offline), /ENOTCACHED/);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_13_15_1), python, work, [], offline), /ENOTCACHED/);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_13_15_4), python, work, [], offline), /ENOTCACHED/);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_13_15_6), python, work, [], offline), /ENOTCACHED/);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_13_16_1), python, work, [], offline), /ENOTCACHED/);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_14_0_1), python, work, [], offline), /ENOTCACHED/);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_14_0_2), python, work, [], offline), /ENOTCACHED/);
    assert.throws(() => lockFor(manifestTarball(work, PUBLISHED_0_14_0_3), python, work, [], offline), /ENOTCACHED/);
    const own = lockFor(manifestTarball(work, PUBLISHED_0_13_15_7), fakePython('3.15.3-8', work), work, [], offline);
    assert.equal(own.packages[`node_modules/${PYTHON}`].version, '3.15.3-8');
    assert.equal(own.packages[NESTED], undefined);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

const EXPECTED_ONE_OF = 'expected one of `required-version`, `system-certs`, `native-tls`, `offline`, `no-cache`, `cache-dir`, `preview`, `preview-features`, `python-preference`, `python-downloads`, `index`, `index-url`, `no-index`, `find-links`, `pip`, `sources`, `build-backend`';
const IGNORED_0_13_14 = 'warning: Ignoring unknown setting `future-setting` in `/home/uvk.toml`\nwarning: Ignoring unknown setting `pip.future-pip` in `/home/uvk.toml`\n';
const UNKNOWN_INSTALL_0_13_14 = `${IGNORED_0_13_14}Using Python ${PY.patch} environment at: v\n${INSTALLED}`;
const UNKNOWN_INSTALL_0_13_13 = `error: Failed to parse: /home/uvk.toml\n  cause: TOML parse error at line 3, column 1\n           |\n         3 | future-setting = true\n           | ^^^^^^^^^^^^^^\n         unknown field \`future-setting\`, ${EXPECTED_ONE_OF}\n`;
const CACHE_DIR_0_13_14 = 'warning: Ignoring unknown setting `tool.uv.unknown` in `pyproject.toml`\n';
const CACHE_DIR_0_13_13 = `warning: Failed to parse \`pyproject.toml\` during settings discovery:\n  TOML parse error at line 7, column 1\n    |\n  7 | unknown = "field"\n    | ^^^^^^^\n  unknown field \`unknown\`, ${EXPECTED_ONE_OF}\n\n`;

test("settings: uv 0.13.14's output for unknown keys in UV_CONFIG_FILE and in [tool.uv] passes both rows", () => {
  assert.equal(olderThan(recipeVersion(), SETTINGS_SINCE), false, `recipe.yaml's uv is ${SETTINGS_SINCE} or newer`);
  assert.match(CONFIG, /^no-index = true$/m);
  assert.match(CONFIG, /^future-setting = true$/m);
  assert.match(CONFIG, /^\[pip\]\nfuture-pip = 1$/m);
  assert.match(PYPROJECT, /^\[tool\.uv\]\nunknown = "field"\ncache-dir = "\/home\/uvk\/project-cache"$/m);
  assert.equal(PYPROJECT.split('\n').indexOf('unknown = "field"') + 1, 7, "0.13.13's warning names line 7");
  checkConfigFile(assert, 'uv pip install', ran('', 0, UNKNOWN_INSTALL_0_13_14));
  checkConfigFile(assert, 'uv pip install', ran('', 0, UNKNOWN_INSTALL_0_13_14.replaceAll('`/home/uvk.toml`', '`../uvk.toml`')));
  checkProjectCacheDir(assert, 'uv cache dir', ran(`${PROJECT_CACHE}\n`, 0, CACHE_DIR_0_13_14));
  checkProjectCacheDir(assert, 'uv cache dir', ran(`${PROJECT_CACHE}\n`, 0, CACHE_DIR_0_13_14.replace('`pyproject.toml`', '`/home/uvk/proj/pyproject.toml`')));
});

test('NEGATIVE: the published 0.13.13-2 refuses a UV_CONFIG_FILE with an unknown key, drops a [tool.uv] table with one, and fails both settings rows', () => {
  assert.throws(() => checkConfigFile(assert, 'uv pip install', ran('', 2, UNKNOWN_INSTALL_0_13_13)), /rc=2[\s\S]*an older uv refuses the whole file/);
  assert.throws(() => checkProjectCacheDir(assert, 'uv cache dir', ran('/home/u/.cache/uv\n', 0, CACHE_DIR_0_13_13)), /an older uv drops the whole \[tool\.uv\] table/);
  assert.throws(() => checkProjectCacheDir(assert, 'uv cache dir', ran(`${PROJECT_CACHE}\n`, 0, CACHE_DIR_0_13_13)), /uv names the unknown key and pyproject\.toml/);
});

test('NEGATIVE: a settings row fails on a crash, a lost warning, the rest of the file not applied or a skipped table', () => {
  assert.throws(() => checkConfigFile(assert, 'uv pip install', ran('', 134, "thread 'main' panicked at crates/uv-settings\nuv: wasm trap in thread 1: unreachable\n")), /not a crash/);
  assert.throws(() => checkConfigFile(assert, 'uv pip install', ran('', 0, UNKNOWN_INSTALL_0_13_14.replace(/^warning: .*future-pip.*\n/m, ''))), /unknown key in \[pip\]/);
  assert.throws(() => checkConfigFile(assert, 'uv pip install', ran('', 0, UNKNOWN_INSTALL_0_13_14.replace(/^warning: .*`future-setting`.*\n/m, ''))), /unknown top-level key/);
  assert.throws(() => checkConfigFile(assert, 'uv pip install', ran('', 0, UNKNOWN_INSTALL_0_13_14.replaceAll('uvk.toml', 'uv.toml'))), /unknown top-level key and the file/);
  assert.throws(() => checkConfigFile(assert, 'uv pip install', ran('', 0, `${IGNORED_0_13_14}Using Python ${PY.patch} environment at: v\nAudited in 1ms\n`)), /no-index and find-links still apply/);
  assert.throws(() => checkProjectCacheDir(assert, 'uv cache dir', ran(`${PROJECT_CACHE}\n`, 0, '')), /uv names the unknown key/);
  assert.throws(() => checkProjectCacheDir(assert, 'uv cache dir', ran(`${PROJECT_CACHE}\n`, 0, `${CACHE_DIR_0_13_14}${CACHE_DIR_0_13_13}`)), /the table is read, not skipped/);
  assert.throws(() => checkProjectCacheDir(assert, 'uv cache dir', ran('', 2, 'error: Failed to initialize cache\n')), /rc=2/);
});

const IN_V = `Using Python ${PY.patch} environment at: v\n`;
const NONE_0_13_14 = 'error: No `pyproject.toml` found in current directory or any parent directory\n\nhint: To create a project, run `uv init`.\n';
const NONE_0_13_13 = 'error: No `pyproject.toml` found in current directory or any parent directory\n';
const SDIST_AT = 'error: Failed to build `contig @ file:///home/uvq/contig-0.1.0.tar.gz`\n';
const CONTIGUOUS_0_13_14 = `Using Python ${PY.patch} environment at: v\n${SDIST_AT}  cause: Failed to extract archive: contig @ file:///home/uvq/contig-0.1.0.tar.gz\n  cause: Invalid tar file\n  cause: at byte 2048: decode policy rejected input: contiguous files (typeflag '7') are not allowed\n`;
const CONTIGUOUS_0_13_13 = `Using Python ${PY.patch} environment at: v\n${SDIST_AT}  cause: The build backend returned an error\n  cause: Call to \`nobackend.prepare_metadata_for_build_wheel\` failed (exit status: 1)\n\n         [stderr]\n         Traceback (most recent call last):\n           File "<string>", line 8, in <module>\n             import nobackend as backend\n         ModuleNotFoundError: No module named 'nobackend'\n`;
const NO_LOCK = 'error: Unable to find lockfile for Python script, but `--locked` was provided. To create a lockfile, run `uv lock --script`.\n';
const NO_LOCK_0_14_0 = 'error: Unable to find lockfile for Python script, but `--locked` was provided.\n\nhint: To create a lockfile, run `uv lock --script`.\n';

test("refusals: uv 0.13.14's hint, exit codes and tar refusal pass every row", () => {
  assert.equal(olderThan(recipeVersion(), REFUSALS_SINCE), false, `recipe.yaml's uv is ${REFUSALS_SINCE} or newer`);
  assert.match(MAKE, /\('data\.txt', b'contiguous\\n', tarfile\.CONTTYPE\)/, 'the sdist has one member of type 7, a contiguous file');
  assert.match(SCRIPT, /^# \/\/\/ script\n# dependencies = \[\]\n# \/\/\/\n/);
  checkNoProject(assert, 'uv lock', ran('', 2, NONE_0_13_14));
  checkContiguous(assert, 'uv pip install ./contig-0.1.0.tar.gz', ran('', 1, CONTIGUOUS_0_13_14));
  checkNothingInstalled(assert, 'uv pip list --python v', ran('', 0, IN_V));
  checkScriptLock(assert, 'uv run --locked --script s.py', ran('', 1, NO_LOCK));
  checkScriptLock(assert, 'uv run --locked --script s.py', ran('', 1, NO_LOCK_0_14_0));
});

test('NEGATIVE: the published 0.13.13-2 gives no uv init hint, exits 2 for --locked with no script lock, extracts a contiguous-file member, and fails every refusals row', () => {
  assert.throws(() => checkNoProject(assert, 'uv lock', ran('', 2, NONE_0_13_13)), /suggests uv init; an older uv gives no hint/);
  assert.throws(() => checkContiguous(assert, 'uv pip install ./contig-0.1.0.tar.gz', ran('', 1, CONTIGUOUS_0_13_13)), /the sdist fails while it is extracted/);
  assert.throws(() => checkScriptLock(assert, 'uv run --locked --script s.py', ran('', 2, NO_LOCK)), /rc=2[\s\S]*exit 1 since uv 0\.13\.14; an older uv exits 2/);
});

test('NEGATIVE: a refusals row fails on a crash, another exit code, a lost message, an install or a build', () => {
  const trap = ran('', 134, "thread 'main' panicked at crates/uv-extract\nuv: wasm trap in thread 3: unreachable\n");
  for (const check of [checkNoProject, checkContiguous, checkScriptLock]) {
    assert.throws(() => check(assert, 'uv', trap), /not a crash/, check.name);
  }
  assert.throws(() => checkNoProject(assert, 'uv lock', ran('', 1, NONE_0_13_14)), /rc=1/);
  assert.throws(() => checkNoProject(assert, 'uv lock', ran('', 2, NONE_0_13_14.replace(/^error: .*\n/, ''))), /rc=2/);
  assert.throws(() => checkContiguous(assert, 'uv pip install', ran('', 2, CONTIGUOUS_0_13_14)), /rc=2/);
  assert.throws(() => checkContiguous(assert, 'uv pip install', ran('', 1, CONTIGUOUS_0_13_14.replace("contiguous files (typeflag '7') are not allowed", 'unsupported entry type'))), /refuses a tar member of type 7/);
  assert.throws(() => checkContiguous(assert, 'uv pip install', ran('', 1, `${CONTIGUOUS_0_13_14}  cause: The build backend returned an error\n`)), /no build backend runs/);
  assert.throws(() => checkScriptLock(assert, 'uv run', ran('ran\n', 1, NO_LOCK)), /the script does not run/);
  assert.throws(() => checkScriptLock(assert, 'uv run', ran('', 1, NO_LOCK.replace('--locked', '--frozen'))), /rc=1/);
  assert.throws(() => checkScriptLock(assert, 'uv run', ran('', 1, NO_LOCK_0_14_0.replace(/hint: .*\n/, ''))), /rc=1/);
  assert.throws(() => checkNothingInstalled(assert, 'uv pip list --python v', ran('Package Version\n------- -------\ncontig  0.1.0\n', 0, IN_V)), /the refused sdist is not in the venv/);
  assert.throws(() => checkNothingInstalled(assert, 'uv pip list --python v', ran('', 2, 'error: No virtual environment found\n')), /rc=2/);
});

const WRONG = '0'.repeat(64);
const RIGHT = 'f65a055158bb0c68f6f88d9e6d951dd73c8c3f5d3eb8a48b176183d9ed599de3';
const HASHED = (hash) => `hashed @ file:///home/uvq/hashed-0.1.0.tar.gz#sha256=${hash}`;
const WRONG_HASH_0_13_17 = `Using CPython ${PY.patch} interpreter at: /usr/bin/python3\nerror: Failed to build \`${HASHED(WRONG)}\`\n  cause: Hash mismatch for \`${HASHED(WRONG)}\`\n\n         Expected:\n           sha256:${WRONG}\n\n         Computed:\n           sha256:${RIGHT}\n`;
const WRONG_HASH_0_13_16 = `Using CPython ${PY.patch} interpreter at: /usr/bin/python3\nResolved 2 packages in 1.05s\n`;
const ALL_EXTRAS_0_13_17 = 'Resolved in 72ms\nerror: PEP 723 scripts do not support optional dependencies, but `--all-extras` was specified\n';
const ALL_EXTRAS_0_13_16 = "Resolved in 72ms\n\nthread 'main2' (2) panicked at crates/uv-environment-operations/src/install_target.rs:664:22:\nnon-empty extras\nuv: wasm trap in thread 2: unreachable\n";

test("refusals: uv 0.13.17's hash check of a local archive and its error for a script's --all-extras pass", () => {
  assert.equal(olderThan(recipeVersion(), '0.13.17'), false, "recipe.yaml's uv is 0.13.17 or newer");
  assert.ok(MAKE_HASHED.includes(RAN), "the archive's build backend leaves a file when it runs");
  checkWrongHash(assert, 'uv lock', ran('', 1, WRONG_HASH_0_13_17), RIGHT);
  checkAllExtras(assert, 'uv export --script s.py --all-extras', ran('', 2, ALL_EXTRAS_0_13_17));
});

test("NEGATIVE: the published 0.13.16-2 locks a local archive with a wrong sha256, panics on a script's --all-extras, and cert/meta.json's negatives expects the first failure (slicc-kernel 1.195.29, 2026-12-24)", () => {
  const message = failure(() => checkWrongHash(assert, 'uv lock', ran('', 0, WRONG_HASH_0_13_16), RIGHT));
  const [entry, ...more] = negativeOf('refusals.mjs', '0.13.16-2');
  assert.deepEqual(more, []);
  assert.ok(expectMatches(parseExpect(entry.expect), message), message);
  assert.ok(!expectMatches(parseExpect(entry.expect), failure(() => checkWrongHash(assert, 'uv lock', ran('', 2, 'error: No interpreter found\n'), RIGHT))));
  assert.throws(() => checkAllExtras(assert, 'uv export', ran('', 134, ALL_EXTRAS_0_13_16)), /not a crash/);
});

test('NEGATIVE: the hash and --all-extras rows fail on another archive, a sha256 uv did not compute, or another error', () => {
  assert.throws(() => checkWrongHash(assert, 'uv lock', ran('', 1, WRONG_HASH_0_13_17.replaceAll('hashed-0.1.0.tar.gz', 'other-0.1.0.tar.gz')), RIGHT), /names the archive/);
  assert.throws(() => checkWrongHash(assert, 'uv lock', ran('', 1, WRONG_HASH_0_13_17.replace(RIGHT, WRONG)), RIGHT), /the sha256 it computed/);
  assert.throws(() => checkAllExtras(assert, 'uv export', ran('', 2, "error: unexpected argument '--all-extras' found\n")), /--all-extras/);
  assert.throws(() => checkAllExtras(assert, 'uv export', ran('', 0, 'Resolved in 72ms\n')), /rc=0/);
});

const NESTED_CMD = 'uv pip compile --no-header nested.txt';
const NESTED_0_14_0 = "error: Couldn't parse requirement in `nested.txt` at position 0\n  cause: Exceeded maximum marker nesting depth of 32\n";
const PLUS_CMD = 'uv pip install --python v ./plus-0.1.0-py3-none-any.whl';
const PLUS_0_14_0 = `${IN_V}Resolved 1 package in 84ms\nPrepared 1 package in 87ms\nerror: Failed to install: plus-0.1.0-py3-none-any.whl (plus==0.1.0 (from file:///home/uvq/plus-0.1.0-py3-none-any.whl))\n  cause: The wheel is invalid: Invalid entry point name in [console_scripts]: "plus+plus"\n`;
const PLUS_0_13_17 = `${IN_V}Resolved 1 package in 78ms\nPrepared 1 package in 195ms\nInstalled 1 package in 77ms\n + plus==0.1.0 (from file:///home/uvq/plus-0.1.0-py3-none-any.whl)\n`;

test("refusals: uv 0.14.0's errors for a deeply nested marker and a script name with a + pass", () => {
  assert.equal(olderThan(recipeVersion(), '0.14.0'), false, "recipe.yaml's uv is 0.14.0 or newer");
  assert.equal(nested(2), "nothing ; ((python_version < '3'))\n");
  assert.match(MAKE_SCRIPT_NAME, /\[console_scripts\]\\nplus\+plus = plus:main/);
  checkNestedMarker(assert, NESTED_CMD, ran('', 2, NESTED_0_14_0));
  checkScriptName(assert, PLUS_CMD, ran('', 1, PLUS_0_14_0));
});

test("NEGATIVE: the published 0.13.17-1 overflows its stack on the marker, installs the script, and cert/meta.json's negatives expects the first failure (slicc-kernel 1.195.29, 2026-12-24)", () => {
  const [entry, ...more] = negativeOf('refusals.mjs', '0.13.17-1');
  assert.deepEqual(more, []);
  for (const [status, stderr] of [
    [70, 'RangeError: Maximum call stack size exceeded\n    at wasm://wasm/0826ce6a:wasm-function[42962]:0x1a72786\n'],
    [134, 'uv: wasm trap in thread 2: function signature mismatch\n'],
    [134, 'uv: wasm trap in thread 2: memory access out of bounds\n'],
  ]) {
    const message = failure(() => checkNestedMarker(assert, NESTED_CMD, ran('', status, stderr)));
    assert.ok(expectMatches(parseExpect(entry.expect), message), message);
  }
  assert.ok(!expectMatches(parseExpect(entry.expect), failure(() => checkNestedMarker(assert, NESTED_CMD, ran('', 1, 'error: No interpreter found\n')))));
  assert.ok(!expectMatches(parseExpect(entry.expect), failure(() => checkNestedMarker(assert, NESTED_CMD, ran('', 70, 'Error: worker failed to start\n')))));
  assert.throws(() => checkScriptName(assert, PLUS_CMD, ran('', 0, PLUS_0_13_17)), /an older uv installs it/);
  assert.throws(() => checkScriptName(assert, PLUS_CMD, ran('', 1, 'error: Failed to install: plus\n')), /rc=1/);
  assert.throws(() => checkNestedMarker(assert, NESTED_CMD, ran('', 2, 'error: File not found: `nested.txt`\n')), /rc=2/);
});

const TREE_OF = (over = {}) => ran(`${JSON.stringify({ 'alpha/own.txt': 'a1', 'alpha/common.txt': 'c1', 'beta/own.txt': 'b1', 'beta/common.txt': 'c1', ...over })}\n`);
const PRUNE_0_13_17 = 'Pruning cache at: /dev/shm/uvh-named\nerror: Failed to prune cache at: /dev/shm/uvh-named\n  cause: hardlink counts are not supported on this platform\n';

test('cache: a prune and a clean that work, the expected link counts and unchanged environments pass every row', () => {
  assert.equal(olderThan(recipeVersion(), '0.14.0'), false, "recipe.yaml's uv is 0.14.0 or newer");
  for (const text of [cache.COMMON, ...Object.values(cache.WHEELS)]) assert.ok(text.length >= 1024, 'uv shares files of 1 KiB and up');
  assert.equal(new Set([cache.COMMON, ...Object.values(cache.WHEELS)]).size, 3);
  cache.checkPruned(assert, 'uv cache prune', ran('', 0, 'Pruning cache at: cache\nRemoved 3 files (12.5KiB)\n'));
  cache.checkCleaned(assert, 'uv cache clean alpha', ran('', 0, 'Removed 9 files (12.5KiB)\n'));
  cache.checkShares(assert, 'links.py', ran('[1, 1, 1, 1]\n'));
  cache.checkSharedFiles(assert, 'links.py', ran('[2, 2, 3]\n'), [2, 2, 3]);
  cache.checkSharedFiles(assert, 'links.py', ran('[]\n'), []);
  cache.checkSame(assert, 'v', TREE_OF(), TREE_OF());
  cache.checkDenied(assert, 'uv pip install alpha', ran('', 2, `${IN_V}Resolved 1 package in 5ms\nerror: Failed to write to the distribution cache\n  cause: Permission denied (os error 2)\n`));
});

test("NEGATIVE: the published 0.13.17-1 can't prune a cache that shares files, and cert/meta.json's negatives expects that failure (slicc-kernel 1.195.29, 2026-12-24)", () => {
  const [entry, ...more] = negativeOf('cache.mjs', '0.13.17-1');
  assert.deepEqual(more, []);
  const message = failure(() => cache.checkPruned(assert, 'uv cache prune', ran('', 2, PRUNE_0_13_17)));
  assert.ok(expectMatches(parseExpect(entry.expect), message), message);
  assert.ok(!expectMatches(parseExpect(entry.expect), failure(() => cache.checkPruned(assert, 'uv cache prune', ran('', 2, 'error: Failed to initialize cache\n')))));
  assert.throws(() => cache.checkSharedFiles(assert, 'links.py', ran('null\n'), [1, 1, 1]), /an older uv keeps each wheel's own/);
});

test('NEGATIVE: a cache row fails on a crash, a wrong count, a lost, changed or new file, or a clean that removes nothing', () => {
  assert.throws(() => cache.checkPruned(assert, 'uv cache prune', ran('', 134, 'uv: wasm trap in thread 2: unreachable\n')), /not a crash/);
  assert.throws(() => cache.checkCleaned(assert, 'uv cache clean alpha', ran('', 0, 'No cache entries found\n')), /uv removes alpha/);
  assert.throws(() => cache.checkShares(assert, 'links.py', ran('[]\n')), /the cache shares files/);
  assert.throws(() => cache.checkSharedFiles(assert, 'links.py', ran('[1, 1, 1]\n'), [2, 2, 3]), /each with its hard links/);
  assert.throws(() => cache.checkSharedFiles(assert, 'links.py', ran('', 1, 'Traceback\n'), []), /rc=1/);
  assert.throws(() => cache.checkSharedFiles(assert, 'links.py', ran('[1, 1, 1]\n'), []), /none where hard links are not possible/);
  assert.throws(() => cache.checkDenied(assert, 'uv pip install alpha', ran('', 0, `${IN_V}Installed 1 package in 54ms\n ~ alpha==1.0\n`)), /a cache it may not write to/);
  assert.throws(() => cache.checkDenied(assert, 'uv pip install alpha', ran('', 2, 'error: No interpreter found\n')), /rc=2/);
  for (const over of [{ 'alpha/own.txt': undefined }, { 'beta/common.txt': 'e3b0' }, { 'alpha/more.txt': 'd1' }]) {
    assert.throws(() => cache.checkSame(assert, 'v', TREE_OF(), TREE_OF(over)), /change no file of an installed environment/);
  }
  assert.throws(() => cache.checkSame(assert, 'v', TREE_OF({ 'alpha/own.txt': undefined }), TREE_OF({ 'alpha/own.txt': undefined })), /the environment has alpha\/own\.txt/);
});

const MARKS = (names, over = {}) => {
  const files = ['METADATA', 'RECORD', ...(names.includes('needed') ? ['REQUESTED'] : []), 'WHEEL'].map((f) => `${requested.INFO}/${f}`);
  return { marked: names, files, record: `needed.py,,16\n${files.map((f) => `${f},,\n`).join('')}`, mode: '0o644', left: ['needed.py', requested.INFO, 'wants.py', 'wants-1.0.dist-info'], ...over };
};

test('requested: a mark that is added and removed with its RECORD passes every row', () => {
  requested.checkMarked(assert, MARKS(['wants']), ['wants']);
  requested.checkRecord(assert, MARKS(['wants']), null, false);
  requested.checkUpdate(assert, 'uv pip install needed', ran('', 0, `${IN_V}Resolved 1 package in 5ms\nChecked 1 package in 1ms\n`));
  requested.checkRecord(assert, MARKS(['needed', 'wants']), MARKS(['wants']), true);
});

test("NEGATIVE: the published 0.13.17-1 marks every package, and cert/meta.json's negatives expects that failure (slicc-kernel 1.195.29, 2026-12-24)", () => {
  const [entry, ...more] = negativeOf('requested.mjs', '0.13.17-1');
  assert.deepEqual(more, []);
  const message = failure(() => requested.checkMarked(assert, MARKS(['needed', 'wants']), ['wants']));
  assert.ok(expectMatches(parseExpect(entry.expect), message), message);
});

test('NEGATIVE: a requested row fails on an error, a new install, a RECORD that misses or invents a file, a file left over, or another mode', () => {
  assert.throws(() => requested.checkUpdate(assert, 'uv', ran('', 2, 'error: Failed to update `REQUESTED` for needed==1.0\n  cause: Function not implemented (os error 52)\n')), /uv changes the marker/);
  assert.throws(() => requested.checkUpdate(assert, 'uv', ran('', 134, 'uv: wasm trap in thread 2: unreachable\n')), /not a crash/);
  assert.throws(() => requested.checkUpdate(assert, 'uv', ran('', 0, `${IN_V}Installed 1 package in 2ms\n + needed==1.0\n`)), /nothing is installed again/);
  const good = MARKS(['needed', 'wants']);
  assert.throws(() => requested.checkRecord(assert, { ...good, record: good.record.replace(/^.*REQUESTED.*\n/m, '') }, null, true), /RECORD lists the files/);
  assert.throws(() => requested.checkRecord(assert, { ...good, files: [...good.files, `${requested.INFO}/.tmpAb12`].sort() }, null, true), /RECORD lists the files/);
  assert.throws(() => requested.checkRecord(assert, good, null, false), /has no REQUESTED/);
  assert.throws(() => requested.checkRecord(assert, { ...good, mode: '0o600' }, good, true), /whoever could read the old one/);
});

const PYTHONS = (n) => ran(JSON.stringify(Array.from({ length: n }, (_, i) => ({ key: `cpython-${PY.minor}.${i}-linux-aarch64-gnu` }))));
const LINKS_ZSTD = (...found) => ran(`${found.map(([crate, lib]) => `(b'${crate}', b'${lib}')`).join('\n')}\n`);

test('zstd: installs, a page sent with zstd, the list of Pythons and a fixed zstd-sys pass every row', async () => {
  zstd.checkBuilt(assert, 'uv build', ran('', 0, 'Building wheel from source distribution...\nSuccessfully built zsdist-1.0-py3-none-any.whl\n'));
  zstd.checkInstalled(assert, 'uv pip install', ran('', 0, `${IN_V}Installed 1 package in 5ms\n + zwheel==1.0 (from file:///home/uvz/zwheel-1.0-py3-none-any.whl)\n`), 'zwheel');
  zstd.checkServed(assert, '/simple/zindex/ zstd\n/zindex-1.0-py3-none-any.whl plain\n');
  zstd.checkPythons(assert, 'uv python list', PYTHONS(873), PY.minor);
  zstd.checkLinked(assert, LINKS_ZSTD(['2.2.0', '1.6.0']));
  zstd.checkLinked(assert, LINKS_ZSTD(['2.10.0', '1.10.0']));
});

test("zstd: python reads the spec's .zip and .tar, and every file in them is packed with zstd", { skip: spawnSync('python3', ['-c', 'from compression import zstd']).status !== 0 && 'this python has no zstd' }, () => {
  const work = mkdtempSync(join(tmpdir(), 'wasi-uv-zstd-'));
  try {
    writeFileSync(join(work, 'w.whl'), zstd.wheel('zwheel'));
    writeFileSync(join(work, 's.tar.zst'), zstd.sdist());
    const r = spawnSync('python3', ['-c', "import tarfile, zipfile\nz = zipfile.ZipFile('w.whl')\nprint(z.testzip(), {i.compress_type for i in z.infolist()}, len(z.read('zwheel/text.txt')))\nt = tarfile.open('s.tar.zst')\nprint(t.getnames(), len(t.extractfile('zsdist-1.0/text.txt').read()))"], { cwd: work, encoding: 'utf8' });
    assert.equal(r.stdout, `None {93} ${zstd.TEXT.length}\n['zsdist-1.0/PKG-INFO', 'zsdist-1.0/pyproject.toml', 'zsdist-1.0/backend.py', 'zsdist-1.0/text.txt'] ${zstd.TEXT.length}\n`, r.stderr);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("NEGATIVE: the published 0.13.17-1 links zstd-sys 2.1.0+zstd.1.5.7, and cert/meta.json's negatives expects that failure (slicc-kernel 1.195.29, 2026-12-24)", () => {
  const [entry, ...more] = negativeOf('zstd.mjs', '0.13.17-1');
  assert.deepEqual(more, []);
  const message = failure(() => zstd.checkLinked(assert, LINKS_ZSTD(['2.1.0', '1.5.7'])));
  assert.ok(expectMatches(parseExpect(entry.expect), message), message);
});

test('NEGATIVE: a zstd row fails on a crash, another package, a plain page, a short list, one old part, or no or two zstd-sys', () => {
  assert.throws(() => zstd.checkBuilt(assert, 'uv build', ran('', 134, 'uv: wasm trap in thread 2: unreachable\n')), /not a crash/);
  assert.throws(() => zstd.checkBuilt(assert, 'uv build', ran('', 0, 'Successfully built other-1.0-py3-none-any.whl\n')), /builds a wheel from the \.tar\.zst/);
  assert.throws(() => zstd.checkInstalled(assert, 'uv pip install', ran('', 0, `${IN_V}Checked 1 package in 1ms\n`), 'zwheel'), /uv installs zwheel/);
  assert.throws(() => zstd.checkServed(assert, '/simple/zindex/ plain\n/zindex-1.0-py3-none-any.whl plain\n'), /Content-Encoding: zstd/);
  assert.throws(() => zstd.checkPythons(assert, 'uv python list', PYTHONS(3), PY.minor), /3 entries/);
  assert.throws(() => zstd.checkLinked(assert, LINKS_ZSTD(['2.1.3', '1.5.7'])), /links zstd-sys 2\.1\.3 with zstd 1\.5\.7/);
  assert.throws(() => zstd.checkLinked(assert, LINKS_ZSTD(['2.1.1', '1.6.0'])), /links zstd-sys 2\.1\.1 with zstd 1\.6\.0/);
  assert.throws(() => zstd.checkLinked(assert, LINKS_ZSTD()), /names one zstd-sys/);
  assert.throws(() => zstd.checkLinked(assert, LINKS_ZSTD(['2.1.0', '1.5.7'], ['2.2.0', '1.6.0'])), /names one zstd-sys/);
});

const CENTRAL = `central-cp${PY.patch}-0123456789abcdef`;
const CENTRAL_ENV = `/home/uvc/cache/environments-v2/${CENTRAL}`;

test("centralized: a symlink in the cache to the project's environment, found and used again without .venv, passes every row", () => {
  assert.equal(olderThan(recipeVersion(), '0.13.17'), false, "recipe.yaml's uv is 0.13.17 or newer");
  assert.equal(centralized.checkCurrent(assert, centralized.CURRENT, ran(`${CENTRAL}\n`), PY.minor), CENTRAL);
  centralized.checkFound(assert, 'uv python find', ran(`${CENTRAL_ENV}/bin/python3\n`), CENTRAL);
  centralized.checkReused(assert, 'uv sync', ran('', 0, 'Resolved 1 package in 5ms\nChecked in 0.01ms\n'));
  centralized.checkLink(assert, 'realpath .venv', ran(`${CENTRAL_ENV}\n`), CENTRAL);
});

test("NEGATIVE: the published 0.13.16-2 keeps no such record, and cert/meta.json's negatives expects that failure (slicc-kernel 1.195.29, 2026-12-24)", () => {
  const message = failure(() => centralized.checkCurrent(assert, centralized.CURRENT, ran('', 1), PY.minor));
  const [entry, ...more] = negativeOf('centralized.mjs', '0.13.16-2');
  assert.deepEqual(more, []);
  assert.ok(expectMatches(parseExpect(entry.expect), message), message);
});

test('NEGATIVE: a centralized row fails on a crash, a record of another environment, the system python or an environment made anew', () => {
  assert.throws(() => centralized.checkCurrent(assert, 'readlink', ran('', 134, 'uv: wasm trap in thread 2: unreachable\n'), PY.minor), /not a crash/);
  assert.throws(() => centralized.checkCurrent(assert, 'readlink', ran(`${CENTRAL_ENV}\n`), PY.minor), /names the environment beside it/);
  assert.throws(() => centralized.checkFound(assert, 'uv python find', ran('/usr/bin/python3\n'), CENTRAL), /the project's environment in the cache/);
  assert.throws(() => centralized.checkReused(assert, 'uv sync', ran('', 0, `Creating virtual environment at: ${CENTRAL_ENV}\n`)), /takes the recorded environment/);
  assert.throws(() => centralized.checkLink(assert, 'realpath .venv', ran('/home/uvc/app/.venv\n'), CENTRAL), /leads to the recorded environment/);
});

const NO_RECORD_CMD = 'uv pip install --python v ./norecord-0.1.0-py3-none-any.whl';
const NO_RECORD_0_13_16 = `${IN_V}Resolved 1 package in 94ms\nPrepared 1 package in 13ms\nInstalled 1 package in 21ms\n + norecord==0.1.0 (from file:///home/uvw/norecord-0.1.0-py3-none-any.whl)\n`;
const NO_RECORD_0_13_15 = `${IN_V}Resolved 1 package in 94ms\nerror: Failed to read \`norecord @ file:///home/uvw/norecord-0.1.0-py3-none-any.whl\`\n  cause: The wheel is invalid: Missing \`RECORD\` file in \`norecord-0.1.0.dist-info\`\n`;
const RECORD_0_13_16 = 'norecord-0.1.0.dist-info/INSTALLER,sha256=5hhM4Q4mYTT9z6QB6PGpUAW81PGNFrYrdXMj4oM_6ak,2\nnorecord-0.1.0.dist-info/METADATA,,52\nnorecord-0.1.0.dist-info/RECORD,,\nnorecord-0.1.0.dist-info/WHEEL,,59\nnorecord/__init__.py,,11\nnorecord/data/notes.txt,,26\n';
const REMOVED_0_13_16 = `${IN_V}Uninstalled 1 package in 11ms\n - norecord==0.1.0 (from file:///home/uvw/norecord-0.1.0-py3-none-any.whl)\n`;
test('norecord: a wheel without RECORD installs, gets one that lists its files, and uninstalls (uv 0.13.16)', () => {
  assert.equal(olderThan(recipeVersion(), '0.13.16'), false, "recipe.yaml's uv is 0.13.16 or newer");
  assert.deepEqual(Object.keys(norecord.FILES).filter((f) => /RECORD/.test(f)), [], 'the wheel has no RECORD');
  assert.doesNotMatch(norecord.MAKE, /RECORD/);
  norecord.checkInstall(assert, NO_RECORD_CMD, ran('', 0, NO_RECORD_0_13_16));
  norecord.checkRecord(assert, 'cat RECORD', ran(RECORD_0_13_16));
  norecord.checkUninstall(assert, 'uv pip uninstall', ran('', 0, REMOVED_0_13_16), '_virtualenv.py\n');
});

test("NEGATIVE: the published 0.13.15-7 refuses a wheel without RECORD, and cert/meta.json's negatives expects that failure (slicc-kernel 1.195.29, 2026-12-23)", () => {
  const message = failure(() => norecord.checkInstall(assert, NO_RECORD_CMD, ran('', 1, NO_RECORD_0_13_15)));
  assert.match(message, /a wheel without RECORD installs since uv 0\.13\.16; an older uv refuses it/);
  const [entry, ...more] = negativeOf('norecord.mjs', PUBLISHED_0_13_15_7.version);
  assert.deepEqual(more, []);
  assert.ok(expectMatches(parseExpect(entry.expect), message), message);
  assert.ok(!expectMatches(parseExpect(entry.expect), failure(() => norecord.checkInstall(assert, NO_RECORD_CMD, ran('', 126, 'bash: uv: cannot execute\n')))));
});

test('NEGATIVE: a norecord row fails on a crash, no install, a RECORD that misses a file or itself, or a file left behind', () => {
  assert.throws(() => norecord.checkInstall(assert, 'uv', ran('', 134, "thread 'main' panicked at crates/uv-install-wheel\n")), /not a crash/);
  assert.throws(() => norecord.checkInstall(assert, 'uv', ran('', 0, `${IN_V}Checked 1 package in 1ms\n`)), /norecord is installed/);
  assert.throws(() => norecord.checkRecord(assert, 'cat', ran('', 1, 'cat: RECORD: No such file or directory\n')), /uv writes the RECORD the wheel lacks/);
  for (const line of RECORD_0_13_16.split('\n').slice(1, -1)) {
    assert.throws(() => norecord.checkRecord(assert, 'cat', ran(RECORD_0_13_16.replace(`${line}\n`, ''))), /RECORD lists/, line);
  }
  assert.throws(() => norecord.checkUninstall(assert, 'uv', ran('', 0, `${IN_V}warning: Skipping norecord as it is not installed\n`), ''), /norecord is uninstalled/);
  assert.throws(() => norecord.checkUninstall(assert, 'uv', ran('', 0, REMOVED_0_13_16), '_virtualenv.py\nnorecord\n'), /no file of norecord is left/);
});

const VENV_CFG = (version, field) => `home = /usr/bin\nimplementation = CPython\nuv = ${version}\nversion_info = ${PY.patch}\n${field}include-system-site-packages = false\nprompt = p\n`;
const FIELD = `python-version = ${PY.minor}\n`;
const PROBED = [pyvenv.VENV, true, [`${pyvenv.VENV}/lib/python${PY.minor}/site-packages`]];
const KEPT = 'Resolved 1 package in 10ms\nChecked in 0.01ms\n';

test("pyvenv: uv 0.13.16's pyvenv.cfg, a python that runs in the environment and a uv sync that keeps it pass every row", () => {
  assert.equal(olderThan(recipeVersion(), '0.13.16'), false, "recipe.yaml's uv is 0.13.16 or newer");
  pyvenv.checkField(assert, VENV_CFG('0.13.16', FIELD), PY);
  pyvenv.checkPython(assert, 'python probe.py', ran(`${JSON.stringify(PROBED)}\n`), PY);
  pyvenv.checkKept(assert, 'uv sync', ran('', 0, KEPT), 0);
});

test("NEGATIVE: the published 0.13.15-7 writes no python-version, and cert/meta.json's negatives expects that failure (slicc-kernel 1.195.29, 2026-12-23)", () => {
  const message = failure(() => pyvenv.checkField(assert, VENV_CFG('0.13.15', ''), PY));
  const [entry, ...more] = negativeOf('pyvenv.mjs', PUBLISHED_0_13_15_7.version);
  assert.deepEqual(more, []);
  assert.ok(expectMatches(parseExpect(entry.expect), message), message);
});

test('NEGATIVE: a pyvenv row fails on a full or repeated python-version, a lost version_info, another prefix, or an environment made anew', () => {
  assert.throws(() => pyvenv.checkField(assert, VENV_CFG('0.13.16', `python-version = ${PY.patch}\n`), PY), /the major and minor version/);
  assert.throws(() => pyvenv.checkField(assert, VENV_CFG('0.13.16', FIELD + FIELD), PY), /the major and minor version/);
  assert.throws(() => pyvenv.checkField(assert, VENV_CFG('0.13.16', FIELD).replace(/^version_info.*\n/m, ''), PY), /version_info keeps the full version/);
  assert.throws(() => pyvenv.checkPython(assert, 'python', ran(`${JSON.stringify(['/usr', false, []])}\n`), PY), /python runs in the environment/);
  assert.throws(() => pyvenv.checkPython(assert, 'python', ran('', 1, 'Fatal Python error: init_import_site\n'), PY), /rc=1/);
  assert.throws(() => pyvenv.checkPython(assert, 'python', ran('', 134, 'wasm trap: unreachable\n'), PY), /not a crash/);
  assert.throws(() => pyvenv.checkKept(assert, 'uv sync', ran('', 0, `Removed virtual environment at: .venv\nCreating virtual environment at: .venv\n${KEPT}`), 1), /uv keeps the environment/);
  assert.throws(() => pyvenv.checkKept(assert, 'uv sync', ran('', 0, KEPT), 1), /keep file/);
  assert.throws(() => pyvenv.checkKept(assert, 'uv sync', ran('', 2, 'error: Broken virtual environment\n'), 0), /rc=2/);
});

const cause = (name) => nativeMessage(name).split('\n').map((line, i) => (i ? `         ${line}` : `  cause: ${line}`)).join('\n');
const timed = (status, stderr, seconds = 1) => ({ status, stdout: '', stderr, seconds });
const IN_PROJECT = `Using CPython ${PY.patch} interpreter at: /usr/bin/python3\nCreating virtual environment at: .venv\n`;
const BECAUSE = (name, version, by, byVersion) => `\nhint: \`${name}\` (v${version}) was included because \`${by}\` (v${byVersion}) depends on \`${name}\`\n`;
const FROZEN = '\nhint: If you want to add the package regardless of the failed resolution, provide the `--frozen` flag to skip locking and syncing\n';
const REFUSED_0_13_15_3 = {
  numpy: `${IN_V}Resolved 1 package in 70ms\nerror: Failed to download and build \`numpy==2.3.5\`\n${cause('numpy')}\n`,
  purecalc: `${IN_V}error: Failed to download and build \`scipy==1.16.3\`\n${cause('scipy')}\n${BECAUSE('scipy', '1.16.3', 'purecalc', '1.0')}`,
  add: `${IN_PROJECT}Resolved 2 packages in 80ms\nerror: Failed to add dependencies\n  cause: Failed to download and build \`numpy==2.3.5\`\n${cause('numpy')}\n${BECAUSE('numpy', '2.3.5', 'app', '0.1.0')}${FROZEN}`,
  sync: `${IN_PROJECT}Resolved 2 packages in 6ms\nerror: Failed to download and build \`numpy==2.3.5\`\n${cause('numpy')}\n${BECAUSE('numpy', '2.3.5', 'synced', '0.1.0')}`,
};
const BUILT = (name, version) => `   Building ${name}==${version}\nerror: Failed to build \`${name}==${version}\`\n  cause: The build backend returned an error\n  cause: Call to \`fakebuild.get_requires_for_build_wheel\` failed (exit status: 1)\n\n         [stderr]\n         homescoop fake build backend ran get_requires_for_build_wheel\n`;
const BUILD_HINT = '\nhint: Build failures usually indicate a problem with the package or the build environment\n';
const BUILT_0_13_15_2 = {
  numpy: `${IN_V}Resolved 1 package in 56ms\n${BUILT('numpy', '2.3.5')}${BUILD_HINT}`,
  purecalc: `${IN_V}${BUILT('scipy', '1.16.3').replace(/^ {3}Building .*\n/, '')}${BECAUSE('scipy', '1.16.3', 'purecalc', '1.0')}${BUILD_HINT}`,
  add: `${IN_PROJECT}Resolved 2 packages in 80ms\n   Building numpy==2.3.5\nerror: Failed to add dependencies\n${BUILT('numpy', '2.3.5').replace(/^ {3}Building .*\nerror: /, '  cause: ')}${BECAUSE('numpy', '2.3.5', 'app', '0.1.0')}${BUILD_HINT}${FROZEN}`,
  sync: `${IN_PROJECT}Resolved 2 packages in 6ms\n${BUILT('numpy', '2.3.5')}${BECAUSE('numpy', '2.3.5', 'synced', '0.1.0')}${BUILD_HINT}`,
};
const REFUSED_ROWS = [['numpy', 'uv pip install --python v NumPy', 'numpy'], ['purecalc', 'uv pip install --python v purecalc', 'scipy'], ['add', 'uv add numpy', 'numpy'], ['sync', 'uv sync', 'numpy']];
const SYNC_LOCK = 'version = 1\nrevision = 5\n\n[[package]]\nname = "numpy"\nversion = "2.3.5"\nsource = { registry = "/home/uvp/links" }\nsdist = { path = "/home/uvp/links/numpy-2.3.5.tar.gz" }\nwheels = [\n    { path = "/home/uvp/links/numpy-2.3.5-cp315-cp315-manylinux_2_28_x86_64.whl" },\n]\n';
const CACHE = '/root/.cache/uv';
const NOTHING_BUILT = { fakebuild: [], numpy: [], scipy: [`${CACHE}/sdists-v11/index/a9cb62a92f45bed9/scipy/1.16.3/3CMjTHRiNpOF-njs/src`], built: '' };
const BUILT_REPORT_0_13_15_2 = {
  fakebuild: [`${CACHE}/archive-v0/EFv_fBlN8xD12Vsc/fakebuild-1.0.dist-info`, `${CACHE}/archive-v0/EFv_fBlN8xD12Vsc/fakebuild.py`, `${CACHE}/wheels-v8/index/a9cb62a92f45bed9/fakebuild`],
  numpy: [`${CACHE}/sdists-v11/index/a9cb62a92f45bed9/numpy/2.3.5/86mkg7B3TlAvMz5x/src`],
  scipy: [`${CACHE}/sdists-v11/index/a9cb62a92f45bed9/scipy/1.16.3/3CMjTHRiNpOF-njs/src`],
  built: 'get_requires_for_build_wheel\n'.repeat(4),
};

test('pydata: the fixture index is shaped like PyPI for these names: numpy has an sdist and a wheel for another platform, scipy only an sdist, purecalc needs scipy, and every sdist build runs a backend that records it', () => {
  assert.match(pydata.MAKE, /^sdist\('numpy', '2\.3\.5'\)\nwheel\('numpy', '2\.3\.5', .*tags=f'\{tag\}-\{tag\}-manylinux_2_28_x86_64'\)$/m);
  assert.match(pydata.MAKE, /^sdist\('scipy', '1\.16\.3'\)$/m);
  assert.doesNotMatch(pydata.MAKE, /^wheel\('scipy'/m, 'scipy has no wheel: uv must read its metadata from the sdist, where a build would set up a build environment');
  assert.match(pydata.MAKE, /^wheel\('purecalc', '1\.0', .*requires=\['scipy'\]\)$/m);
  assert.match(pydata.MAKE, /'pyproject\.toml': '\[build-system\]\\nrequires = \["fakebuild"\]\\nbuild-backend = "fakebuild"\\n'/);
  assert.match(pydata.MAKE, /with open\('\/home\/uvp\/built', 'a'\) as f:/);
  assert.equal(pydata.MARKER, '/home/uvp/built');
  assert.match(pydata.CONFIG, /^no-index = true$/m, 'the local index only, never PyPI');
  assert.match(pydata.MAKE, /def get_requires_for_build_wheel[\s\S]*def prepare_metadata_for_build_wheel[\s\S]*def build_wheel/);
});

test("pydata: 0.13.15-3's refusals of NumPy, scipy through purecalc, uv add numpy and uv sync pass every row", () => {
  for (const [row, script, name] of REFUSED_ROWS) pydata.checkRefused(assert, script, timed(1, REFUSED_0_13_15_3[row]), name);
  pydata.checkIncluded(assert, 'uv pip install --python v purecalc', timed(1, REFUSED_0_13_15_3.purecalc), 'scipy', '1.16.3', 'purecalc', '1.0');
  const wrapped = REFUSED_0_13_15_3.numpy.replace(' and cannot be built', '\n         and cannot be built').replace(' or: pnpm', '\n         or: pnpm');
  pydata.checkRefused(assert, 'COLUMNS=60 uv pip install NumPy', timed(1, wrapped), 'numpy');
  const pyproject = pydata.PYPROJECT(PY.minor);
  pydata.checkUnchanged(assert, pyproject, null, pyproject);
  pydata.checkLocked(assert, SYNC_LOCK);
  pydata.checkPure(assert, 'uv pip install --python v purehello', ran('', 0, `${IN_V}Resolved 1 package in 45ms\nPrepared 1 package in 82ms\nInstalled 1 package in 74ms\n + purehello==1.0\n`));
  pydata.checkNothingBuilt(assert, NOTHING_BUILT);
});

test('NEGATIVE: the published 0.13.15-2 starts a build for each (fakebuild installed, its hook run, numpy unpacked) and fails every pydata row (slicc-kernel 1.195.29, 2026-12-19)', () => {
  for (const [row, script, name] of REFUSED_ROWS) {
    assert.throws(() => pydata.checkRefused(assert, script, timed(1, BUILT_0_13_15_2[row]), name), /uv names \w+ and the homescoop build with the map's messageTemplate/, row);
    assert.throws(() => pydata.checkRefused(assert, script, timed(1, `${BUILT_0_13_15_2[row]}${cause(name)}\n`), name), /no build backend runs and no build dependency is installed/, row);
  }
  assert.throws(() => pydata.checkNothingBuilt(assert, BUILT_REPORT_0_13_15_2), /no build hook of the fake backend ran/);
  assert.throws(() => pydata.checkNothingBuilt(assert, { ...BUILT_REPORT_0_13_15_2, built: '' }), /the build dependency fakebuild was never fetched/);
  assert.throws(() => pydata.checkNothingBuilt(assert, { ...BUILT_REPORT_0_13_15_2, built: '', fakebuild: [] }), /numpy's sdist was not unpacked/);
});

test('NEGATIVE: a pydata row fails on a crash, another exit code, the hint for another package, a refusal past 30 s, an install, a pyproject.toml left edited or a lock without numpy', () => {
  const numpy = REFUSED_0_13_15_3.numpy;
  const check = (r, name = 'numpy') => pydata.checkRefused(assert, 'uv pip install NumPy', r, name);
  assert.throws(() => check(timed(134, `${numpy}uv: wasm trap in thread 2: unreachable\n`)), /not a crash/);
  assert.throws(() => check(timed(2, numpy)), /a refused build is a user error, exit 1/);
  assert.throws(() => check(timed(1, numpy), 'scipy'), /uv names scipy/);
  assert.throws(() => check(timed(1, numpy.replace("seven's Install/Update", 'Install/Update'))), /uv names numpy/);
  assert.throws(() => check(timed(1, numpy, pydata.QUICK_S + 1)), /the refusal comes within 30 s/);
  assert.throws(() => check(timed(1, `${numpy} + numpy==2.3.5\n`)), /nothing is installed/);
  assert.throws(() => pydata.checkIncluded(assert, 'uv pip install purecalc', timed(1, REFUSED_0_13_15_3.numpy), 'scipy', '1.16.3', 'purecalc', '1.0'), /uv says why scipy was pulled in/);
  const pyproject = pydata.PYPROJECT(PY.minor);
  assert.throws(() => pydata.checkUnchanged(assert, pyproject.replace('dependencies = []', 'dependencies = [\n    "numpy>=2.3.5",\n]'), null, pyproject), /uv add puts pyproject\.toml back/);
  assert.throws(() => pydata.checkUnchanged(assert, pyproject, SYNC_LOCK, pyproject), /no uv\.lock keeps numpy/);
  assert.throws(() => pydata.checkLocked(assert, null), /uv lock still resolves numpy/);
  assert.throws(() => pydata.checkLocked(assert, SYNC_LOCK.replace(/^sdist = .*\n/m, '')), /keeps numpy's sdist/);
  assert.throws(() => pydata.checkPure(assert, 'uv pip install purehello', ran('', 1, `${IN_V}error: no build\n`)), /rc=1/);
});

const NET_IN = (venv) => `Using Python ${PY.patch} environment at: ${venv}\n`;
const NET_FETCH = (url) => `  cause: Failed to fetch: ${url}\n  cause: error sending request for url (${url})\n  cause: client error (Connect)\n`;
const NETWORK_0_13_15_3 = {
  ip: `${NET_IN('vl0')}Resolved 2 packages in 318ms\nPrepared 2 packages in 105ms\nInstalled 2 packages in 116ms\n + netdep==1.0\n + nethello==1.0\n`,
  localhost: `${NET_IN('vl1')}error: Request failed after 3 retries in 11.4s\n${NET_FETCH('http://localhost:18765/simple/nethello/')}  cause: dns error\n  cause: error resolving DNS\n  cause: operation not supported on this platform\n`,
  direct: `${NET_IN('vt')}error: Request failed after 3 retries in 6.8s\n${NET_FETCH('https://pypi.test/simple/nethello/')}  cause: dns error\n  cause: error resolving DNS\n  cause: operation not supported on this platform\n`,
  decoy: `${NET_IN('vt')}error: Failed to fetch: https://pypi.test/simple/nethello/\n  cause: error sending request for url (https://pypi.test/simple/nethello/)\n  cause: client error (Connect)\n  cause: invalid peer certificate: UnknownIssuer\n`,
  down: `${NET_IN('vt')}error: Request failed after 3 retries in 5.8s\n  cause: Failed to fetch: https://down.test/simple/nethello/\n  cause: HTTP status server error (502 Bad Gateway) for url (https://down.test/simple/nethello/)\n`,
  refused: `${NET_IN('vt')}error: Request failed after 3 retries in 11.5s\n${NET_FETCH('http://127.0.0.1:9/simple/nethello/')}  cause: tcp connect error\n  cause: Connection refused (os error 14)\n`,
  hang: `${NET_IN('vt')}error: Failed to fetch: https://hang.test/simple/nethello/\n  cause: error sending request for url (https://hang.test/simple/nethello/)\n  cause: operation timed out\n`,
  proxy: `${NET_IN('vt')}error: Request failed after 3 retries in 11.4s\n${NET_FETCH('https://pypi.test/simple/nethello/')}  cause: tunnel error: failed to create underlying connection\n  cause: tcp connect error\n  cause: Connection refused (os error 14)\n`,
};
const NET_PIP = (venv, index) => `uv pip install --python ${venv} --index-url ${index} nethello`;

test('network: the served index lists each project\'s wheels with their sha256, serves them, and fails down.test and hang.test', async () => {
  const before = globalThis.window;
  globalThis.window = { uvnLog: [], uvnFiles: { 'nethello-1.0-py3-none-any.whl': { b64: Buffer.from('whl').toString('base64'), sha256: 'ab'.repeat(32) }, 'netdep-1.0-py3-none-any.whl': { b64: '', sha256: 'cd'.repeat(32) } } };
  try {
    const page = await network.responder({ url: 'https://pypi.test/simple/nethello/', method: 'GET' });
    assert.equal(page.status, undefined);
    assert.match(page.body, new RegExp(`<a href="/files/nethello-1\\.0-py3-none-any\\.whl#sha256=${'ab'.repeat(32)}">nethello-1\\.0-py3-none-any\\.whl</a>`));
    assert.doesNotMatch(page.body, /netdep/);
    const file = await network.responder({ url: 'http://pypi.test/files/nethello-1.0-py3-none-any.whl', method: 'GET' });
    assert.equal(Buffer.from(file.body).toString(), 'whl');
    assert.equal((await network.responder({ url: 'https://pypi.test/simple/nosuch/', method: 'GET' })).status, 404);
    assert.equal((await network.responder({ url: 'https://other.test/simple/nethello/', method: 'GET' })).status, 404);
    await assert.rejects(network.responder({ url: 'https://down.test/simple/nethello/', method: 'GET' }), /no route to down\.test/);
    const hang = await Promise.race([network.responder({ url: 'https://hang.test/simple/nethello/', method: 'GET' }), new Promise((r) => setTimeout(() => r('pending'), 50))]);
    assert.equal(hang, 'pending');
    assert.deepEqual(globalThis.window.uvnLog, ['GET https://pypi.test/simple/nethello/', 'GET http://pypi.test/files/nethello-1.0-py3-none-any.whl', 'GET https://pypi.test/simple/nosuch/', 'GET https://other.test/simple/nethello/', 'GET https://down.test/simple/nethello/', 'GET https://hang.test/simple/nethello/']);
  } finally {
    globalThis.window = before;
  }
});

test("network: 0.13.15-3's TLS, unreachable and IP-literal rows pass (slicc-kernel 1.195.29, 2026-12-20)", () => {
  const N = NETWORK_0_13_15_3;
  network.checkUntrusted(assert, 'decoy', timed(2, N.decoy), []);
  network.checkUnreachable(assert, 'down', timed(2, N.down, 7), 'https://down.test/simple/nethello/', [/502 Bad Gateway/]);
  assert.equal(network.retries(N.down), 3);
  assert.equal(network.retries(N.hang), 0);
  network.checkUnreachable(assert, 'refused', timed(2, N.refused, 12), 'http://127.0.0.1:9/simple/nethello/', [/^ {2}cause: tcp connect error$/m]);
  network.checkUnreachable(assert, 'hang', timed(2, N.hang, 6), 'https://hang.test/simple/nethello/', [/^ {2}cause: operation timed out$/m]);
  network.checkUnreachable(assert, 'proxy', timed(2, N.proxy, 12), 'https://pypi.test/simple/nethello/', [/tunnel error/]);
  network.checkLocal(assert, NET_PIP('vl0', 'http://127.0.0.1:18765/simple'), timed(0, N.ip), '127.0.0.1');
  network.checkLocal(assert, NET_PIP('vl1', 'http://localhost:18765/simple'), timed(0, N.ip.replace('vl0', 'vl1')), 'localhost');
});

test('NEGATIVE: the published 0.13.15-3 resolves names with std, which has no lookup on wasip1, and fails the localhost and no-route rows (slicc-kernel 1.195.29, 2026-12-20)', () => {
  const N = NETWORK_0_13_15_3;
  assert.throws(() => network.checkLocal(assert, NET_PIP('vl1', 'http://localhost:18765/simple'), timed(2, N.localhost, 12), 'localhost'), /uv resolves localhost with the kernel's resolver \(0\.13\.15-4/);
  assert.throws(() => network.checkNoRoute(assert, NET_PIP('vt', 'https://pypi.test/simple'), timed(2, N.direct, 9)), /cannot resolve/);
  const kernel = N.direct.replace('  cause: operation not supported on this platform\n', '  cause: cannot resolve `pypi.test`: no such name\n');
  network.checkNoRoute(assert, NET_PIP('vt', 'https://pypi.test/simple'), timed(2, kernel, 9));
});

test('NEGATIVE: a network row fails on a crash, another exit code, a hang past 60 s, an install, a request that reached the index, or another index', () => {
  const N = NETWORK_0_13_15_3;
  assert.throws(() => network.checkUntrusted(assert, 'decoy', timed(134, `${N.decoy}uv: wasm trap in thread 2: unreachable\n`), []), /not a crash/);
  assert.throws(() => network.checkUntrusted(assert, 'decoy', timed(1, N.decoy), []), /cannot verify is an error \(2\)/);
  assert.throws(() => network.checkUntrusted(assert, 'decoy', timed(2, N.decoy.replace('UnknownIssuer', 'BadEncoding')), []), /rustls refuses/);
  assert.throws(() => network.checkUntrusted(assert, 'decoy', timed(2, N.decoy, network.QUICK_S + 1), []), /not a hang/);
  assert.throws(() => network.checkUntrusted(assert, 'decoy', timed(2, N.decoy), ['GET https://pypi.test/simple/nethello/']), /before any request reaches the index/);
  assert.throws(() => network.checkUnreachable(assert, 'down', timed(2, N.down, network.QUICK_S + 1), 'https://down.test/simple/nethello/', []), /gives up within 60 s/);
  assert.throws(() => network.checkUnreachable(assert, 'down', timed(2, N.down), 'https://hang.test/simple/nethello/', []), /names the index page/);
  assert.throws(() => network.checkUnreachable(assert, 'down', timed(2, `${N.down} + nethello==1.0\n`), 'https://down.test/simple/nethello/', []), /nothing is installed/);
  assert.throws(() => network.checkLocal(assert, 'ip', timed(0, N.ip.replace(' + netdep==1.0\n', '')), '127.0.0.1'), /installs netdep==1\.0/);
  assert.throws(() => network.checkReached(assert, 'http', ['GET https://pypi.test/simple/nethello/'], 'http', ['/simple/nethello/']), /every request reached http:\/\/pypi\.test/);
  assert.throws(() => network.checkReached(assert, 'https', [], 'https', []), /the index saw uv's requests/);
  assert.throws(() => network.checkReached(assert, 'https', ['GET https://pypi.test/simple/nethello/'], 'https', ['/simple/netdep/']), /GET https:\/\/pypi\.test\/simple\/netdep\//);
});
