#!/usr/bin/env node
import { appendFileSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = 'wasi-pnpm-cargo-test';

export function patchedCrates(patches) {
  const dirs = patches.flatMap((text) => [...text.matchAll(/^\+\+\+ b\/pnpm\/crates\/([^/\s]+)\//gm)].map((m) => m[1]));
  return [...new Set(dirs)].sort().map((dir) => `pnpm-${dir}`);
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
  const passed = new Set();
  const failed = [];
  let current = null;
  for (const line of log.split('\n')) {
    const running = /^\s+Running unittests \S+ \(\S*\/deps\/([\w-]+)-[0-9a-f]+\)/.exec(line);
    if (running) current = running[1];
    const test = /^test (\S+)(?: - should panic)? \.\.\. (ok|FAILED)$/.exec(line);
    if (test?.[2] === 'ok') passed.add(test[1].split('::').at(-1));
    else if (test) failed.push(`${current}: ${test[1]}`);
    const result = /^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored;.* finished in ([\d.]+)s$/.exec(line);
    if (!result) continue;
    const [p, f, i, s] = result.slice(1).map(Number);
    crates.set(current, { passed: p, failed: f, ignored: i, seconds: s });
    current = null;
  }
  return { crates, passed, failed };
}

export function judge({ log, status, patches }) {
  const { crates, passed, failed } = parse(log);
  const problems = failed.map((name) => `${name} failed`);
  for (const crate of patchedCrates(patches)) {
    const row = crates.get(crate.replaceAll('-', '_'));
    if (!row?.passed) problems.push(`${crate}: no unit test ran`);
  }
  for (const name of patchTests(patches)) if (!passed.has(name)) problems.push(`${name}: a patch adds this test and it did not pass`);
  if (status !== 0 && !failed.length) problems.push(`cargo test exited ${status}`);
  return { crates, problems };
}

function readPatches(dir) {
  return readdirSync(dir).filter((f) => f.endsWith('.patch')).sort().map((f) => readFileSync(join(dir, f), 'utf8'));
}

function main([command, dir, log, status]) {
  if (command === 'crates' && dir) {
    for (const crate of patchedCrates(readPatches(dir))) console.log(crate);
    return;
  }
  if (command !== 'verdict' || !dir || !log || !/^\d+$/.test(status ?? '')) {
    console.error('usage: wasi-pnpm-cargo-test.mjs crates <patches> | verdict <patches> <log> <cargo exit status>');
    process.exit(2);
  }
  const patches = readPatches(dir);
  const { crates, problems } = judge({ log: readFileSync(log, 'utf8'), status: Number(status), patches });
  const rows = [...crates].map(([name, r]) => `${name}: ${r.passed} passed, ${r.failed} failed, ${r.ignored} ignored in ${r.seconds}s`);
  const total = [...crates.values()].reduce((sum, r) => sum + r.passed, 0);
  const verdict = problems.length
    ? [...problems.map((p) => `::error::${GATE}: ${p}`), `${GATE}: FAIL ${problems.length} problem(s)`]
    : [`${GATE}: PASS ${total} tests, the patches' own among them: ${patchTests(patches).join(', ')}`];
  for (const line of [...rows, ...verdict]) console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${[...rows, ...verdict].map((l) => `- ${l}`).join('\n')}\n`);
  if (problems.length) process.exitCode = 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
