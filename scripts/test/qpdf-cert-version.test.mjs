import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { recipeVersion, reportsVersion } from '../../packages/qpdf/cert/checklist.mjs';

const dir = new URL('../../packages/qpdf/', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package/package.json', dir), 'utf8'));
const recipe = readFileSync(new URL('recipe.yaml', dir), 'utf8');
const certDir = new URL('cert/', dir);
const specs = readdirSync(certDir).filter((f) => f.endsWith('.mjs'));
const source = (f) => readFileSync(new URL(f, certDir), 'utf8');
const qpdfSays = (v) => `qpdf version ${v}\nRun qpdf --copyright to see copyright and license information.\n`;

test('recipe.yaml and package.json agree on the upstream qpdf', () => {
  assert.equal(recipeVersion(), pkg.homescoop.upstream);
  assert.equal(recipeVersion(recipe), pkg.homescoop.upstream);
  assert.match(pkg.version, new RegExp(`^${pkg.homescoop.upstream.replaceAll('.', '\\.')}-\\d+$`));
});

test('no qpdf cert spec pins a qpdf version, so a Renovate bump needs no cert edit (homescoop#2516)', () => {
  const v = recipeVersion();
  for (const f of specs) {
    assert.doesNotMatch(source(f), /qpdf version \d/, `${f} pins a qpdf version`);
    assert.ok(!source(f).includes(v), `${f} names ${v}`);
    assert.ok(!source(f).includes(v.replaceAll('.', '\\.')), `${f} names ${v} as a regex`);
  }
  assert.ok(source('checklist.mjs').includes('reportsVersion(assert, ver.stdout)'), 'checklist.mjs checks qpdf --version against recipe.yaml');
});

test("qpdf --version naming recipe.yaml's version passes, and so does a future upstream", () => {
  reportsVersion(assert, qpdfSays(recipeVersion()));
  const next = recipeVersion(recipe.replace(/^version: ".*"$/m, 'version: "12.5.0"'));
  assert.equal(next, '12.5.0');
  reportsVersion(assert, qpdfSays('12.5.0'), next);
});

test('NEGATIVE: the published 12.4.2-10 fails the version row at recipe.yaml', () => {
  assert.notEqual(recipeVersion(), '12.4.2');
  assert.throws(() => reportsVersion(assert, qpdfSays('12.4.2')), /qpdf --version names recipe\.yaml's/);
});

test('NEGATIVE: near-miss version strings fail', () => {
  for (const got of ['12.4.30', '12x4x3', '12.4.3.1', ' 12.4.3']) {
    assert.throws(() => reportsVersion(assert, qpdfSays(got), '12.4.3'), /qpdf --version names recipe\.yaml's 12\.4\.3/, got);
  }
  assert.throws(() => reportsVersion(assert, 'QPDF version 12.4.3\n', '12.4.3'));
});

test('NEGATIVE: a recipe with no X.Y.Z version fails', () => {
  assert.throws(() => recipeVersion(recipe.replace(/^version: ".*"$/m, 'version: "latest"')), /recipe\.yaml names no X\.Y\.Z version/);
});
