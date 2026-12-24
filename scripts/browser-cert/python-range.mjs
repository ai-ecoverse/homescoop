#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PYTHON, inPythonRange, pythonRange, pythonSeries, seriesRange } from '../check-exact-pins.mjs';
import { readCertMeta } from './cert-meta.mjs';
import { peerTarball } from '../peer-tarball.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TOP = `node_modules/${PYTHON}`;

export function lockErrors(lock, version, dep = PYTHON) {
  const errors = [];
  const pkgs = lock?.packages || {};
  const at = `node_modules/${dep}`;
  const top = pkgs[at]?.version;
  if (top !== version) errors.push(`${at} is ${top ?? 'missing'}, not ${version}`);
  for (const [path, entry] of Object.entries(pkgs)) {
    if (path !== at && path.endsWith(`/${at}`)) errors.push(`a second ${dep.split('-').pop()}: ${path} ${entry.version}`);
  }
  return errors;
}

export function newestFrom(meta, dep = PYTHON) {
  const pin = (meta.needsInstall || []).find((n) => typeof n === 'string' && n.startsWith(`${dep}@`));
  return pin ? pin.slice(dep.length + 1) : null;
}

export function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: exit ${r.status ?? r.signal}\n${r.stderr || ''}${r.stdout || ''}`);
  return r.stdout;
}

// cert/meta.json "peers" built in this run (scripts/peer-tarball.mjs) stand in
// for their registry versions, so a py-* whose py-* dependency is new in the
// same pull request (py-cffi and py-pycparser) resolves before either is on npm.
export function peerTarballs(meta, find = peerTarball) {
  return (meta.peers || []).map((p) => find(p)).filter((t) => t.endsWith('.tgz'));
}

export function seriesProbes(spec) {
  const s = seriesRange(spec);
  if (!s) return [];
  const [x, y, z] = s.floor.split('-')[0].split('.').map(Number);
  return [...new Set([`${x}.${y}.${z + 1}-1`, `${s.last}-1`])];
}

export function fakePython(version, work, dep = PYTHON) {
  const dir = mkdtempSync(join(work, 'fake-'));
  mkdirSync(join(dir, 'package'));
  writeFileSync(join(dir, 'package', 'package.json'), `${JSON.stringify({ name: dep, version })}\n`);
  const tgz = join(work, `${dep.split('/')[1]}-${version}-${dir.slice(-6)}.tgz`);
  sh('tar', ['czf', tgz, '-C', dir, 'package']);
  rmSync(dir, { recursive: true, force: true });
  return tgz;
}

export function lockFor(tgz, version, work, peers = [], extra = [], dep = PYTHON) {
  const dir = mkdtempSync(join(work, 'lock-'));
  writeFileSync(join(dir, 'package.json'), '{"name":"python-range-probe","private":true}\n');
  const want = version.endsWith('.tgz') ? version : `${dep}@${version}`;
  sh('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--silent', ...extra, tgz, ...peers, want], { cwd: dir });
  const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
  rmSync(dir, { recursive: true, force: true });
  return lock;
}

function nestedIn(nm, dep) {
  const scope = join(nm, '@ai-ecoverse');
  if (!existsSync(scope)) return [];
  return readdirSync(scope)
    .map((p) => join(scope, p, 'node_modules', dep, 'package.json'))
    .filter((f) => existsSync(f))
    .map((f) => `${f.slice(nm.length + 1, -'/package.json'.length)} ${JSON.parse(readFileSync(f, 'utf8')).version}`);
}

export function specsOnFloor({ gate, pkg, tgz, work, dep, floor, newest }) {
  const prefix = join(work, 'floor');
  console.log(`::group::${gate}: cert harness for ${pkg} (scripts/cert-review/harness.sh)`);
  const h = spawnSync('bash', ['scripts/cert-review/harness.sh', pkg, prefix], { cwd: root, stdio: 'inherit' });
  console.log('::endgroup::');
  if (h.status !== 0) {
    console.error(`::error::${pkg}: the cert harness didn't install (${h.status ?? h.signal})`);
    return 1;
  }
  sh('npm', ['install', '--prefix', prefix, '--no-fund', '--no-audit', '--silent', `${dep}@${floor}`]);
  const nm = join(prefix, 'node_modules');
  const got = JSON.parse(readFileSync(join(nm, dep, 'package.json'), 'utf8')).version;
  const nested = nestedIn(nm, dep).filter((n) => !n.endsWith(` ${floor}`));
  if (got !== floor || nested.length) {
    console.error(`::error::${pkg}: the floor harness has ${dep} ${got}${nested.length ? ` and nested ${nested.join(', ')}` : ''}; every package must resolve to ${floor}`);
    return 1;
  }
  console.log(`${gate}: ${pkg}'s specs on the floor, ${dep}@${floor}`);
  const r = spawnSync('node', ['scripts/browser-cert/run.mjs', '--package', pkg, '--tarball', tgz], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, HOMESCOOP_CERT_NODE_MODULES: nm },
  });
  if (r.status !== 0) {
    console.error(`::error::${pkg}: the specs fail on ${dep}@${floor} (${r.status ?? r.signal})`);
    return r.status || 1;
  }
  console.log(`${gate}: ok, ${pkg}'s specs pass on ${dep}@${floor} and (the PR run's browser cert) ${newest}`);
  return 0;
}

function main(argv) {
  const ti = argv.indexOf('--tarball');
  const pkg = argv.find((a, i) => !a.startsWith("--") && (ti < 0 || i !== ti + 1));
  const tgz = resolve(root, ti >= 0 ? argv[ti + 1] : '.homescoop-out/package.tgz');
  if (!pkg || !existsSync(tgz)) {
    console.error('usage: python-range.mjs <py-pkg> [--tarball <package.tgz>] [--lock-only] [--keep]');
    return 2;
  }
  const repoPj = JSON.parse(readFileSync(join(root, 'packages', pkg, 'package/package.json'), 'utf8'));
  const spec = repoPj.dependencies?.[PYTHON];
  const range = seriesRange(spec);
  if (!range) {
    const patch = pythonRange(spec);
    const want = patch && pythonSeries(patch.floor);
    console.error(`::error::packages/${pkg}/package/package.json: ${PYTHON} is ${JSON.stringify(spec)}, not the series range${want ? ` ${JSON.stringify(want)}` : ' pythonSeries(<floor>)'}, which takes every later ${PYTHON} patch release (homescoop#1939)`);
    return 1;
  }
  const meta = readCertMeta(join(root, 'packages', pkg, 'cert/meta.json'), `packages/${pkg}/cert/meta.json`);
  const newest = newestFrom(meta);
  if (!newest || !inPythonRange(newest, spec)) {
    console.error(`::error::packages/${pkg}/cert/meta.json: needsInstall has ${newest ? `${PYTHON}@${newest}, outside ${spec}` : `no ${PYTHON}@<version>`}`);
    return 1;
  }
  const listed = JSON.parse(sh('npm', ['view', `${PYTHON}@${spec}`, 'version', '--json']));
  const registry = [].concat(listed).pop();
  console.log(`python-range: ${repoPj.name} takes ${PYTHON} as the series ${range.floor} through ${range.last}-N; newest ${newest} (cert/meta.json), newest on npm ${registry}`);
  if (registry !== newest) console.log(`::warning::${pkg}: npm has ${PYTHON}@${registry} in its series range; this cert's newest is ${newest}`);

  const base = process.env.RUNNER_TEMP || tmpdir();
  mkdirSync(base, { recursive: true });
  const work = mkdtempSync(join(base, `python-range-${pkg}-`));
  let failed = 0;
  const peers = peerTarballs(meta);
  for (const p of peers) console.log(`python-range: peer ${p} (this run's artifact, cert/meta.json peers)`);
  try {
    for (const python of [...new Set([range.floor, newest])]) {
      const errors = lockErrors(lockFor(tgz, python, work, peers), python);
      if (errors.length) {
        failed++;
        console.error(`python-range: FAIL ${tgz} with ${PYTHON}@${python}:\n  - ${errors.join('\n  - ')}`);
      } else {
        console.log(`python-range: ok, ${tgz} with ${PYTHON}@${python} resolves one python, ${TOP} ${python}`);
      }
    }
    for (const python of seriesProbes(spec)) {
      const errors = lockErrors(lockFor(tgz, fakePython(python, work), work, peers), python);
      if (errors.length) {
        failed++;
        console.error(`python-range: FAIL ${tgz} with a stand-in ${PYTHON}@${python}, a later patch release in the series:\n  - ${errors.join('\n  - ')}`);
      } else {
        console.log(`python-range: ok, ${tgz} with a stand-in ${PYTHON}@${python} resolves one python, ${TOP} ${python}`);
      }
    }
    if (failed || argv.includes('--lock-only')) return failed ? 1 : 0;

    return specsOnFloor({ gate: 'python-range', pkg, tgz, work, dep: PYTHON, floor: range.floor, newest });
  } finally {
    if (!argv.includes('--keep')) rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
