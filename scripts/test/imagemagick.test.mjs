import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const im = join(root, 'packages/imagemagick');
const heif = join(root, 'packages/imagemagick-heif');
const relink = join(root, 'packages/imagemagick-relink');
const read = (...p) => readFileSync(join(...p), 'utf8');
const added = (patch) => patch.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).join('\n');

test('the imagemagick patch set: read-own-errors.patch and path-policy-keep-errno.patch stay, mogrify-format-over-existing.patch stays gone', () => {
  assert.equal(existsSync(join(im, 'mogrify-format-over-existing.patch')), false);
  const patches = readdirSync(im).filter((f) => f.endsWith('.patch')).sort();
  assert.deepEqual(patches, [
    'jp2-tile-large.patch',
    'mogrify-inplace-keep-mode-owner.patch',
    'mogrify-per-file-status.patch',
    'path-policy-keep-errno.patch',
    'read-own-errors.patch',
    'timer-monotonic-emscripten.patch',
    'webp-check-size-before-open.patch',
    'write-temp-then-rename.patch',
  ]);
});

test('mogrify-inplace-keep-mode-owner.patch replaces the target through HomescoopReplaceFile and keeps -define preserve-timestamp on its copy path', () => {
  const p = read(im, 'mogrify-inplace-keep-mode-owner.patch');
  assert.match(p, /^\+                if \(\(\(backup_mode < 0\) \?\n\+                     rename_utf8\(backup_filename,image->filename\) :\n\+                     HomescoopReplaceFile\(backup_filename,image->filename,\n\+                       &backup_status,backup_mode\)\) != 0\)$/m);
  assert.match(p, /^\+                else\n\+                  if \(\(backup_mode > 0\) && \(preserve_timestamp != MagickFalse\)\)\n\+                    \(void\) set_file_timestamp\(image->filename,&properties\);$/m);
  assert.doesNotMatch(added(p), /\/\*|\/\//);
});

test('read-own-errors.patch reads through ReadOneImage with its own exception once an error is pending (homescoop#2218)', () => {
  const p = read(im, 'read-own-errors.patch');
  assert.match(p, /^--- a\/MagickCore\/constitute\.c$/m);
  assert.match(p, /^-static Image \*ReadImageInternal\(const ImageInfo \*image_info,$/m);
  assert.match(p, /^\+static Image \*ReadOneImage\(const ImageInfo \*image_info,$/m);
  assert.match(p, /^\+  if \(exception->severity < ErrorException\)\n\+    return\(ReadOneImage\(image_info,postprocess,exception\)\);$/m);
  assert.match(p, /^\+  read_exception=AcquireExceptionInfo\(\);\n\+  image=ReadOneImage\(image_info,postprocess,read_exception\);\n\+  InheritException\(exception,read_exception\);$/m);
  assert.doesNotMatch(added(p), /\/\*|\/\//);
});

test('path-policy-keep-errno.patch restores errno around the realpath calls (homescoop#2217)', () => {
  const p = read(im, 'path-policy-keep-errno.patch');
  assert.match(p, /^--- a\/MagickCore\/policy\.c$/m);
  assert.match(p, /^\+      saved_errno=errno;\n {7}paths_provisioned=MagickTrue;$/m);
  assert.match(p, /^ {7}canonical_path=realpath_utf8\(pattern\);\n\+      errno=saved_errno;$/m);
  assert.doesNotMatch(added(p), /\/\*|\/\//);
});

test('write-temp-then-rename.patch keeps or drops the temporary file on the write\'s own errors (homescoop#2219)', () => {
  const p = read(im, 'write-temp-then-rename.patch');
  assert.match(p, /^\+  ExceptionInfo\n\+    \*write_exception;\n\+\n\+  ExceptionType\n\+    write_severity;$/m);
  assert.match(p, /^\+  write_exception=exception;\n\+  if \(\(\*atomic_tmp != '\\0'\) && \(exception->severity >= ErrorException\)\)\n\+    write_exception=AcquireExceptionInfo\(\);$/m);
  assert.match(p, /^-    status&=\(MagickStatusType\) WriteImage\(write_info,p,exception\);\n\+    status&=\(MagickStatusType\) WriteImage\(write_info,p,write_exception\);$/m);
  assert.match(p, /^ {3}write_info=DestroyImageInfo\(write_info\);\n\+  write_severity=write_exception->severity;\n\+  if \(write_exception != exception\)\n\+ {4}\{\n\+ {6}InheritException\(exception,write_exception\);\n\+ {6}write_exception=DestroyExceptionInfo\(write_exception\);\n\+ {4}\}$/m);
  assert.match(p, /^\+      if \(\(status != 0\) && \(write_severity < ErrorException\)\)$/m);
  assert.doesNotMatch(p, /exception->severity < ErrorException/);
  assert.doesNotMatch(added(p).split('\n').filter((l) => /write_(exception|severity)/.test(l)).join('\n'), /\/\*|\/\//);
});

test('both policies have a named entry for -list policy (homescoop#2217)', () => {
  assert.match(read(im, 'policy-tab.xml'), /<policy domain="coder" name="mpc" rights="none" pattern="\{MPC,CACHE\}"\/>/);
  assert.doesNotMatch(read(im, 'policy-tab.xml'), /<policy (?![^>]*name=)[^>]*\/>/);
  for (const dir of [im, heif]) {
    const sh = read(dir, 'build.sh');
    assert.ok(sh.includes(`perl -i -pe 's{<policy domain="Undefined" rights="none"/>}{<policy domain="Undefined" name="open" rights="none"/>}' "$CFG_OPEN/policy.xml"`), `${dir}/build.sh names the open entry`);
    assert.ok(sh.includes(`if ! grep -q '<policy domain="Undefined" name="open" rights="none"/>' "$CFG_OPEN/policy.xml"; then`), `${dir}/build.sh fails without it`);
  }
});

test('read-errors.mjs, multi-input-write.mjs, composite.mjs, fonts.mjs, delegates.mjs, links.mjs and libraries.mjs run for both runtime packages', () => {
  for (const spec of ['read-errors.mjs', 'multi-input-write.mjs', 'composite.mjs', 'fonts.mjs', 'delegates.mjs', 'links.mjs', 'libraries.mjs']) {
    assert.ok(existsSync(join(im, 'cert', spec)));
    assert.equal(read(heif, 'cert', spec), `export { default } from '../../imagemagick/cert/${spec}';\n`);
  }
});

test('imagemagick and imagemagick-heif certs read recipe.yaml for magick -version; the three recipes agree on the upstream release and the package version', () => {
  for (const dir of [im, heif]) {
    const text = read(dir, 'cert/checklist.mjs');
    assert.match(text, /recipe\.yaml/);
    assert.doesNotMatch(text, /\b7\\?\.\d+\\?\.\d+-\d/);
  }
  const recipes = [im, heif, relink].map((dir) => {
    const yaml = read(dir, 'recipe.yaml');
    const pkg = JSON.parse(read(dir, 'package/package.json'));
    const source = /^source:\n  url: "([^"]+)"\n  sha256: "([0-9a-f]{64})"$/m.exec(yaml);
    assert.ok(source, `${dir.slice(root.length + 1)}/recipe.yaml has a source url and sha256`);
    return { dir: dir.slice(root.length + 1), version: /^version: "([^"]+)"$/m.exec(yaml)[1], url: source[1], sha256: source[2], pkg: pkg.version, upstream: pkg.homescoop.upstream };
  });
  const [first] = recipes;
  assert.match(first.version, /^7\.\d+\.\d+-\d+$/);
  for (const r of recipes) {
    assert.deepEqual([r.version, r.url, r.sha256, r.pkg], [first.version, first.url, first.sha256, first.pkg], `${r.dir} agrees with packages/imagemagick`);
    assert.equal(r.upstream, r.version, `${r.dir}/package/package.json homescoop.upstream is the recipe version`);
    assert.ok(r.pkg.startsWith(`${r.version}-`) && /^\d+$/.test(r.pkg.slice(r.version.length + 1)), `${r.dir}/package/package.json version ${r.pkg} is ${r.version}-N`);
  }
});

test('both ImageMagick recipes link the OpenJPEG with the fixes no release has', () => {
  for (const dir of [im, heif]) {
    assert.match(read(dir, 'recipe.yaml'), /@ai-ecoverse\/wasm-openjpeg@2\.5\.4-3/);
  }
});

test('both build.sh set every file under etc/ to 0644 once it is staged (homescoop#2515)', () => {
  const line = 'find "$HOMESCOOP_PKG/package/etc" -type f -exec chmod 0644 {} +';
  for (const dir of [im, heif]) {
    const sh = read(dir, 'build.sh');
    const at = sh.indexOf(line);
    assert.ok(at > 0, `${dir}/build.sh sets etc/ to 0644`);
    for (const step of ['cp "$SRC/config/policy-open.xml" "$CFG_OPEN/policy.xml"', 'cp "$GSFONTS_SRC/README" "$FONTS/README"', 'type-slicc.xml" "$d/type.xml"', '"$d/configure.xml"']) {
      assert.ok(sh.lastIndexOf(step) > 0 && sh.lastIndexOf(step) < at, `${dir}/build.sh: ${step} comes before the chmod`);
    }
  }
});

test('wasm-check.mjs fails a tarball with a file under etc/ that is not 0644 (homescoop#2515)', () => {
  const work = mkdtempSync(join(tmpdir(), 'im-modes-'));
  try {
    const cfg = join(work, 'package/etc/ImageMagick-7');
    mkdirSync(cfg, { recursive: true });
    writeFileSync(join(cfg, 'policy-open.xml'), '<policymap/>\n');
    writeFileSync(join(cfg, 'colors.xml'), '<colormap/>\n');
    chmodSync(join(cfg, 'policy-open.xml'), 0o755);
    chmodSync(join(cfg, 'colors.xml'), 0o644);
    const check = () => {
      const tgz = join(work, 'p.tgz');
      rmSync(tgz, { force: true });
      assert.equal(spawnSync('tar', ['-czf', tgz, '-C', work, 'package']).status, 0);
      return spawnSync(process.execPath, [join(im, 'cert/lib/wasm-check.mjs'), tgz], { encoding: 'utf8' });
    };
    const bad = check();
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /files under package\/etc are not 0644 \(homescoop#2515\):\n {2}package\/etc\/ImageMagick-7\/policy-open\.xml -rwxr-xr-x\n/);
    assert.doesNotMatch(bad.stderr, /colors\.xml/);
    chmodSync(join(cfg, 'policy-open.xml'), 0o644);
    const good = check();
    assert.notEqual(good.status, 0, 'the stub has no package.json, so wasm-check still fails, later');
    assert.doesNotMatch(good.stderr, /not 0644/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('relink-check.mjs finds the runtime tarballs through scripts/peer-tarball.mjs (homescoop#1741)', () => {
  const rc = read(relink, 'cert/relink-check.mjs');
  assert.match(rc, /^import \{ peerTarball \} from '\.\.\/\.\.\/\.\.\/scripts\/peer-tarball\.mjs';$/m);
  assert.match(rc, /const peer = peerTarball\(r\);/);
  assert.doesNotMatch(rc, /HOMESCOOP_CERT_PEERS|\.homescoop-out\/peers/);
});

test('the imagemagick certs and recipes name no retired workflow (homescoop#1741)', () => {
  for (const f of ['imagemagick/cert/lib/wasm-check.mjs', 'imagemagick/cert/meta.json', 'imagemagick/recipe.yaml', 'imagemagick-heif/cert/meta.json', 'imagemagick-relink/cert/meta.json', 'imagemagick-relink/cert/relink-check.mjs', 'imagemagick-relink/recipe.yaml']) {
    assert.doesNotMatch(read(root, 'packages', f), /\bladder-pr\b|\bcert-review\b|\$RUNNER_TEMP\/artifacts/, f);
  }
});

test('cert/meta.json patches names every patch of the shared set, for both runtime packages (homescoop#1209)', () => {
  const patches = readdirSync(im).filter((f) => f.endsWith('.patch')).sort();
  assert.deepEqual(Object.keys(JSON.parse(read(im, 'cert/meta.json')).patches).sort(), patches);
  assert.deepEqual(Object.keys(JSON.parse(read(heif, 'cert/meta.json')).patches).sort(), patches.map((p) => `../imagemagick/${p}`));
});
