import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, patchTests, patchedCrates, wasmOnly } from '../wasi-pnpm-cargo-test.mjs';
import { PUBLISH_PATH } from '../ladder-merge-resolve.mjs';
import { text as ladder } from './ladder-workflow.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const dir = join(root, 'packages', 'wasi-pnpm', 'patches');
const real = readdirSync(dir).filter((f) => f.endsWith('.patch')).sort().map((f) => readFileSync(join(dir, f), 'utf8'));
const workflow = readFileSync(join(root, '.github', 'workflows', 'wasi-pnpm-cargo-test.yml'), 'utf8');

const PATCHES = [
  `--- a/pnpm/crates/fs/src/lib.rs
+++ b/pnpm/crates/fs/src/lib.rs
+pub fn helper() {
--- a/pnpm/crates/deps-restorer/src/swap/tests.rs
+++ b/pnpm/crates/deps-restorer/src/swap/tests.rs
-fn upstream_name() {
+fn swap_keeps_the_old_tree() {
+fn dropped_again() {
`,
  `--- a/pnpm/wasm/build.mjs
+++ b/pnpm/wasm/build.mjs
--- a/pnpm/crates/deps-restorer/src/swap/tests/more.rs
+++ b/pnpm/crates/deps-restorer/src/swap/tests/more.rs
-fn dropped_again() {
+async fn sweeps() {
+fn fixture(name: &str) {
`,
];

const LINES = [
  '        PASS [   0.016s] (   1/3) pnpm-fs lexical_normalize::tests::keeps_root',
  '        PASS [   0.021s] (   2/3) pnpm-deps-restorer swap::tests::swap_keeps_the_old_tree',
  '        PASS [   0.300s] (   3/3) pnpm-deps-restorer swap::tests::more::sweeps',
];
const summary = (run, passed, rest = '') => `     Summary [  22.893s] ${run} tests run: ${passed} passed${rest}, 10 skipped`;
const problems = (lines, status = 0) => judge({ log: lines.join('\n'), status, patches: PATCHES }).problems;

test('the crates and the tests come from the patches', () => {
  assert.deepEqual(patchedCrates(PATCHES), ['pnpm-deps-restorer', 'pnpm-fs']);
  assert.deepEqual(patchTests(PATCHES), ['swap_keeps_the_old_tree', 'sweeps']);
  assert.ok(patchedCrates(real).includes('pnpm-deps-restorer'));
  assert.ok(patchTests(real).length > 0, "wasi-pnpm's patches add tests");
});

test('a run passes when every patched crate and every test a patch adds passed', () => {
  const { problems: none, crates, summary: totals } = judge({ log: [...LINES, summary(3, 3)].join('\n'), status: 0, patches: PATCHES });
  assert.deepEqual(none, []);
  assert.deepEqual([...crates].map(([name, tests]) => [name, tests.size]), [['pnpm-fs', 1], ['pnpm-deps-restorer', 2]]);
  assert.deepEqual(totals, { seconds: 22.893, run: 3, passed: 3 });
});

test('NEGATIVE: a failed, timed-out or missing test, a crate that ran none, an exit status and a silent run each fail', () => {
  const [fs, swap, sweeps] = LINES;
  assert.deepEqual(problems([fs, swap.replace('PASS', 'FAIL'), sweeps, summary(3, 2, ', 1 failed')], 100), [
    'pnpm-deps-restorer swap::tests::swap_keeps_the_old_tree: FAIL',
    'swap_keeps_the_old_tree: a patch adds this test and it did not pass',
    '2 of 3 tests passed',
    'cargo nextest exited 100',
  ]);
  assert.match(problems([...LINES, sweeps.replace('PASS', 'TIMEOUT').replace('sweeps', 'hangs'), summary(4, 3, ', 1 timed out')], 100)[0], /hangs: TIMEOUT$/);
  assert.deepEqual(problems([fs, swap, summary(2, 2)]), ['sweeps: a patch adds this test and it did not pass']);
  assert.deepEqual(problems([swap, sweeps, summary(2, 2)]), ['pnpm-fs: no unit test passed']);
  assert.deepEqual(problems([...LINES, summary(3, 3)], 101), ['cargo nextest exited 101']);
  assert.ok(problems([]).includes('no test summary'));
});

const WASM_LIB = `//! Raw declarations of the host's imports.

#![allow(unsafe_code, reason = "exempt by UNSAFE_POLICY.md")]

#[cfg(target_family = "wasm")]
pub mod fs;

// The request API.
#[cfg(target_family = "wasm")]
pub use request::{
    Request,
    request,
};
`;

test('a patched crate that is empty outside wasm needs no unit test; any other crate does', () => {
  assert.equal(wasmOnly(WASM_LIB), true);
  assert.equal(wasmOnly(`${WASM_LIB}pub mod native;\n`), false);
  assert.equal(wasmOnly(WASM_LIB.replace('#[cfg(target_family = "wasm")]\npub mod', 'pub mod')), false);
  assert.equal(wasmOnly(WASM_LIB.replace('target_family', 'not(target_family').replace('"wasm")', '"wasm"))')), false);
  assert.equal(wasmOnly('//! Nothing here.\n'), false);
  const verdict = (untestable) => judge({ log: [...LINES.slice(1), summary(2, 2)].join('\n'), status: 0, patches: PATCHES, untestable }).problems;
  assert.deepEqual(verdict(['pnpm-fs']), []);
  assert.deepEqual(verdict([]), ['pnpm-fs: no unit test passed']);
});

test('NEGATIVE: an empty log exits 1 with a FAIL line through gate.mjs', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'wasi-pnpm-cargo-test-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  writeFileSync(join(tmp, 'log'), '');
  const env = { ...process.env };
  delete env.GITHUB_STEP_SUMMARY;
  const run = spawnSync(process.execPath, [join(root, 'scripts/gate.mjs'), 'wasi-pnpm-cargo-test', '--', process.execPath, join(root, 'scripts/wasi-pnpm-cargo-test.mjs'), 'verdict', dir, join(tmp, 'log'), '0'], { encoding: 'utf8', env });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /^wasi-pnpm-cargo-test: FAIL \d+ problem/m);
});

test('the workflow runs only for wasi-pnpm, holds no secret, has a time limit and stays off the publish path', () => {
  const on = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:\n'));
  assert.deepEqual([...on.matchAll(/^ {2}(\w+):$/gm)].map((m) => m[1]), ['pull_request']);
  assert.deepEqual([...on.matchAll(/^ {6}- (.+)$/gm)].map((m) => m[1]), [
    'packages/wasi-pnpm/recipe.yaml',
    'packages/wasi-pnpm/patches/**',
    'scripts/wasi-pnpm-cargo-test.sh',
    'scripts/wasi-pnpm-cargo-test.mjs',
    '.github/workflows/wasi-pnpm-cargo-test.yml',
  ]);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/m);
  assert.equal(workflow.match(/permissions:/g).length, 1);
  assert.doesNotMatch(workflow, /secrets|id-token|write|upload-artifact/);
  assert.match(workflow, /^ {4}runs-on: ubuntu-latest\n {4}timeout-minutes: \d+$/m);
  assert.match(workflow, /node scripts\/gate\.mjs wasi-pnpm-cargo-test -- bash scripts\/wasi-pnpm-cargo-test\.sh$/m);
  assert.doesNotMatch(ladder, /wasi-pnpm-cargo-test/);
  assert.ok(![...PUBLISH_PATH].some((path) => String(path).includes('wasi-pnpm-cargo-test')));
});
