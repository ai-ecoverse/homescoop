import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockErrors, lockFor, newestFrom } from '../../../../scripts/browser-cert/python-range.mjs';
import { PYTHON, pythonPin } from './version.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const META = fileURLToPath(new URL('../meta.json', import.meta.url));
const VERDICT = 'wasi-uv one-python:';

function sh (cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: exit ${r.status ?? r.signal}\n${r.stderr || ''}${r.stdout || ''}`);
  return r.stdout;
}

export function tarballManifest (tgz) {
  return JSON.parse(sh('tar', ['-xOzf', tgz, 'package/package.json']));
}

export function onePythonErrors ({ manifest, meta, catalog, lock }) {
  const errors = [];
  let pin = null;
  try {
    pin = pythonPin(manifest);
  } catch (err) {
    errors.push(err.message);
  }
  const installs = newestFrom(meta);
  if (pin && installs !== pin) errors.push(`cert/meta.json needsInstall runs uv on ${PYTHON}@${installs ?? '(none)'}, not the ${pin} ${manifest.name}@${manifest.version} pins`);
  if (pin && pin !== catalog) errors.push(`${manifest.name}@${manifest.version} pins ${PYTHON} ${pin}, but the catalog's python (npm latest) is ${catalog}`);
  errors.push(...lockErrors(lock, catalog));
  return errors;
}

function main (argv) {
  const ti = argv.indexOf('--tarball');
  const tgz = resolve(root, ti >= 0 ? argv[ti + 1] ?? '' : '.homescoop-out/package.tgz');
  if (!existsSync(tgz)) {
    console.error('usage: one-python.mjs [--tarball .homescoop-out/package.tgz]');
    console.error(`${VERDICT} FAIL no tarball at ${tgz}`);
    return 2;
  }
  const manifest = tarballManifest(tgz);
  const meta = JSON.parse(readFileSync(META, 'utf8'));
  const catalog = JSON.parse(sh('npm', ['view', `${PYTHON}@latest`, 'version', '--json']));
  const base = process.env.RUNNER_TEMP || tmpdir();
  mkdirSync(base, { recursive: true });
  const work = mkdtempSync(join(base, 'wasi-uv-one-python-'));
  try {
    const errors = onePythonErrors({ manifest, meta, catalog, lock: lockFor(tgz, catalog, work) });
    if (errors.length) {
      console.error(`${VERDICT} FAIL ${manifest.name}@${manifest.version} beside ${PYTHON}@${catalog} (npm latest, the catalog's python), homescoop#2431:\n  - ${errors.join('\n  - ')}`);
      return 1;
    }
    console.log(`${VERDICT} PASS ${manifest.name}@${manifest.version} beside ${PYTHON}@${catalog} (npm latest, the catalog's python) resolves one python, node_modules/${PYTHON} ${catalog}`);
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (err) {
    console.error(`${VERDICT} FAIL ${err.message}`);
    process.exit(1);
  }
}
