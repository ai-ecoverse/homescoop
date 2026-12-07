import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const NAME = '(?:\\*\\*)?`[^`]+`(?:\\*\\*)?';
const LIST = `${NAME}(?:\\s*(?:/|,|and|or)\\s*${NAME})*`;
const CLAIMS = [
  new RegExp(`\\b(?:ships|includes|provides|adds)\\s+(${LIST})\\s+(?:as\\s+)?(?:shell\\s+)?(?:scripts?|commands?)\\b`, 'gi'),
  new RegExp(`(${LIST})\\s+(?:is\\s+a|are)\\s+commands?\\b(?!\\s+(?:of|from|in)\\b)`, 'gi'),
];

export function readmeClaimErrors(name, readme, commands) {
  const errors = [];
  const text = String(readme).replace(/\s+/g, ' ');
  for (const m of text.matchAll(/\bipk\s+install\b(?:\s+[^\s`]+)?/gi)) {
    errors.push(`${name}: README says "${m[0]}": ipk is SLICC 6; SLICC 7 installs with pnpm add -g (homescoop#2432)`);
  }
  for (const re of CLAIMS) {
    for (const m of text.matchAll(re)) {
      for (const [, cmd] of m[1].matchAll(/`([^`]+)`/g)) {
        if (!commands.has(cmd)) errors.push(`${name}: README says "${m[0]}", but package.json's slicc.commands has no ${cmd} (homescoop#2432)`);
      }
    }
  }
  return errors;
}

export function packageReadmes(base) {
  const out = [];
  for (const name of readdirSync(join(base, 'packages')).sort()) {
    const readme = join(base, 'packages', name, 'package', 'README.md');
    const manifest = join(base, 'packages', name, 'package', 'package.json');
    if (!existsSync(readme) || !existsSync(manifest)) continue;
    const commands = new Set(Object.keys(JSON.parse(readFileSync(manifest, 'utf8')).slicc?.commands ?? {}));
    out.push({ name, readme: readFileSync(readme, 'utf8'), commands });
  }
  return out;
}

test('no package README says ipk install or claims a command its slicc.commands lacks (#2432)', () => {
  const readmes = packageReadmes(root);
  assert.ok(readmes.length > 100, `only ${readmes.length} package READMEs found`);
  const errors = readmes.flatMap(({ name, readme, commands }) => readmeClaimErrors(name, readme, commands));
  assert.deepEqual(errors, []);
});

test('readmeClaimErrors: ipk install', () => {
  const none = new Set();
  assert.equal(readmeClaimErrors('wasi-zig-libc-src', 'version.\n\n    ipk install @ai-ecoverse/wasi-zig-libc-src\n', none).length, 1);
  assert.equal(readmeClaimErrors('wasi-zig', '  sources, in the optional package\n  (`ipk install @ai-ecoverse/wasi-zig-libc-src`).\n', none).length, 1);
  assert.equal(readmeClaimErrors('git', 'peers: `ipk\ninstall @ai-ecoverse/wasm-git` alone\n', none).length, 1);
  assert.deepEqual(readmeClaimErrors('wasi-zig', '(`pnpm add -g @ai-ecoverse/wasi-zig-libc-src`).\n', none), []);
  assert.deepEqual(readmeClaimErrors('emscripten-cache', 'warm in the user dir (survive `ipk` reinstall)\n', none), []);
});

test('readmeClaimErrors: claimed commands', () => {
  const bzip2 = new Set(['bzip2', 'bunzip2', 'bzcat', 'bzip2recover']);
  const old = '[bzip2](https://sourceware.org/bzip2/) 1.0.8 for slicc: `bzip2` / `bunzip2` /\n`bzcat` / `bzip2recover`, plus static `libbz2.a`. Also ships `bzgrep` / `bzdiff`\nshell scripts (need `wasm-bash` + grep/diff).\n';
  const errs = readmeClaimErrors('bzip2', old, bzip2);
  assert.equal(errs.length, 2);
  assert.match(errs[0], /no bzgrep/);
  assert.match(errs[1], /no bzdiff/);
  assert.deepEqual(readmeClaimErrors('bzip2', '`bzcat` / `bzip2recover`, plus static `libbz2.a`. `bzgrep` and `bzdiff`\naren\'t commands: pipe `bzcat` into `grep` instead.\n', bzip2), []);
  const xz = new Set(['xz', 'xzgrep', 'xzdiff', 'xzless']);
  assert.deepEqual(readmeClaimErrors('xz', '`xzless` is a command now. `xzgrep` and `xzdiff` are commands.\n', xz), []);
  assert.equal(readmeClaimErrors('xz', '`xzless` is a command now. `xzmore` is a command too.\n', xz).length, 1);
  assert.deepEqual(readmeClaimErrors('wasi-pnpm', '`git` is a command of `@ai-ecoverse/wasm-git`.\n', new Set(['pnpm'])), []);
  assert.equal(readmeClaimErrors('t', 'The package provides `foo`, `bar` and `baz` commands.\n', new Set(['foo'])).length, 2);
});
