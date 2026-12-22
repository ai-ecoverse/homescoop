import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const PINS = {
  'a version': /(?<![\w.])v?\d+(?:\.\d+)+|\bversion\w*\s*[:=]\s*['"`]?v?\d/i,
  'a source URL': /\b(?:https?|ftp):\/\//i,
  'a sha256': /\b[0-9a-f]{64}\b/i,
};

function buildJshPins(name, text) {
  return Object.entries(PINS).flatMap(([what, re]) => {
    const hit = re.exec(text);
    return hit ? [`packages/${name}/build.jsh names ${what} of its own (${hit[0]}): run build.sh, which reads recipe.yaml`] : [];
  });
}

test('no build.jsh names a version, source URL or sha256 of its own (#1950)', () => {
  const names = readdirSync(join(root, 'packages')).filter((name) => existsSync(join(root, 'packages', name, 'build.jsh')));
  assert.ok(names.includes('zlib'), 'packages/zlib/build.jsh is checked');
  assert.deepEqual(names.flatMap((name) => buildJshPins(name, readFileSync(join(root, 'packages', name, 'build.jsh'), 'utf8'))), []);
});

test('buildJshPins: the pins zlib had, a one-number version, and what a wrapper may say', () => {
  const zlib = [
    "const VERSION = '1.3.1';",
    "const SRC_URL = 'https://zlib.net/fossils/zlib-1.3.1.tar.gz';",
    "const SRC_SHA =\n  '9a93b2b7dfdac77ceba5a558a580e74667dd6fede4585b91eefb60f03b72df23';",
  ];
  assert.equal(buildJshPins('zlib', zlib.join('\n')).length, 3);
  for (const line of zlib) assert.notDeepEqual(buildJshPins('zlib', line), [], line);
  assert.equal(buildJshPins('less', "const version = '692';").length, 1);
  assert.equal(buildJshPins('less', 'const TARBALL = `${WORK}/less-v1.4.tar.gz`;').length, 1);
  assert.deepEqual(buildJshPins('zlib', "const r = spawnSync('bash', [join(here, 'build.sh')]);\nprocess.exit(r.status ?? 1);"), []);
});

test("zlib's build.jsh runs the build.sh next to it and exits with its status", () => {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-build-jsh-'));
  try {
    copyFileSync(join(root, 'packages/zlib/build.jsh'), join(dir, 'build.mjs'));
    for (const status of [0, 7]) {
      writeFileSync(join(dir, 'build.sh'), `echo "build.sh ran"\nexit ${status}\n`);
      const r = spawnSync(process.execPath, [join(dir, 'build.mjs')], { cwd: tmpdir(), encoding: 'utf8' });
      assert.equal(r.status, status, r.stderr);
      assert.equal(r.stdout, 'build.sh ran\n');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
