import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { ignorePaths } = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
const manifests = execFileSync('git', ['ls-files', '--', '*Cargo.toml'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const matches = (path, glob) => new RegExp(`^${glob.replace(/[.+]/g, '\\$&').replace(/^\*\*\//, '(?:.*/)?').replace(/\*\*$/, '.*')}$`).test(path);
const linked = (path) => existsSync(path) && !lstatSync(path).isSymbolicLink();

function unreadable(ignore, exists = existsSync) {
  const out = [];
  for (const file of manifests.filter((f) => !ignore.some((g) => matches(f, g)))) {
    const dir = join(root, dirname(file));
    if (!existsSync(join(dir, 'Cargo.lock'))) continue;
    for (const [, path] of readFileSync(join(root, file), 'utf8').matchAll(/^[^#\n]*\bpath\s*=\s*"([^"]+)"/gm)) {
      if (!exists(join(dir, path))) out.push(`${file}: ${path}`);
    }
  }
  return out;
}

test('cargo can read every path dependency of a locked crate Renovate follows, or it cannot update Cargo.lock and opens no pull request', () => {
  assert.deepEqual(unreadable(ignorePaths), []);
  assert.ok(existsSync(join(root, 'packages/wasi-dig/homescoop-crates/wasix-net/Cargo.toml')));
});

test('NEGATIVE: without the link in wasi-dig, or with a retired recipe followed, the path is missing', () => {
  assert.deepEqual(unreadable(ignorePaths, linked), ['packages/wasi-dig/Cargo.toml: homescoop-crates/wasix-net']);
  assert.deepEqual(unreadable(ignorePaths.filter((p) => !p.startsWith('packages/'))), ['packages/wasi-hf/Cargo.toml: homescoop-crates/wasix-net']);
});

test('Renovate ignores the directories of exactly the retired recipes: a rule with enabled: false does not hold back a security update', () => {
  const retired = readdirSync(join(root, 'packages')).filter((p) => {
    const f = join(root, 'packages', p, 'recipe.yaml');
    return existsSync(f) && /^builder:\s*["']?retired\b/m.test(readFileSync(f, 'utf8'));
  });
  assert.deepEqual(ignorePaths.filter((p) => p.startsWith('packages/')).sort(), retired.map((p) => `packages/${p}/**`).sort());
});
