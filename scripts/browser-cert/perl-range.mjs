#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERL, PERL_LAST, PERL_MINORS, inPerlRange, perlRange, perlSeries } from '../check-exact-pins.mjs';
import { readCertMeta } from './cert-meta.mjs';
import { fakePython, lockErrors, lockFor, newestFrom, peerTarballs, sh, specsOnFloor } from './python-range.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function perlProbes(spec) {
  const r = perlRange(spec);
  if (!r) return [];
  const [, minor, patch] = r.floor.split('-')[0].split('.').map(Number);
  const probes = [`5.${minor}.${patch + 1}-1`, `5.${minor}.${PERL_LAST}-1`];
  for (const y of PERL_MINORS) if (y > minor && inPerlRange(`5.${y}.0-1`, spec)) probes.push(`5.${y}.0-1`, `5.${y}.${PERL_LAST}-1`);
  return [...new Set(probes)];
}

export function rangeProblem(pkg, spec, newest) {
  const file = `packages/${pkg}/package/package.json`;
  const range = perlRange(spec);
  if (!range) return `${file}: ${PERL} is ${JSON.stringify(spec)}, not perlSeries(<floor>)`;
  if (perlSeries(range.floor) !== spec) return `${file}: the ${PERL} range stops at ${range.last}; take perlSeries('${range.floor}'), which goes on to 5.${PERL_MINORS.at(-1)}.${PERL_LAST}`;
  if (!newest) return `packages/${pkg}/cert/meta.json: needsInstall has no ${PERL}@<version>`;
  if (!inPerlRange(newest, spec)) return `packages/${pkg}/cert/meta.json: needsInstall has ${PERL}@${newest}, outside the range from ${range.floor} to ${range.last}`;
  return null;
}

function main(argv) {
  const ti = argv.indexOf('--tarball');
  const pkg = argv.find((a, i) => !a.startsWith('--') && (ti < 0 || i !== ti + 1));
  const tgz = resolve(root, ti >= 0 ? argv[ti + 1] : '.homescoop-out/package.tgz');
  if (!pkg || !existsSync(tgz)) {
    console.error('usage: perl-range.mjs <package> [--tarball <package.tgz>] [--lock-only]');
    return 2;
  }
  const spec = JSON.parse(readFileSync(join(root, 'packages', pkg, 'package/package.json'), 'utf8')).dependencies?.[PERL];
  const meta = readCertMeta(join(root, 'packages', pkg, 'cert/meta.json'), `packages/${pkg}/cert/meta.json`);
  const newest = newestFrom(meta, PERL);
  const problem = rangeProblem(pkg, spec, newest);
  if (problem) {
    console.error(`::error::${problem}`);
    return 1;
  }
  const { floor, last } = perlRange(spec);
  const registry = [].concat(JSON.parse(sh('npm', ['view', `${PERL}@${spec}`, 'version', '--json']))).pop();
  console.log(`perl-range: ${pkg} takes ${PERL} from ${floor} to ${last}-N; newest ${newest} (cert/meta.json), newest on npm ${registry}`);
  if (registry !== newest) console.log(`::warning::${pkg}: npm has ${PERL}@${registry} in its range; this cert's newest is ${newest}`);

  const base = process.env.RUNNER_TEMP || tmpdir();
  mkdirSync(base, { recursive: true });
  const work = mkdtempSync(join(base, `perl-range-${pkg}-`));
  try {
    const peers = peerTarballs(meta);
    let failed = 0;
    const check = (version, want, what) => {
      const errors = lockErrors(lockFor(tgz, want, work, peers, [], PERL), version, PERL);
      if (errors.length) failed++;
      if (errors.length) console.error(`perl-range: FAIL ${pkg} with ${what}${PERL}@${version}:\n  - ${errors.join('\n  - ')}`);
      else console.log(`perl-range: ok, ${pkg} with ${what}${PERL}@${version} resolves one perl`);
    };
    for (const version of new Set([floor, newest])) check(version, version, '');
    for (const version of perlProbes(spec)) check(version, fakePython(version, work, PERL), 'a stand-in ');
    if (failed) return 1;
    if (argv.includes('--lock-only')) return 0;
    if (floor === newest) {
      console.log(`perl-range: ok, ${floor} is the lowest and the newest perl, and the browser cert runs the specs on it`);
      return 0;
    }
    return specsOnFloor({ gate: 'perl-range', pkg, tgz, work, dep: PERL, floor, newest });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
