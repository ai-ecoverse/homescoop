import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recipePins } from './renovate-pins.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = join(root, 'packages/wasix-perl');
const recipe = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), 'wasix-perl', '--json'], { encoding: 'utf8' }));
const build = readFileSync(join(pkg, 'build.sh'), 'utf8');
const meta = JSON.parse(readFileSync(join(pkg, 'cert/meta.json'), 'utf8'));
const modules = Object.entries(recipe.sources).filter(([, s]) => s.url.startsWith('https://cpan.metacpan.org/'));

test('wasix-perl: build.sh puts every CPAN source of recipe.yaml into perl, and repeats no pin', () => {
  assert.ok(modules.length > 0);
  const loaded = /^CPAN_SOURCES=\(([\w ]+)\)$/m.exec(build)?.[1].split(' ');
  assert.deepEqual(loaded?.sort(), modules.map(([key]) => key).sort());
  for (const [key, { version, url, sha256 }] of modules) {
    assert.match(sha256, /^[0-9a-f]{64}$/, key);
    assert.match(url, /^https:\/\/cpan\.metacpan\.org\/authors\/id\/\w\/\w\w\/\w+\/[\w-]+-\{\{version\}\}\.tar\.gz$/, key);
    assert.ok(!build.includes(sha256) && !build.includes(version), `${key}: build.sh repeats the pin`);
  }
});

test('wasix-perl: Renovate follows every CPAN source by a module of it, and fixes.mjs expects that version', () => {
  const pins = recipePins(JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'))).filter((p) => p.dir === 'wasix-perl' && p.datasource === 'cpan');
  assert.deepEqual(pins.map((p) => p.currentValue).sort(), modules.map(([, s]) => s.version).sort());
  const fixes = readFileSync(join(pkg, 'cert/fixes.mjs'), 'utf8');
  for (const { depName, currentValue } of pins) assert.match(fixes, new RegExp(`^  '?${depName}'?: '${currentValue.replaceAll('.', '\\.')}',$`, 'm'), depName);
});

test('wasix-perl: build.sh applies every patch, and cert/meta.json names what covers it', () => {
  const patches = readdirSync(join(pkg, 'patches')).sort();
  for (const f of patches) assert.ok(build.includes(`patches/${f}"`), `${f} is not applied`);
  assert.deepEqual(Object.keys(meta.patches).sort(), patches.map((f) => `patches/${f}`));
});
