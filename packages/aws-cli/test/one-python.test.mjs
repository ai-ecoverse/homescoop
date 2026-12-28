import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockErrors, lockFor, sh } from '../../../scripts/browser-cert/python-range.mjs';

const PYTHON = '@ai-ecoverse/wasix-python';
const { name, version, dependencies } = JSON.parse(readFileSync(new URL('../package/package.json', import.meta.url), 'utf8'));

function beside(work, deps, python) {
  const dir = mkdtempSync(join(work, 'pack-'));
  mkdirSync(join(dir, 'package'));
  writeFileSync(join(dir, 'package/package.json'), JSON.stringify({ name, version, dependencies: deps }));
  execFileSync('tar', ['czf', join(dir, 'package.tgz'), '-C', dir, 'package']);
  return lockErrors(lockFor(join(dir, 'package.tgz'), python, work), python);
}

test('npm installs one Python for it and the newest wasix-python', (t) => {
  const work = mkdtempSync(join(tmpdir(), 'one-python-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const newest = sh('npm', ['view', PYTHON, 'version']).trim();
  assert.deepEqual(beside(work, dependencies, newest), [], `${PYTHON} ${newest} is out: package.json has ${dependencies[PYTHON]}`);
  assert.match(beside(work, { ...dependencies, [PYTHON]: '3.15.3-10' }, newest).join('\n'), /a second python: .* 3\.15\.3-10/, 'NEGATIVE: the exact pin brings a second one');
});
