#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expectLabel, expectMatches, parseExpect } from './cert-negatives.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = 'usage: em-lib-cert.mjs <recipe> --tarball <package.tgz | npm spec> [--expect <text | /regex/flags> [--any-version]]';
const sh = (cmd, argv, o = {}) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'inherit'], ...o }).toString();

export function parseArgs(args) {
  const arg = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
  const name = args[0];
  if (!name || name.startsWith('-') || !arg('--tarball')) return { error: USAGE };
  const anyVersion = args.includes('--any-version');
  if (!args.includes('--expect')) return anyVersion ? { error: USAGE } : { name, tarball: arg('--tarball'), expect: null, anyVersion };
  try {
    return { name, tarball: arg('--tarball'), expect: parseExpect(arg('--expect')), anyVersion };
  } catch (e) {
    return { error: `em-lib-cert.mjs: --expect: ${e.message}` };
  }
}

export function verdict({ expect, label, failure, passed }) {
  if (!expect) return failure ? { code: 1, lines: [`FAIL ${failure}`] } : { code: 0, lines: [`PASS ${label}: ${passed}`] };
  if (!failure) return { code: 1, lines: [`FAIL ${label} passed, so the row --expect ${expectLabel(expect)} names proves nothing there`] };
  if (!expectMatches(expect, failure)) return { code: 1, lines: [`FAIL ${label} failed, but not with ${expectLabel(expect)}: ${failure}`] };
  const lines = failure.split('\n');
  const line = lines.find((l) => expectMatches(expect, l)) ?? lines[0];
  return { code: 0, lines: [lines.map((l) => `   ${l}`).join('\n'), `PASS NEGATIVE ${label} fails as expected with ${expectLabel(expect)}: ${line.trim()}`] };
}

function unpack(spec, dir) {
  mkdirSync(dir, { recursive: true });
  let tgz = resolve(spec);
  if (!statSync(tgz, { throwIfNoEntry: false })) {
    tgz = join(dir, sh('npm', ['pack', '--silent', '--pack-destination', dir, spec]).trim().split('\n').pop());
  }
  sh('tar', ['xzf', tgz, '-C', dir]);
  return { pkg: join(dir, 'package'), tgz };
}

const BUILD_PATHS = [/\/home\/runner\/work\//, /\/tmp\/homescoop-work\b/, /\/\.homescoop-out\//, /\/homescoop-work\//];

function buildPathHits(dir, rel = '') {
  const hits = [];
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) hits.push(...buildPathHits(dir, r));
    else if (e.isFile()) {
      const s = readFileSync(join(dir, r)).toString('latin1');
      for (const re of BUILD_PATHS) {
        const m = re.exec(s);
        if (m) hits.push(`${r}: ${s.slice(Math.max(0, m.index - 20), m.index + 60).replace(/[^\x20-\x7e]+/g, ' ')}`);
      }
    }
  }
  return hits;
}

async function certify(name, tarball, work, state, anyVersion) {
  const pkgDir = join(root, 'packages', name);
  const meta = JSON.parse(readFileSync(join(pkgDir, 'cert/meta.json'), 'utf8'));
  const recipe = JSON.parse(sh(process.execPath, [join(root, 'scripts/read-recipe.mjs'), name, '--json']));
  const { pkg, tgz } = unpack(tarball, join(work, 'self'));
  const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  state.label = `${manifest.name}@${manifest.version}`;
  console.log(`== ${state.label} (${tgz})`);
  const leaks = buildPathHits(pkg);
  assert.deepEqual(leaks, [], `no shipped file names the build machine's checkout or work directory (homescoop#941, #970)`);
  console.log('== no build paths in the tarball');
  const pcDirs = [join(pkg, 'lib/pkgconfig')];
  const deps = (recipe.dependencies?.build ?? []).filter((d) => d.startsWith('@ai-ecoverse/'));
  for (const [i, dep] of deps.entries()) {
    const d = unpack(dep, join(work, `dep-${i}`));
    pcDirs.push(join(d.pkg, 'lib/pkgconfig'));
    console.log(`== build input ${dep}`);
  }
  for (const d of pcDirs) assert.ok(existsSync(d), `${d.replace(work, '<work>')}: no lib/pkgconfig`);

  const env = { ...process.env };
  for (const line of sh('bash', [join(root, 'scripts/install-emsdk.sh')]).split('\n')) {
    const m = line.match(/^export ([A-Z_]+)=(.*)$/);
    if (!m) continue;
    env[m[1]] = m[2].replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1').replace(/\$\{?PATH\}?/, env.PATH);
  }
  console.log(`== ${sh('emcc', ['--version'], { env }).split('\n')[0]}`);
  const pcEnv = { ...env, PKG_CONFIG_LIBDIR: pcDirs.join(':'), PKG_CONFIG_PATH: '' };
  const pkgConfig = (...a) => sh('pkg-config', a, { env: pcEnv }).trim();
  const mods = meta.pkgconfig;
  assert.ok(Array.isArray(mods) && mods.length, 'cert/meta.json pkgconfig: the .pc modules the probe compiles with');
  const version = pkgConfig('--modversion', mods[0]);
  if (!anyVersion) assert.equal(version, recipe.version, `${mods[0]}.pc Version is the recipe version`);
  const flags = pkgConfig('--cflags', '--libs', '--static', ...mods).split(/\s+/).filter(Boolean);
  console.log(`== pkg-config ${mods.join(' ')}: ${flags.join(' ').replaceAll(work, '<work>')}`);
  const run = join(work, 'run');
  mkdirSync(run);
  sh('emcc', ['-O2', join(pkgDir, 'test/probe.c'), ...flags, '-Wl,--fatal-warnings', '-sENVIRONMENT=node', '-sNODERAWFS=1', '-o', join(run, 'probe.js')], { env });
  let stdout;
  try {
    stdout = sh(process.execPath, [join(run, 'probe.js'), run], { cwd: run });
  } catch (e) {
    const out = `${e.stdout ?? ''}`.trim();
    throw new Error(`test/probe.c exited ${e.status ?? e.signal}${out ? `:\n${out}` : ' with no output'}`);
  }
  console.log(stdout.trim().split('\n').map((l) => `   ${l}`).join('\n'));
  assert.match(stdout, /^probe ok$/m, 'every check in test/probe.c passed');
  const check = join(pkgDir, 'test/check.mjs');
  if (existsSync(check)) await (await import(pathToFileURL(check).href)).default({ assert, dir: run, stdout, version: recipe.version, pkg, pkgConfig });
  return { passed: `test/probe.c links with -Wl,--fatal-warnings from ${mods.join(', ')}.pc and the recipe's build inputs, and its checks pass` };
}

async function main(args) {
  const opts = parseArgs(args);
  if (opts.error) {
    console.error(opts.error);
    return 2;
  }
  const work = mkdtempSync(join(tmpdir(), `${opts.name}-em-lib-cert-`));
  const state = { label: opts.tarball };
  let passed = null;
  let failure = null;
  try {
    ({ passed } = await certify(opts.name, opts.tarball, work, state, opts.anyVersion));
  } catch (e) {
    failure = `${e.stack ?? e}`.replaceAll(work, '<work>');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const v = verdict({ expect: opts.expect, label: state.label, failure, passed });
  for (const l of v.lines) console.log(l);
  return v.code;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
