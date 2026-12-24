#!/usr/bin/env node
import { appendFileSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = 'wasi-pnpm-cargo-test';

export function patchedCrates(patches) {
  const dirs = patches.flatMap((text) => [...text.matchAll(/^\+\+\+ b\/pnpm\/crates\/([^/\s]+)\//gm)].map((m) => m[1]));
  return [...new Set(dirs)].sort().map((dir) => `pnpm-${dir}`);
}

const WASM_ITEM = /#\[cfg\(target_family = "wasm"\)\]\s*(?:pub )?(?:mod \w+|use [^;]+);/g;

export function wasmOnly(lib) {
  const code = lib.replace(/^\s*\/\/.*$/gm, '').replace(/^#!\[.*\]$/gm, '');
  return code.match(WASM_ITEM) !== null && code.replace(WASM_ITEM, '').trim() === '';
}

function wasmOnlyCrates(patches, source) {
  return patchedCrates(patches).filter((crate) => wasmOnly(readFileSync(join(source, 'pnpm/crates', crate.replace(/^pnpm-/, ''), 'src/lib.rs'), 'utf8')));
}

export function patchTests(patches) {
  const names = new Set();
  for (const text of patches) {
    let inTests = false;
    for (const line of text.split('\n')) {
      const file = /^\+\+\+ b\/(\S+)/.exec(line);
      if (file) inTests = /\/tests(?:\/|\.rs$)/.test(file[1]);
      const fn = inTests && /^([+-])(?:async )?fn (\w+)\(\) \{/.exec(line);
      if (!fn) continue;
      if (fn[1] === '+') names.add(fn[2]);
      else names.delete(fn[2]);
    }
  }
  return [...names].sort();
}

export function parse(log) {
  const crates = new Map();
  const failed = [];
  for (const line of log.split('\n')) {
    const m = /^\s+([A-Z][A-Z-]*)\s+\[[^\]]*\]\s+(?:\(\s*\d+\/\d+\)\s+)?(\S+)\s+(\S+)$/.exec(line);
    if (!m) continue;
    const [, outcome, crate, test] = m;
    if (outcome === 'PASS' || outcome === 'LEAK') crates.set(crate, (crates.get(crate) ?? new Set()).add(test));
    else if (outcome !== 'SLOW') failed.push(`${crate} ${test}: ${outcome}`);
  }
  const summary = /^\s+Summary \[\s*([\d.]+)s\] (\d+) tests? run: (\d+) passed/m.exec(log);
  return { crates, failed: [...new Set(failed)], summary: summary && { seconds: Number(summary[1]), run: Number(summary[2]), passed: Number(summary[3]) } };
}

export function judge({ log, status, patches, untestable = [] }) {
  const { crates, failed, summary } = parse(log);
  const problems = [...failed];
  const passed = new Set([...crates.values()].flatMap((tests) => [...tests].map((name) => name.split('::').at(-1))));
  for (const crate of patchedCrates(patches)) if (!crates.get(crate)?.size && !untestable.includes(crate)) problems.push(`${crate}: no unit test passed`);
  for (const name of patchTests(patches)) if (!passed.has(name)) problems.push(`${name}: a patch adds this test and it did not pass`);
  if (!summary) problems.push('no test summary');
  else if (summary.passed !== summary.run) problems.push(`${summary.passed} of ${summary.run} tests passed`);
  if (status !== 0) problems.push(`cargo nextest exited ${status}`);
  return { crates, summary, problems };
}

function readPatches(dir) {
  return readdirSync(dir).filter((f) => f.endsWith('.patch')).sort().map((f) => readFileSync(join(dir, f), 'utf8'));
}

function main([command, dir, log, status, source]) {
  if (command === 'crates' && dir) {
    for (const crate of patchedCrates(readPatches(dir))) console.log(crate);
    return;
  }
  if (command !== 'verdict' || !dir || !log || !/^\d+$/.test(status ?? '')) {
    console.error('usage: wasi-pnpm-cargo-test.mjs crates <patches> | verdict <patches> <log> <nextest exit status> [<patched pnpm source>]');
    process.exit(2);
  }
  const patches = readPatches(dir);
  const untestable = source ? wasmOnlyCrates(patches, source) : [];
  const { crates, summary, problems } = judge({ log: readFileSync(log, 'utf8'), status: Number(status), patches, untestable });
  const rows = [...crates].map(([name, tests]) => `${name}: ${tests.size} passed`).concat(untestable.map((name) => `${name}: all its code is for wasm, so no unit test can run here`));
  const verdict = problems.length
    ? [...problems.map((p) => `::error::${GATE}: ${p}`), `${GATE}: FAIL ${problems.length} problem(s)`]
    : [`${GATE}: PASS ${summary.passed} tests in ${summary.seconds}s, the patches' own among them: ${patchTests(patches).join(', ')}`];
  for (const line of [...rows, ...verdict]) console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${[...rows, ...verdict].map((l) => `- ${l}`).join('\n')}\n`);
  if (problems.length) process.exitCode = 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
