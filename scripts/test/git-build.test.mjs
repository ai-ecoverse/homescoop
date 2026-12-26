import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const build = readFileSync(join(root, 'packages/git/build.sh'), 'utf8');
const recipe = readFileSync(join(root, 'packages/git/recipe.yaml'), 'utf8');

test('git takes local time from TZ', () => {
  const env = build.indexOf('scripts/emscripten-6-env.sh');
  const local = build.indexOf('export HOMESCOOP_LOCAL_TIME=1');
  assert.match(build, /^export HOMESCOOP_MKTIME_GAP=1$/m);
  assert.ok(env > 0 && local > env, 'git/build.sh sets no local time after scripts/emscripten-6-env.sh');
  assert.ok(build.indexOf('homescoop_em_cli_ldflags)') > local, 'git/build.sh reads the link flags before it asks for local time');
});

test('git checks every wasm it stages for the current qsort and the stack first', () => {
  for (const check of ['musl-qsort', 'stack-first']) assert.match(build, new RegExp(`gate\\.mjs" ${check} -- node "\\$ROOT/scripts/${check}\\.mjs" "\\$HOMESCOOP_PKG"/package/bin/\\*\\.wasm "\\$LIBEXEC"/\\*\\.wasm`));
});

test('git stages no second git.wasm in libexec', () => {
  assert.doesNotMatch(build, /cp "\$SRC\/git\.wasm" "\$(?:LIBEXEC|PREFIX\/libexec)/);
});

test('the notices take the versions of curl, Mbed TLS and zlib from the pinned packages', () => {
  for (const [name, v] of [['curl \\/ libcurl', 'CURL_VER'], ['Mbed TLS', 'MBED_VER'], ['zlib', 'ZLIB_VER']]) {
    assert.match(build, new RegExp(`homescoop_notice "${name} \\$${v} `));
    assert.match(build, new RegExp(`^${v}="\\$\\(.*\\$PREFIX\\/`, 'm'));
  }
  const written = build.split('\n').filter((l) => /curl|mbed|zlib/i.test(l) && !/git-toolchain/.test(l)).flatMap((l) => l.match(/\b\d+[._]\d+[._]\d+\b/g) || []);
  assert.deepEqual(written, [], 'build.sh names a version of a linked library by hand');
  assert.match(recipe, /^ {4}- "@ai-ecoverse\/wasm-curl@\d+\.\d+\.\d+-\d+"$/m);
});
