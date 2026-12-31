import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('HOMESCOOP_LOCAL_TIME links em6/slicc_tz.c, only where it is set, and only with the emscripten 6 tree', () => {
  const dir = mkdtempSync(join(tmpdir(), 'local-time-'));
  try {
    writeFileSync(join(dir, 'emcc'), '#!/usr/bin/env bash\necho "$*" >>"$WORK/compiled"\nwhile (($#)); do [[ "$1" != -o ]] || out="$2"; shift; done\necho o >"$out"\n');
    writeFileSync(join(dir, 'emar'), '#!/usr/bin/env bash\necho a >"$2"\n');
    for (const tool of ['emcc', 'emar']) chmodSync(join(dir, tool), 0o755);
    const flags = (extra) =>
      spawnSync('bash', ['-c', 'set -euo pipefail; source "$HOMESCOOP_ROOT/scripts/build-common.sh"; homescoop_em_cli_ldflags'], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HOMESCOOP_ROOT: root, HOMESCOOP_WORK: dir, WORK: dir, PREFIX: join(dir, 'prefix'), HOMESCOOP_EMSCRIPTEN_6: '', HOMESCOOP_LOCAL_TIME: '', EM_CACHE: '', ...extra },
      });
    const plain = flags({ HOMESCOOP_EMSCRIPTEN_6: '1' });
    assert.equal(plain.status, 0, plain.stderr);
    assert.doesNotMatch(plain.stdout, /slicc_tz/);
    assert.doesNotMatch(readFileSync(join(dir, 'compiled'), 'utf8'), /slicc_tz/);
    const local = flags({ HOMESCOOP_EMSCRIPTEN_6: '1', HOMESCOOP_LOCAL_TIME: '1' });
    assert.equal(local.status, 0, local.stderr);
    const [archive] = local.stdout.match(/ \S+\/slicc-tz-[0-9a-f]{16}\/libslicc_tz\.a(?= )/) ?? [];
    assert.ok(archive, local.stdout);
    assert.equal(local.stdout.replace(archive, ''), plain.stdout);
    assert.match(readFileSync(join(dir, 'compiled'), 'utf8'), /shims\/slicc\/em6\/slicc_tz\.c -o [\s\S]*shims\/slicc\/em6\/slicc_timegm\.c -o /);
    assert.doesNotMatch(readFileSync(join(dir, 'compiled'), 'utf8'), /SLICC_TZ_GAP/);
    const gap = flags({ HOMESCOOP_EMSCRIPTEN_6: '1', HOMESCOOP_LOCAL_TIME: '1', HOMESCOOP_MKTIME_GAP: '1' });
    assert.equal(gap.status, 0, gap.stderr);
    const [other] = gap.stdout.match(/ \S+\/slicc-tz-[0-9a-f]{16}\/libslicc_tz\.a(?= )/) ?? [];
    assert.ok(other && other !== archive, 'HOMESCOOP_MKTIME_GAP has an archive of its own');
    assert.match(readFileSync(join(dir, 'compiled'), 'utf8'), /-DSLICC_TZ_GAP -c \S+\/slicc_tz\.c /);
    const glibc = flags({ HOMESCOOP_EMSCRIPTEN_6: '1', HOMESCOOP_LOCAL_TIME: '1', HOMESCOOP_MKTIME_GAP: '2' });
    assert.equal(glibc.status, 0, glibc.stderr);
    assert.match(readFileSync(join(dir, 'compiled'), 'utf8'), /-DSLICC_TZ_GAP=2 -c \S+\/slicc_tz\.c /);
    assert.notEqual(flags({ HOMESCOOP_EMSCRIPTEN_6: '1', HOMESCOOP_LOCAL_TIME: '1', HOMESCOOP_MKTIME_GAP: '3' }).status, 0);
    const old = flags({ HOMESCOOP_LOCAL_TIME: '1' });
    assert.notEqual(old.status, 0, 'the 4.0.23 tree has another _gmtime_js');
    assert.match(old.stderr, /HOMESCOOP_LOCAL_TIME needs scripts\/emscripten-6-env\.sh/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HOMESCOOP_SPAWN_SIGDEF, HOMESCOOP_ABSTRACT_SOCKETS and HOMESCOOP_MKTIME_GAP reach the compiler only where they are set', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spawn-sigdef-'));
  try {
    writeFileSync(join(dir, 'emcc'), '#!/usr/bin/env bash\necho "$*" >>"$WORK/compiled"\nwhile (($#)); do [[ "$1" != -o ]] || out="$2"; shift; done\necho o >"$out"\n');
    writeFileSync(join(dir, 'emar'), '#!/usr/bin/env bash\necho a >"$2"\n');
    for (const tool of ['emcc', 'emar']) chmodSync(join(dir, tool), 0o755);
    const compiled = (extra) => {
      rmSync(join(dir, 'compiled'), { force: true });
      const r = spawnSync('bash', ['-c', 'set -euo pipefail; source "$HOMESCOOP_ROOT/scripts/build-common.sh"; homescoop_slicc_archive "$WORK/lib.a" "$PROFILE"'], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HOMESCOOP_ROOT: root, HOMESCOOP_WORK: dir, WORK: dir, PREFIX: join(dir, 'prefix'), HOMESCOOP_EMSCRIPTEN_6: '1', HOMESCOOP_SPAWN_SIGDEF: '', HOMESCOOP_ABSTRACT_SOCKETS: '', PROFILE: 'net', EM_CACHE: '', ...extra },
      });
      assert.equal(r.status, 0, r.stderr);
      return readFileSync(join(dir, 'compiled'), 'utf8').trim().split('\n');
    };
    const plain = compiled({});
    for (const [name, file] of [['SPAWN_SIGDEF', 'slicc_spawn'], ['ABSTRACT_SOCKETS', 'slicc_socket']]) {
      const set = compiled({ [`HOMESCOOP_${name}`]: '1' });
      assert.deepEqual(set.filter((line) => line.includes(`-DSLICC_${name}`)).map((line) => /(\w+)\.c /.exec(line)[1]), [file]);
      assert.deepEqual(set.map((line) => line.replace(`-DSLICC_${name} `, '')), plain);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('coreutils links the shared slicc_tz.c, and diffutils asks for it before it links', () => {
  const build = (name) => readFileSync(join(root, 'packages', name, 'build.sh'), 'utf8');
  const coreutils = build('coreutils');
  const shims = coreutils.indexOf('export HOMESCOOP_GNU_CLI_SHIMS="$ROOT/shims/slicc/em6/slicc_tz.c"');
  assert.ok(shims > 0 && shims < coreutils.indexOf('source "$ROOT/scripts/build-gnu-cli.sh"'));
  assert.match(readFileSync(join(root, 'scripts/build-gnu-cli.sh'), 'utf8'), /for c in "\$HOMESCOOP_PKG"\/slicc_\*\.c \$\{HOMESCOOP_GNU_CLI_SHIMS:-\}; do/);
  const diffutils = build('diffutils');
  const env = diffutils.indexOf('source "$ROOT/scripts/emscripten-6-env.sh"');
  const local = diffutils.indexOf('export HOMESCOOP_LOCAL_TIME=1');
  assert.ok(env > 0 && env < local && local < diffutils.indexOf('homescoop_em_cli_ldflags'));
});
