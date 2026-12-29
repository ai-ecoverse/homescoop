import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const padded = (v) => [...v.split('.'), '0', '0'].slice(0, 3).join('.');

function wrong(build, recipe) {
  return [...build.matchAll(/"([^"$\n]*?) (\d[\d.]*) \((@ai-ecoverse\/((?:wasm|wasix)-[a-z0-9-]+))(?=[ ,)])/g)].flatMap(([, label, version, pkg, own]) => {
    const pinned = new RegExp(`${pkg}@(\\d[\\d.]*)-\\d+`).exec(recipe)?.[1];
    const library = own.replace(/^\w+-/, '').replace(/^lcms2$/, 'cms');
    return pinned && label.toLowerCase().includes(library) && padded(version) !== pinned ? [`${label} ${version}, but the recipe links ${pkg} ${pinned}`] : [];
  });
}

function wrongRelease(build, recipe) {
  return [...build.matchAll(/\((@ai-ecoverse\/(?:wasm|wasix)-[a-z0-9-]+) (\d[\d.]*-\d+)(?=[ ,)])/g)].flatMap(([, pkg, named]) => {
    const pinned = new RegExp(`${pkg}(?:@|/-/${pkg.split('/')[1]}-)(\\d[\\d.]*-\\d+)`).exec(recipe)?.[1];
    return named !== pinned ? [`${pkg} ${named}, but the recipe links ${pinned ?? 'none that this test can find'}`] : [];
  });
}

test('a notice for one of our own libraries names the version the recipe links (#2912)', () => {
  let seen = 0;
  for (const name of readdirSync(join(root, 'packages'))) {
    const [build, recipe] = ['build.sh', 'recipe.yaml'].map((f) => join(root, 'packages', name, f));
    if (!existsSync(build) || !existsSync(recipe)) continue;
    const text = readFileSync(build, 'utf8');
    seen += /"[^"$\n]*? \d[\d.]* \(@ai-ecoverse\//.test(text);
    assert.deepEqual(wrong(text, readFileSync(recipe, 'utf8')), [], `packages/${name}/build.sh`);
    assert.deepEqual(wrongRelease(text, readFileSync(recipe, 'utf8')), [], `packages/${name}/build.sh`);
  }
  assert.ok(seen > 1);
});

function wrongText(build) {
  return [...build.matchAll(/^homescoop_notice "[^"\n]*? ([\d$][\w.]*) \((?:[^\n]*\\\n)*[^\n]*$/gm)].flatMap(([notice, version]) =>
    [...notice.matchAll(/"\$TEXTS\/([^"]+)"/g)].flatMap(([, file]) => (file.includes(`-${version}-`) ? [] : [`${file}, but the notice is for ${version}`])),
  );
}

test('a licence text kept in the repository is the one of the version its notice names', () => {
  let seen = 0;
  for (const name of readdirSync(join(root, 'packages'))) {
    const build = join(root, 'packages', name, 'build.sh');
    if (!existsSync(build)) continue;
    const text = readFileSync(build, 'utf8');
    seen += text.includes('"$TEXTS/');
    assert.deepEqual(wrongText(text), [], `packages/${name}/build.sh`);
  }
  assert.ok(seen > 1);
  const build = (v) => `homescoop_notice "libjpeg-turbo 3.2.3 (@ai-ecoverse/wasm-libjpeg-turbo)" \\\n  "$TEXTS/libjpeg-turbo-3.2.3-LICENSE.md" - \\\n  "$TEXTS/libjpeg-turbo-${v}-README.ijg" -\n`;
  assert.deepEqual(wrongText(build('3.2.3')), []);
  assert.deepEqual(wrongText(build('3.2.2')), ['libjpeg-turbo-3.2.2-README.ijg, but the notice is for 3.2.3']);
});

function unlisted(files, sums) {
  const listed = sums.split('\n').flatMap((line) => /^[0-9a-f]{64}  (\S+)$/.exec(line)?.[1] ?? []);
  return files.filter((file) => file !== 'SHA256SUMS' && !listed.includes(file));
}

test('SHA256SUMS lists every licence text beside it, so the build checks each one', () => {
  let seen = 0;
  for (const name of readdirSync(join(root, 'packages'))) {
    const dir = join(root, 'packages', name, 'licenses');
    if (!existsSync(join(dir, 'SHA256SUMS'))) continue;
    seen += 1;
    assert.deepEqual(unlisted(readdirSync(dir), readFileSync(join(dir, 'SHA256SUMS'), 'utf8')), [], `packages/${name}/licenses`);
  }
  assert.ok(seen > 0);
  const sums = `${'0'.repeat(64)}  zlib-1.4-LICENSE\n`;
  assert.deepEqual(unlisted(['SHA256SUMS', 'zlib-1.4-LICENSE', 'zlib-1.4.1-LICENSE'], sums), ['zlib-1.4.1-LICENSE']);
});

test('NEGATIVE: #2912 moved the notice to libiconv 1.19.1 while the recipe still linked 1.19.0', () => {
  const recipe = '    - "@ai-ecoverse/wasm-libiconv@1.19.0-3"\n    - "@ai-ecoverse/wasm-libheif@1.23.6-8"\n';
  const build = (v) => `homescoop_notice "GNU libiconv ${v} (@ai-ecoverse/wasm-libiconv, for libxml2), LGPL" x -\nhomescoop_notice "dav1d 1.5.4 (@ai-ecoverse/wasm-libheif)" x -\n`;
  assert.deepEqual(wrong(build('1.19'), recipe), []);
  assert.deepEqual(wrong(build('1.19.1'), recipe), ['GNU libiconv 1.19.1, but the recipe links @ai-ecoverse/wasm-libiconv 1.19.0']);
});

test('NEGATIVE: a notice that names our release of a library has to follow the pin, as the fixes it lists come with that release', () => {
  const recipe = '    - "@ai-ecoverse/wasm-openjpeg@2.5.4-4"\n';
  const build = (v) => `homescoop_notice "OpenJPEG 2.5.4 (@ai-ecoverse/wasm-openjpeg ${v}, with fixes for CVE-2026-6192)" x -\n`;
  assert.deepEqual(wrongRelease(build('2.5.4-4'), recipe), []);
  assert.deepEqual(wrongRelease(build('2.5.4-3'), recipe), ['@ai-ecoverse/wasm-openjpeg 2.5.4-3, but the recipe links 2.5.4-4']);
  const url = '    url: "https://registry.npmjs.org/@ai-ecoverse/wasm-openjpeg/-/wasm-openjpeg-2.5.4-4.tgz"\n';
  assert.deepEqual(wrongRelease(build('2.5.4-4'), url), []);
  assert.deepEqual(wrongRelease(build('2.5.4-3'), url), ['@ai-ecoverse/wasm-openjpeg 2.5.4-3, but the recipe links 2.5.4-4']);
  assert.deepEqual(wrongRelease(build('2.5.4-4'), ''), ['@ai-ecoverse/wasm-openjpeg 2.5.4-4, but the recipe links none that this test can find']);
});
