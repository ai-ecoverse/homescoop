#!/usr/bin/env node
/**
 * Every @ai-ecoverse/* dependency of a homescoop package is an exact version.
 *
 *   node scripts/check-exact-pins.mjs                 # all packages/<name>/package
 *   node scripts/check-exact-pins.mjs uv-shim git     # these recipes only
 *   node scripts/check-exact-pins.mjs --file path/to/package.json
 *
 * Checks dependencies, peerDependencies and optionalDependencies. A range
 * (^, ~, >=, x, *, ||), a dist-tag (latest), a workspace:/npm:/file:/git spec
 * all fail: `pnpm add -g` / `npm i -g` would resolve the newest matching
 * version, not the one this package was certified with, and a global add
 * cannot override transitive versions. Pin the exact version that is `latest`
 * on npm and certified (docs/versioning.md). The one exception: an
 * @ai-ecoverse/py-* takes wasix-python and other py-*, in dependencies only,
 * as `>=X.Y.Z-N <X.Y.Z+1`, or `>=X.Y.Z-postP.N <X.Y.Z+1` for a post-release
 * upstream such as dateutil 2.9.0.post0 (pythonRange, rangeAllowed; homescoop#702, #625),
 * and so does wasm-emscripten for wasix-python, which runs emcc (PYTHON_CONSUMERS).
 *
 * PENDING lists packages whose packaging-only re-release with exact pins is
 * still in flight (empty since py-matplotlib 3.11.2-3). They are reported,
 * not failed; once a package is exact it must leave PENDING (the check
 * fails on a stale entry).
 */
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCOPE = '@ai-ecoverse/';
const FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'];
/** npm semver, exact: X.Y.Z[-prerelease][+build], no operators. */
export const EXACT =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

export const PYTHON = '@ai-ecoverse/wasix-python';
const PY_SCOPE = '@ai-ecoverse/py-';
const NUM = '(0|[1-9]\\d*)';
const RANGE = new RegExp(`^>=${NUM}\\.${NUM}\\.${NUM}-(?:${NUM}|post${NUM}\\.${NUM}) <${NUM}\\.${NUM}\\.${NUM}$`);
const VERSION = new RegExp(`^${NUM}\\.${NUM}\\.${NUM}(?:-(?:${NUM}|post${NUM}\\.${NUM}))?$`);

export function pythonRange(spec) {
  const m = typeof spec === 'string' ? RANGE.exec(spec) : null;
  if (!m) return null;
  const [x, y, z, n, p, pn, a, b, c] = m.slice(1).map((g) => (g === undefined ? undefined : Number(g)));
  if (a !== x || b !== y || c !== z + 1) return null;
  const floor = n !== undefined ? `${x}.${y}.${z}-${n}` : `${x}.${y}.${z}-post${p}.${pn}`;
  return { floor, below: `${a}.${b}.${c}` };
}

export function inPythonRange(version, spec) {
  const s = seriesRange(spec);
  if (s) return s.lines.some((line) => inPythonRange(version, line));
  const r = pythonRange(spec);
  if (!r) return version === spec;
  const v = VERSION.exec(String(version));
  const f = VERSION.exec(r.floor);
  if (!v) return false;
  if (Number(v[1]) !== Number(f[1]) || Number(v[2]) !== Number(f[2]) || Number(v[3]) !== Number(f[3])) return false;
  if (v[4] === undefined && v[5] === undefined) return true;
  if (f[4] !== undefined) return v[4] !== undefined && Number(v[4]) >= Number(f[4]);
  if (v[5] === undefined) return false;
  const [vp, vn, fp, fn] = [v[5], v[6], f[5], f[6]].map(Number);
  return vp > fp || (vp === fp && vn >= fn);
}

export const SERIES_LAST = 29;

export function pythonSeries(floor, last = SERIES_LAST) {
  const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-(0|[1-9]\d*)$/.exec(String(floor));
  if (!m) return null;
  const [x, y, z] = m.slice(1, 4).map(Number);
  if (z >= last) return null;
  const lines = [`>=${floor} <${x}.${y}.${z + 1}`];
  for (let p = z + 1; p <= last; p++) lines.push(`>=${x}.${y}.${p}-1 <${x}.${y}.${p + 1}`);
  return lines.join(' || ');
}

export function seriesRange(spec) {
  if (typeof spec !== 'string' || !spec.includes(' || ')) return null;
  const first = pythonRange(spec.slice(0, spec.indexOf(' || ')));
  if (!first || pythonSeries(first.floor) !== spec) return null;
  const [x, y] = first.floor.split('.').map(Number);
  return { floor: first.floor, last: `${x}.${y}.${SERIES_LAST}`, below: `${x}.${y}.${SERIES_LAST + 1}`, lines: spec.split(' || ') };
}

export const NUMPY = '@ai-ecoverse/py-numpy';

export const TZDATA = '@ai-ecoverse/py-tzdata';
export const TZDATA_PER_YEAR = 15;

export function tzdataSeries(floor) {
  const m = /^(20\d\d)\.([1-9]\d*)\.0-([1-9]\d*)$/.exec(String(floor));
  if (!m) return null;
  const [year, release] = [Number(m[1]), Number(m[2])];
  if (release > TZDATA_PER_YEAR) return null;
  const line = (y, r, n) => `>=${y}.${r}.0-${n} <${y}.${r}.1`;
  const lines = [line(year, release, m[3])];
  for (let r = release + 1; r <= TZDATA_PER_YEAR; r++) lines.push(line(year, r, 1));
  for (let r = 1; r <= TZDATA_PER_YEAR; r++) lines.push(line(year + 1, r, 1));
  return lines.join(' || ');
}

export function tzdataRange(spec) {
  if (typeof spec !== 'string' || !spec.includes(' || ')) return null;
  const first = pythonRange(spec.slice(0, spec.indexOf(' || ')));
  if (!first || tzdataSeries(first.floor) !== spec) return null;
  return { floor: first.floor, last: `${Number(first.floor.slice(0, 4)) + 1}.${TZDATA_PER_YEAR}.0`, lines: spec.split(' || ') };
}

export const PERL = '@ai-ecoverse/wasix-perl';
export const PERL_CONSUMERS = new Set(['@ai-ecoverse/wasix-autoconf', '@ai-ecoverse/wasix-automake']);
export const PERL_MINORS = [42, 44];
export const PERL_LAST = 9;

export function perlSeries(floor, minors = PERL_MINORS) {
  const m = /^5\.([1-9]\d*)\.(0|[1-9]\d*)-([1-9]\d*)$/.exec(String(floor));
  if (!m) return null;
  const [minor, patch] = [Number(m[1]), Number(m[2])];
  if (!minors.includes(minor) || patch >= PERL_LAST) return null;
  const line = (y, z, n) => `>=5.${y}.${z}-${n} <5.${y}.${z + 1}`;
  const lines = [line(minor, patch, m[3])];
  for (let z = patch + 1; z <= PERL_LAST; z++) lines.push(line(minor, z, 1));
  for (const y of minors) if (y > minor) for (let z = 0; z <= PERL_LAST; z++) lines.push(line(y, z, 1));
  return lines.join(' || ');
}

export function perlRange(spec, minors = PERL_MINORS) {
  if (typeof spec !== 'string' || !spec.includes(' || ')) return null;
  const first = pythonRange(spec.slice(0, spec.indexOf(' || ')));
  const last = first && minors.find((_, i) => perlSeries(first.floor, minors.slice(0, i + 1)) === spec);
  if (!last) return null;
  return { floor: first.floor, last: `5.${last}.${PERL_LAST}`, lines: spec.split(' || ') };
}

export function inPerlRange(version, spec) {
  const r = perlRange(spec);
  return r ? r.lines.some((line) => inPythonRange(version, line)) : version === spec;
}

export const PYTHON_SERIES_PENDING = new Set([]);

export function seriesState(pkg, pending = PYTHON_SERIES_PENDING) {
  if (!pending.has(pkg?.name)) return null;
  return pythonRange(pkg.dependencies?.[PYTHON]) ? 'pending' : 'repinned';
}

/** Packages besides py-* whose code runs on wasix-python and takes it as a range: emcc (homescoop#859). */
export const PYTHON_CONSUMERS = new Set(['@ai-ecoverse/wasm-emscripten']);

export function rangeAllowed(pkg, field, dep, spec) {
  if (field === 'peerDependencies' && spec === '*' && typeof dep === 'string' && dep.startsWith(SCOPE)) return true;
  if (field !== 'dependencies' || typeof pkg.name !== 'string') return false;
  const takesPython = pkg.name.startsWith(PY_SCOPE) || PYTHON_CONSUMERS.has(pkg.name);
  if (dep === PYTHON && takesPython && seriesRange(spec)) return true;
  if (dep === NUMPY && pkg.name.startsWith(PY_SCOPE) && seriesRange(spec)) return true;
  if (dep === TZDATA && pkg.name.startsWith(PY_SCOPE) && tzdataRange(spec)) return true;
  if (dep === PERL && PERL_CONSUMERS.has(pkg.name) && perlRange(spec)) return true;
  if (pythonRange(spec) === null) return false;
  if (dep === PYTHON && takesPython) return PYTHON_SERIES_PENDING.has(pkg.name);
  return pkg.name.startsWith(PY_SCOPE) && dep.startsWith(PY_SCOPE);
}

/** Recipes (packages/<name>) still waiting for their exact-pin re-release. */
export const PENDING = new Set([]);

/**
 * @param {Record<string, any>} pkg parsed package.json
 * @returns {string[]} one message per non-exact @ai-ecoverse entry
 */
export function pinErrors(pkg) {
  const errors = [];
  for (const field of FIELDS) {
    for (const [dep, spec] of Object.entries(pkg[field] || {})) {
      if (!dep.startsWith(SCOPE)) continue;
      if (rangeAllowed(pkg, field, dep, spec)) continue;
      if (typeof spec !== 'string' || !EXACT.test(spec.trim()) || spec !== spec.trim()) {
        errors.push(`${field}["${dep}"] = ${JSON.stringify(spec)} is not an exact version`);
      }
    }
  }
  return errors;
}

function main() {
  const args = process.argv.slice(2);
  /** @type {{ label: string, path: string, recipe: string|null }[]} */
  const targets = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--file') {
      const path = args[++i];
      if (!path) {
        console.error('usage: check-exact-pins.mjs [--file package.json] [<package>...]');
        process.exit(2);
      }
      targets.push({ label: path, path, recipe: null });
    } else if (args[i].startsWith('-')) {
      console.error(`unknown option ${args[i]}`);
      process.exit(2);
    } else {
      targets.push({ label: args[i], path: join(root, 'packages', args[i], 'package', 'package.json'), recipe: args[i] });
    }
  }
  const all = targets.length === 0;
  if (all) {
    for (const name of readdirSync(join(root, 'packages')).sort()) {
      const path = join(root, 'packages', name, 'package', 'package.json');
      if (existsSync(path)) targets.push({ label: name, path, recipe: name });
    }
  }

  let failed = false;
  let checked = 0;
  const seenSeries = new Set();
  for (const t of targets) {
    if (!existsSync(t.path)) {
      console.error(`missing ${t.path}`);
      failed = true;
      continue;
    }
    const pkg = JSON.parse(readFileSync(t.path, 'utf8'));
    const errors = pinErrors(pkg);
    checked++;
    const pending = t.recipe !== null && PENDING.has(t.recipe);
    if (errors.length && pending) {
      console.log(`pending ${t.label} (${pkg.name}@${pkg.version}): exact-pin re-release in flight`);
      for (const e of errors) console.log(`  - ${e}`);
    } else if (errors.length) {
      failed = true;
      console.error(`${relative(root, t.path)} (${pkg.name}@${pkg.version}):`);
      for (const e of errors) console.error(`  - ${e}`);
    } else if (pending) {
      failed = true;
      console.error(`${t.label}: all @ai-ecoverse deps are exact; remove it from PENDING in scripts/check-exact-pins.mjs`);
    }
    const series = seriesState(pkg);
    if (series) seenSeries.add(pkg.name);
    if (series === 'pending') {
      console.log(`pending ${t.label} (${pkg.name}@${pkg.version}): ${PYTHON} ${pkg.dependencies[PYTHON]} until its re-pin to pythonSeries('${pythonRange(pkg.dependencies[PYTHON]).floor}') (homescoop#1939)`);
    } else if (series === 'repinned') {
      console.log(`notice ${t.label} (${pkg.name}@${pkg.version}): re-pinned to the series range; drop it from PYTHON_SERIES_PENDING once the wave has published (homescoop#1939)`);
    }
  }
  if (all) {
    for (const name of PENDING) {
      if (!existsSync(join(root, 'packages', name, 'package', 'package.json'))) {
        failed = true;
        console.error(`PENDING names unknown package ${name}`);
      }
    }
    for (const name of PYTHON_SERIES_PENDING) {
      if (!seenSeries.has(name)) {
        failed = true;
        console.error(`PYTHON_SERIES_PENDING names ${name}, which no packages/*/package/package.json is`);
      }
    }
  }
  if (failed) {
    console.error('check-exact-pins: pin every @ai-ecoverse/* dependency to an exact, certified version (docs/versioning.md)');
    console.error(`check-exact-pins: FAIL ${checked} package.json checked`);
    process.exit(1);
  }
  if (!checked) {
    console.error('check-exact-pins: FAIL no package.json to check');
    process.exit(1);
  }
  console.log(`check-exact-pins: PASS ${checked} package.json`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
