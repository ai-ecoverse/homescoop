import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const index = process.argv.indexOf('--tarball');
assert.ok(index >= 0 && process.argv[index + 1], 'usage: broken-archives.mjs --tarball <package.tgz>');
const tarball = resolve(process.argv[index + 1]);

const FDCT = ['jfdctint-8.c.o', '-DBREAK_FDCT'];
const IDCT = ['jidctint-8.c.o', '-DBREAK_IDCT=8'];
const IDCT12 = ['jidctint-12.c.o', '-DBREAK_IDCT=12'];
const NEGATIVES = [
  { name: 'encoder-transposes-dct', members: [FDCT], expect: 'FAIL baseline: 4:4:4 pixels within 4 of the source' },
  { name: 'decoder-transposes-dct', members: [IDCT], expect: 'FAIL baseline: 4:4:4 pixels within 4 of the source' },
  { name: 'both-transpose-dct', members: [FDCT, IDCT, IDCT12], expect: 'independent decoder: baseline.jpg holds the source pixels within 4' },
  { name: 'no-progressive', members: [['jdphuff.c.o', '-DBREAK_PROGRESSIVE']], expect: 'FAIL progressive: decode: Requested feature was omitted at compile time' },
  { name: 'silent-eof', members: [['jdatasrc.c.o', '-DBREAK_EOF=1']], expect: 'FAIL malformed: a file cut in its scan is reported as a premature end' },
  { name: 'crash-at-eof', members: [['jdatasrc.c.o', '-DBREAK_EOF=2']], expect: '/probe\\.c exited \\d+:[^]*malformed: a file cut before its scan\\n +at /' },
  { name: 'archive-of-3.1.2-4', archive: '@ai-ecoverse/wasm-libjpeg-turbo@3.1.2-4', expect: 'FAIL 12-bit output: samples / 16 within 4 of the source' },
];

const REPLACE = `
eval "$(bash scripts/install-emsdk.sh)"
emar t "$1/lib/libjpeg.a" | grep -xF "$4" || { echo "lib/libjpeg.a has no $4 to replace" >&2; exit 1; }
emcc -O2 -c packages/libjpeg-turbo/cert/broken.c -I"$1/include" "$3" -o "$2"
emar r "$1/lib/libjpeg.a" "$2"
`;

const work = mkdtempSync(join(tmpdir(), 'libjpeg-turbo-broken-'));
const sh = (cmd, argv, o = {}) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'inherit'], ...o }).toString();
const unpack = (tgz, dir) => {
  mkdirSync(dir, { recursive: true });
  sh('tar', ['xzf', tgz, '-C', dir]);
  return join(dir, 'package');
};

function breakArchive({ name, members = [], archive }, good) {
  const dir = join(work, name);
  mkdirSync(dir);
  cpSync(good, join(dir, 'package'), { recursive: true });
  const lib = join(dir, 'package/lib/libjpeg.a');
  if (archive) {
    const tgz = sh('npm', ['pack', '--silent', '--pack-destination', dir, archive]).trim().split('\n').pop();
    copyFileSync(join(unpack(join(dir, tgz), join(dir, 'old')), 'lib/libjpeg.a'), lib);
  }
  for (const [member, define] of members) {
    sh('bash', ['-euc', REPLACE, 'replace', join(dir, 'package'), join(dir, member), define, member], { cwd: root });
  }
  copyFileSync(lib, join(dir, 'package/lib/libturbojpeg.a'));
  const tgz = join(work, `${name}.tgz`);
  sh('tar', ['czf', tgz, '-C', dir, 'package']);
  return tgz;
}

try {
  const good = unpack(tarball, join(work, 'good'));
  const failed = [];
  for (const negative of NEGATIVES) {
    console.log(`== NEGATIVE ${negative.name}`);
    const r = spawnSync(process.execPath, [join(root, 'scripts/em-lib-cert.mjs'), 'libjpeg-turbo', '--tarball', breakArchive(negative, good), '--expect', negative.expect], { cwd: root, stdio: 'inherit' });
    if (r.status !== 0) failed.push(negative.name);
  }
  assert.deepEqual(failed, [], 'every broken archive fails the row it breaks');
  console.log(`libjpeg-broken-archives: PASS ${NEGATIVES.length} broken archives each fail the row they break`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
