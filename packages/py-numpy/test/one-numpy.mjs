#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = new URL('../../../', import.meta.url);
const meta = JSON.parse(readFileSync(new URL('packages/py-numpy/cert/meta.json', root), 'utf8'));
const tarball = resolve(process.argv[process.argv.indexOf('--tarball') + 1]);
const users = meta.needsInstall.filter((n) => /\/py-(contourpy|matplotlib|pandas|scipy)@/.test(n));
const BEFORE = ['@ai-ecoverse/py-contourpy@1.4.0-14', '@ai-ecoverse/py-matplotlib@3.11.2-18', '@ai-ecoverse/py-pandas@3.0.6-8', '@ai-ecoverse/py-scipy@1.18.1-5'];

function numpys(packages) {
  const dir = mkdtempSync(join(tmpdir(), 'one-numpy-'));
  try {
    writeFileSync(join(dir, 'package.json'), '{"name":"one-numpy","private":true}\n');
    const r = spawnSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--silent', tarball, ...packages], { cwd: dir, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`npm install: ${r.stderr}${r.stdout}`);
    const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8')).packages;
    return Object.entries(lock).filter(([path]) => path.endsWith('node_modules/@ai-ecoverse/py-numpy')).map(([path, e]) => `${path} ${e.version}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const now = numpys(users);
const before = numpys(BEFORE);
if (users.length !== 4 || now.length !== 1 || before.length < 2) {
  console.error(`one-numpy: FAIL with ${users.join(' ')}: ${now.join(', ')}; with ${BEFORE.join(' ')}: ${before.join(', ')} (want one numpy, and more than one with the old ranges)`);
  process.exit(1);
}
console.log(`one-numpy: PASS with ${users.join(' ')}: ${now[0]}; the releases before them would get ${before.length}`);
