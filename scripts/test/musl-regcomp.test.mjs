import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(scripts, 'musl-regcomp.sh');
const CURRENT = Buffer.from('42808480808080c03e', 'hex');
const OLD = Buffer.from('42808480808080e807', 'hex');

function unpatched() {
  const lines = [];
  let at = 0;
  for (const l of readFileSync(join(scripts, 'musl-patches/regcomp.patch'), 'utf8').split('\n').slice(2)) {
    const hunk = /^@@ -(\d+),\d+ \+\d+,\d+ @@/.exec(l);
    if (hunk) {
      while (lines.length < Number(hunk[1]) - 1) lines.push(`filler ${lines.length + 1}`);
      at++;
    } else if (l.startsWith(' ') || l.startsWith('-')) {
      lines.push(l.slice(1));
    }
  }
  assert.ok(at > 1, 'regcomp.patch has hunks');
  return `${lines.join('\n')}\n`;
}

function withTree(fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'musl-regcomp-')));
  try {
    const em = join(dir, 'em');
    const regex = join(em, 'system/lib/libc/musl/src/regex');
    mkdirSync(regex, { recursive: true });
    writeFileSync(join(regex, 'regcomp.c'), unpatched());
    writeFileSync(join(regex, 'tre.h'), 'tre\n');
    writeFileSync(join(em, 'emcc'), `#!/usr/bin/env bash
printf '%s\\n' "$@" >"${dir}/args"
while (($#)); do
  case "$1" in
    -c) src="$2"; shift ;;
    -o) out="$2"; shift ;;
  esac
  shift
done
cp "$src" "$out"
`);
    chmodSync(join(em, 'emcc'), 0o755);
    const run = (...args) => spawnSync('bash', [script, ...args], { encoding: 'utf8', cwd: dir, env: { ...process.env, PATH: `${em}:${process.env.PATH}` } });
    fn({ dir, em, regex, run });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("build compiles the patched regcomp.c with the flags and include order of Emscripten's libc", () => {
  withTree(({ dir, em, regex, run }) => {
    const before = readFileSync(join(regex, 'regcomp.c'), 'utf8');
    const r = run('build', 'out/regcomp.o');
    assert.equal(r.status, 0, r.stderr);
    const built = readFileSync(join(dir, 'out/regcomp.o'), 'utf8');
    assert.match(built, /const int input_limit = 1024000;/);
    assert.notEqual(built, before);
    assert.equal(readFileSync(join(regex, 'regcomp.c'), 'utf8'), before, 'the installed Emscripten is left alone');
    const lib = join(em, 'system/lib');
    assert.deepEqual(readFileSync(join(dir, 'args'), 'utf8').trim().split('\n'), [
      '-Os', '-fno-inline-functions', '-fno-builtin', '-std=c99', '-D_XOPEN_SOURCE=700',
      ...['libc/musl/src/internal', 'libc/musl/src/include', 'libc/musl/include', 'libc', 'pthread'].map((d) => `-I${lib}/${d}`),
      '-c', 'regcomp.c', '-o', join(dir, 'out/regcomp.o'),
    ]);
  });
});

test('build stops, and leaves no object, when the patch does not apply cleanly', () => {
  withTree(({ dir, regex, run }) => {
    const file = join(regex, 'regcomp.c');
    const original = readFileSync(file, 'utf8');
    assert.equal(run('build', 'regcomp.o').status, 0);
    const patched = readFileSync(join(dir, 'regcomp.o'), 'utf8');
    for (const [what, text] of [['already patched', patched], ['a context line differs', original.replace('  /* Parse context. */', '  /* Parse  context. */')]]) {
      assert.notEqual(text, original, what);
      writeFileSync(file, text);
      const r = run('build', 'regcomp.o');
      assert.equal(r.status, 1, `${what}: ${r.stderr}`);
      assert.match(r.stderr, /musl-regcomp: regcomp\.patch does not apply to /, what);
      assert.ok(!existsSync(join(dir, 'regcomp.o')), `${what}: no stale object`);
    }
  });
});

test("check wants musl's current regcomp once and Emscripten's own copy not at all", () => {
  withTree(({ dir, run }) => {
    const gap = Buffer.from([0, 0x42, 0x80]);
    for (const [parts, status, line] of [
      [[gap, CURRENT, gap], 0, /^musl-regcomp: PASS .*current regcomp 1 time.*libc regcomp 0 time/],
      [[gap, OLD, gap], 1, /^musl-regcomp: FAIL .*current regcomp 0 time.*libc regcomp 1 time/],
      [[CURRENT, gap, OLD], 1, /^musl-regcomp: FAIL .*current regcomp 1 time.*libc regcomp 1 time/],
      [[CURRENT, gap, CURRENT], 1, /^musl-regcomp: FAIL .*current regcomp 2 time/],
      [[gap], 1, /^musl-regcomp: FAIL .*current regcomp 0 time.*libc regcomp 0 time/],
    ]) {
      writeFileSync(join(dir, 'a.wasm'), Buffer.concat(parts));
      const r = run('check', 'a.wasm');
      assert.equal(r.status, status, r.stdout + r.stderr);
      assert.match(status ? r.stderr : r.stdout, line);
    }
    assert.notEqual(run('check', 'missing.wasm').status, 0);
  });
});

test('anything but build <out.o> or check <linked.wasm> prints the usage', () => {
  withTree(({ run }) => {
    for (const args of [[], ['build'], ['check'], ['build', ''], ['link', 'x'], ['build', 'a', 'b']]) {
      const r = run(...args);
      assert.equal(r.status, 2, args.join(' '));
      assert.match(r.stderr, /^usage: musl-regcomp\.sh build <out\.o> \| check <linked\.wasm>/);
    }
  });
});
