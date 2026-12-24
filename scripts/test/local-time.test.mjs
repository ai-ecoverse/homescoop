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
    const old = flags({ HOMESCOOP_LOCAL_TIME: '1' });
    assert.notEqual(old.status, 0, 'the 4.0.23 tree has another _gmtime_js');
    assert.match(old.stderr, /HOMESCOOP_LOCAL_TIME needs scripts\/emscripten-6-env\.sh/);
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
