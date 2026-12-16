import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
export const SELF = '@ai-ecoverse/py-pyopenssl';
export const DEP = '@ai-ecoverse/py-cryptography';
const TOP = `node_modules/${DEP}`;

export function copies(lock) {
  return Object.entries(lock?.packages || {})
    .filter(([path]) => path === TOP || path.endsWith(`/${TOP}`))
    .map(([path, entry]) => `${path} ${entry?.version}`);
}

export function lockErrors(lock, self, cryptography) {
  const errors = [];
  const own = lock?.packages?.[`node_modules/${SELF}`]?.version;
  if (own !== self) errors.push(`node_modules/${SELF} is ${own ?? 'missing'}, not ${self}`);
  const found = copies(lock);
  const want = `${TOP} ${cryptography}`;
  if (found.length !== 1 || found[0] !== want) errors.push(`cryptography ${found.length ? found.join(', ') : 'missing'}; want only ${want}`);
  return errors;
}

export function pinnedFrom(meta) {
  const pin = (meta?.needsInstall || []).find((n) => typeof n === 'string' && n.startsWith(`${DEP}@`));
  return pin ? pin.slice(DEP.length + 1) : null;
}

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: exit ${r.status ?? r.signal}\n${r.stderr || ''}${r.stdout || ''}`);
  return r.stdout;
}

function lockFor(tgz, cryptography, work) {
  const dir = mkdtempSync(join(work, 'lock-'));
  writeFileSync(join(dir, 'package.json'), '{"name":"one-cryptography-probe","private":true}\n');
  sh('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--silent', tgz, `${DEP}@${cryptography}`], { cwd: dir });
  return JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
}

function main(argv, metaFile) {
  const ti = argv.indexOf('--tarball');
  const tgz = resolve(root, ti >= 0 ? argv[ti + 1] : '.homescoop-out/package.tgz');
  if (!existsSync(tgz)) {
    console.error(`one-cryptography: FAIL no tarball at ${tgz}; usage: one-cryptography.mjs [--tarball <package.tgz>]`);
    return 2;
  }
  const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
  const cryptography = pinnedFrom(meta);
  if (!cryptography) {
    console.error(`one-cryptography: FAIL packages/py-pyopenssl/cert/meta.json needsInstall pins no ${DEP}@<version>`);
    return 1;
  }
  const manifest = JSON.parse(sh('tar', ['-xzOf', tgz, 'package/package.json']));
  const spec = manifest.dependencies?.[DEP];
  let latest;
  try {
    latest = sh('npm', ['view', DEP, 'dist-tags.latest']).trim();
  } catch (err) {
    latest = `unknown (${err.message.split('\n')[0]})`;
  }
  console.log(`one-cryptography: ${manifest.name}@${manifest.version} takes ${DEP} ${JSON.stringify(spec)}; cert/meta.json installs ${cryptography}, npm latest is ${latest}`);
  if (latest !== cryptography) console.log(`::warning::py-pyopenssl: npm latest of ${DEP} is ${latest}; cert/meta.json installs ${cryptography}`);
  const base = process.env.RUNNER_TEMP || tmpdir();
  mkdirSync(base, { recursive: true });
  const work = mkdtempSync(join(base, 'one-cryptography-'));
  try {
    const lock = lockFor(tgz, cryptography, work);
    const errors = lockErrors(lock, manifest.version, cryptography);
    if (errors.length) {
      console.error(`one-cryptography: FAIL ${manifest.name}@${manifest.version} next to ${DEP}@${cryptography}:\n  - ${errors.join('\n  - ')}`);
      return 1;
    }
    console.log(`one-cryptography: PASS ${manifest.name}@${manifest.version} next to ${DEP}@${cryptography} resolves one cryptography, ${TOP} ${cryptography}`);
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export function run(argv, metaFile = join(here, '../cert/meta.json')) {
  try {
    return main(argv, metaFile);
  } catch (err) {
    console.error(`one-cryptography: FAIL ${err.message}`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exit(run(process.argv.slice(2)));
