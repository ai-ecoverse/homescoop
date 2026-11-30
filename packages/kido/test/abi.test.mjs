// The built package/ (the host-<pkg>-prN tarball unpacked over it in CI):
// the module's ABI is abi.json, and differences() names what moved.
// Run: node --test 'test/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { abi, differences } from '../check-abi.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, '..', 'package');
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const want = JSON.parse(readFileSync(join(here, '..', 'abi.json'), 'utf8'));

test('the module has abi.json\'s ABI, and the package ships abi.json', () => {
  const got = abi(readFileSync(join(pkgDir, pkg.slicc.kido.wasm)));
  assert.deepEqual(differences(got, want), []);
  assert.deepEqual(JSON.parse(readFileSync(join(pkgDir, pkg.slicc.kido.abi), 'utf8')), want);
});

test('NEGATIVE: a gone, a new and a changed export are each named', () => {
  const changed = structuredClone(want);
  changed.exports = changed.exports.filter((e) => e.name !== 'vm_step_batch');
  changed.exports.push({ name: 'vm_new', kind: 'func', type: '() -> ()' });
  changed.exports.find((e) => e.name === 'vm_cold_boot').type = '(i32) -> (i32)';
  const diff = differences(changed, want);
  assert.equal(diff.length, 3);
  assert.match(diff.join('\n'), /exports: vm_step_batch is gone/);
  assert.match(diff.join('\n'), /exports: vm_new is new/);
  assert.match(diff.join('\n'), /exports: vm_cold_boot is .* was /);
});
