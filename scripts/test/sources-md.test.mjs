import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { problems, rewrite, sourcesOf } from '../refresh-sources-md.mjs';
import { parseRecipe } from '../repack-inputs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const names = readdirSync(join(root, 'packages')).filter((p) => existsSync(join(root, 'packages', p, 'package/SOURCES.md')));
const load = (name) => {
  const read = (f) => readFileSync(join(root, 'packages', name, f), 'utf8');
  return { recipe: parseRecipe(name, read('recipe.yaml')), build: read('build.sh'), text: read('package/SOURCES.md') };
};

test('every package/SOURCES.md names the version, url and sha256 its recipe builds from (#2880)', () => {
  assert.ok(names.includes('wasix-m4'));
  for (const name of names) {
    const { recipe, build, text } = load(name);
    assert.deepEqual(problems(name, recipe, build, text), [], `packages/${name}/package/SOURCES.md disagrees with its recipe: node scripts/refresh-sources-md.mjs ${name}`);
  }
});

test('NEGATIVE: in each of them, a sha256 the recipe does not have is caught, and so is a source left out', () => {
  for (const name of names) {
    const { recipe, build, text } = load(name);
    for (const sha of new Set(text.match(/\b[0-9a-f]{64}\b/g))) {
      assert.match(problems(name, recipe, build, text.replaceAll(sha, 'd'.repeat(64))).join('\n'), /sha256 d{64} is no source's in the recipe/, `${name} ${sha}`);
      assert.notDeepEqual(problems(name, recipe, build, text.split('\n').filter((l) => !l.includes(sha)).join('\n')), [], `${name} without ${sha}`);
    }
  }
});

const SHA = (c) => c.repeat(64);
const recipe = (version, sha, lib = '1.8', libSha = SHA('b'), commit = 'c'.repeat(40)) => ({
  version,
  source: { url: 'https://example.org/m4/m4-{{version}}.tar.xz', sha256: sha },
  sources: {
    lib: { version: lib, url: 'https://example.org/libfoo-{{version}}.tar.gz', sha256: libSha },
    tool: { commit, url: `https://github.com/x/tool/archive/${commit}.tar.gz`, sha256: SHA('e') },
  },
});
const TEXT = `bin/m4.wasm is GNU m4 1.4.20, with libfoo 1.8 and x/tool \`${'c'.repeat(8)}\`:

| [m4-1.4.20.tar.xz](https://example.org/m4/m4-1.4.20.tar.xz) | \`${SHA('a')}\` |
| libfoo-1.8.tar.gz | \`${SHA('b')}\` |
| [tool](https://github.com/x/tool/tree/${'c'.repeat(40)}) | the commit |
`;
const OLD = recipe('1.4.20', SHA('a'));

test('rewrite moves version, url, sha256 and commit of the main and the bundled sources', () => {
  const next = recipe('1.4.21', SHA('1'), '1.9', SHA('2'), 'f'.repeat(40));
  const { text, unsure } = rewrite(TEXT, sourcesOf('wasix-m4', OLD), sourcesOf('wasix-m4', next));
  assert.deepEqual(unsure, []);
  assert.equal(text, TEXT.replaceAll('1.4.20', '1.4.21').replaceAll('1.8', '1.9').replaceAll(SHA('a'), SHA('1')).replaceAll(SHA('b'), SHA('2')).replaceAll('cccccccc', 'ffffffff'));
  assert.deepEqual(problems('wasix-m4', next, '', text), []);
  assert.deepEqual(problems('wasix-m4', OLD, '', TEXT), []);
});

test('NEGATIVE: #2880 as it was: the recipe moved and SOURCES.md did not', () => {
  assert.deepEqual(problems('wasix-m4', recipe('1.4.21', SHA('1')), '', TEXT), [
    'names neither the sha256 nor the version of source (m4-1.4.21.tar.xz)',
    `3: sha256 ${SHA('a')} is no source's in the recipe`,
    '1: names m4 1.4.20, but the recipe has 1.4.21',
    '3: names m4 1.4.20, but the recipe has 1.4.21',
  ]);
});

test('each part of a row counts: the file, the link, the version in the prose and a short commit', () => {
  const wrong = (from, to) => problems('wasix-m4', OLD, '', TEXT.replace(from, to));
  assert.deepEqual(wrong('| libfoo-1.8.tar.gz', '| libbar'), ["4: has the sha256 of libfoo-1.8.tar.gz, but doesn't name that file"]);
  assert.deepEqual(wrong('(https://example.org/m4/m4-1.4.20', '(https://example.org/m4/m4-1.4.19'), ['3: links https://example.org/m4/m4-1.4.19.tar.xz, but the recipe fetches https://example.org/m4/m4-1.4.20.tar.xz']);
  assert.deepEqual(wrong('GNU m4 1.4.20', 'GNU m4 1.4.19'), ['1: names m4 1.4.19, but the recipe has 1.4.20']);
  assert.deepEqual(wrong('`cccccccc`', '`abcdef12`'), ["1: names commit abcdef12, which is no source's in the recipe"]);
});

test('an old version without a name stops the rewrite, and a version build.sh writes by hand is checked too', () => {
  const next = recipe('1.4.21', SHA('1'));
  assert.deepEqual(rewrite(`${TEXT}\nAlso 1.4.20.\n`, sourcesOf('wasix-m4', OLD), sourcesOf('wasix-m4', next)).unsure, ["7: can't tell whether 1.4.20 is source's old version"]);
  const build = '{\n  echo "# Sources"\n  echo "| libfoo 1.7 | x |"\n} >"$DEST/SOURCES.md"\n';
  assert.deepEqual(problems('wasix-m4', OLD, build, TEXT), ['build.sh writes line 1: names libfoo 1.7, but the recipe has 1.8']);
});
