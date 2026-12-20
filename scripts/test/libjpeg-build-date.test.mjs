import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PKG = join(ROOT, 'packages/libjpeg-turbo');
const sh = readFileSync(join(PKG, 'build.sh'), 'utf8');
const recipe = readFileSync(join(PKG, 'recipe.yaml'), 'utf8');
const cert = readFileSync(join(PKG, 'cert/build-stamp.mjs'), 'utf8');
const epochJs = join(PKG, 'tarball-epoch.mjs');

function field(f) {
  return execFileSync('node', [join(ROOT, 'scripts/read-recipe.mjs'), 'libjpeg-turbo', '--field', f], { encoding: 'utf8' }).trim();
}

function buildDate(epoch, tz) {
  const line = sh.split('\n').find((l) => l.startsWith('JPEG_BUILD_DATE='));
  assert.ok(line, 'build.sh sets JPEG_BUILD_DATE');
  return execFileSync('bash', ['-c', `set -euo pipefail; SOURCE_DATE_EPOCH="$1"; ${line}; printf %s "$JPEG_BUILD_DATE"`, 'x', epoch], {
    env: { ...process.env, TZ: tz },
    encoding: 'utf8',
  });
}

function ustarFile(name, body, mtime, type = '0') {
  const buf = Buffer.alloc(512);
  Buffer.from(name).copy(buf, 0);
  buf.write(type === '5' ? '0000755\0' : '0000644\0', 100, 8, 'utf8');
  buf.write('0000000\0', 108, 8, 'utf8');
  buf.write('0000000\0', 116, 8, 'utf8');
  const size = Buffer.byteLength(body);
  buf.write(size.toString(8).padStart(11, '0') + '\0', 124, 12, 'utf8');
  buf.write(mtime.toString(8).padStart(11, '0') + '\0', 136, 12, 'utf8');
  buf[156] = type.charCodeAt(0);
  buf.write('ustar\0', 257, 6, 'utf8');
  buf.write('00', 263, 2, 'utf8');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : buf[i];
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8');
  const pad = (512 - (size % 512)) % 512;
  return Buffer.concat([buf, Buffer.from(body), Buffer.alloc(pad)]);
}

function tgz(entries) {
  return gzipSync(Buffer.concat([...entries.map((e) => ustarFile(...e)), Buffer.alloc(1024)]));
}

test('the recipe does not pin source.epoch', () => {
  assert.doesNotMatch(recipe, /^\s*epoch:/m);
  assert.equal(field('source.epoch'), '');
});

test('the build stamp is the tarball newest mtime in UTC', () => {
  for (const tz of ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    assert.equal(buildDate('1793032299', tz), '20261026', tz);
  }
  assert.equal(buildDate('1756257067', 'Pacific/Kiritimati'), '20250827');
  assert.throws(() => buildDate('', 'UTC'));
});

test('tarball-epoch.mjs returns the newest regular-file mtime', () => {
  const dir = mkdtempSync(join(tmpdir(), 'homescoop-libjpeg-epoch-'));
  try {
    const path = join(dir, 'sample.tar.gz');
    writeFileSync(path, tgz([['old.txt', 'a\n', 1000], ['new.txt', 'b\n', 1793032299]]));
    const got = execFileSync(process.execPath, [epochJs, path], { encoding: 'utf8' }).trim();
    assert.equal(got, '1793032299');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('build.sh derives SOURCE_DATE_EPOCH from the fetched tarball after the sha256 check', () => {
  const fetchAt = sh.indexOf('homescoop_fetch');
  const epochAt = sh.indexOf('tarball-epoch.mjs');
  assert.ok(fetchAt >= 0, 'build.sh calls homescoop_fetch');
  assert.ok(epochAt > fetchAt, 'tarball-epoch runs after homescoop_fetch');
  assert.match(sh, /export SOURCE_DATE_EPOCH/);
  assert.match(sh, /-DBUILD="\$JPEG_BUILD_DATE"/);
  assert.match(sh, /\(build \$JPEG_BUILD_DATE\)/);
  assert.doesNotMatch(sh, /source\.epoch/);
  assert.equal(field('reproducible'), 'true');
});

test('the cert compares stamps to the source tarball newest mtime, not a recipe epoch', () => {
  assert.match(cert, /tarball-epoch\.mjs/);
  assert.doesNotMatch(cert, /source\.epoch/);
  assert.match(cert, /source\.sha256/);
});

test('NEGATIVE: the cert, run offline on a source fixture named from the recipe, fails every stamp but the newest mtime in UTC', () => {
  const version = field('version');
  const sha = field('source.sha256');
  const url = field('source.url').replaceAll('{{version}}', version);
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(recipe.split(sha).length, 2, 'recipe.yaml names source.sha256 once');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'homescoop-libjpeg-cert-')));
  try {
    const newest = Date.UTC(2031, 0, 15, 22, 0, 0) / 1000;
    const older = Date.UTC(2030, 5, 30, 12, 0, 0) / 1000;
    const top = `libjpeg-turbo-${version}`;
    const src = tgz([
      [`${top}/`, '', newest + 86400, '5'],
      [`${top}/CMakeLists.txt`, 'project(libjpeg-turbo)\n', older],
      [`${top}/src/jversion.h.in`, '#define BUILD "@BUILD@"\n', newest],
      [`${top}/README.md`, 'libjpeg-turbo\n', older],
    ]);
    const srcPath = join(dir, `${top}.tar.gz`);
    writeFileSync(srcPath, src);
    const epoch = execFileSync(process.execPath, [epochJs, srcPath], { encoding: 'utf8' }).trim();
    assert.equal(epoch, String(newest), 'newest regular file, not the directory');
    const built = buildDate(epoch, 'Pacific/Kiritimati');
    assert.equal(built, '20310115');

    const pkg = join(dir, 'packages/libjpeg-turbo');
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    cpSync(join(ROOT, 'scripts/read-recipe.mjs'), join(dir, 'scripts/read-recipe.mjs'));
    cpSync(join(PKG, 'cert'), join(pkg, 'cert'), { recursive: true });
    cpSync(epochJs, join(pkg, 'tarball-epoch.mjs'));
    writeFileSync(join(pkg, 'recipe.yaml'), recipe.replace(sha, createHash('sha256').update(src).digest('hex')));
    const bin = join(dir, 'bin');
    const log = join(dir, 'curl.log');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'curl'),
      [
        '#!/usr/bin/env node',
        "const fs = process.getBuiltinModule('node:fs');",
        'const a = process.argv.slice(2);',
        "fs.appendFileSync(process.env.FAKE_CURL_LOG, a[a.length - 1] + '\\n');",
        "fs.copyFileSync(process.env.FAKE_CURL_SRC, a[a.indexOf('-o') + 1]);",
        '',
      ].join('\n'),
    );
    chmodSync(join(bin, 'curl'), 0o755);
    mkdirSync(join(dir, 'tmp'));
    const env = {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      TMPDIR: join(dir, 'tmp'),
      FAKE_CURL_LOG: log,
      FAKE_CURL_SRC: srcPath,
    };
    const lib = (stamp) => `!<arch>\nlibjpeg-turbo version ${version}${stamp ? ` (build ${stamp})` : ''}\n`;
    const cert = (name, jpeg, turbo) => {
      const tarball = join(dir, `${name}.tgz`);
      writeFileSync(tarball, tgz([['package/lib/libjpeg.a', lib(jpeg), newest], ['package/lib/libturbojpeg.a', lib(turbo), newest]]));
      return spawnSync(process.execPath, [join(pkg, 'cert/build-stamp.mjs'), '--tarball', tarball], { encoding: 'utf8', env });
    };

    const ok = cert('built', built, built);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, new RegExp(`^libjpeg-build-stamp: PASS both archives carry build ${built} from source tarball epoch ${epoch}$`, 'm'));
    for (const [name, jpeg, turbo, why] of [
      ['previous-source', '20300630', '20300630', /libjpeg\.a: build stamp must match source tarball newest mtime/],
      ['local-time', '20310116', '20310116', /libjpeg\.a: build stamp must match source tarball newest mtime/],
      ['mixed', built, '20300630', /libturbojpeg\.a: build stamp must match source tarball newest mtime/],
      ['unstamped', built, '', /libturbojpeg\.a: embedded build stamp exists/],
    ]) {
      const r = cert(name, jpeg, turbo);
      assert.notEqual(r.status, 0, `${name}: the cert must fail`);
      assert.match(r.stderr, why, name);
      assert.doesNotMatch(r.stdout, /PASS/, name);
    }
    assert.equal(readFileSync(log, 'utf8'), `${url}\n`, 'one fetch, of the recipe URL, served by the stub');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
