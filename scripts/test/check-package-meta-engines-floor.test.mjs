import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['check-package-meta.mjs', 'shim-notice.mjs', 'read-recipe.mjs', 'upstream-version-text.mjs', 'npm-tag.mjs', 'package-meta-versions.json'];
const REPOSITORY = 'git+https://github.com/ai-ecoverse/homescoop.git';
const LICENSE = 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software.\n';

const WASI_UV_MAIN = { name: '@ai-ecoverse/wasi-uv', version: '0.13.10-2', engines: { 'slicc-kernel': '>=1.104.1' }, dependencies: { '@ai-ecoverse/wasix-python': '3.15.2-2' } };
const WASIX_PYTHON_MAIN = { name: '@ai-ecoverse/wasix-python', version: '3.15.2-2', engines: { 'slicc-kernel': '>=1.195.29' } };

function fixture(t, packages, { edit } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'homescoop-engines-floor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  for (const f of FILES) copyFileSync(join(scripts, f), join(root, 'scripts', f));
  if (edit) {
    const file = join(root, 'scripts', 'check-package-meta.mjs');
    const before = readFileSync(file, 'utf8');
    const after = edit(before);
    assert.notEqual(after, before, 'the edit changed the copied script');
    writeFileSync(file, after);
  }
  for (const [dir, pkg] of Object.entries(packages)) {
    mkdirSync(join(root, 'packages', dir, 'package'), { recursive: true });
    writeFileSync(join(root, 'packages', dir, 'recipe.yaml'), `name: ${dir}\nbuilder: host\nversion: "1.2.3"\nsummary: "tool"\nabout:\n  license: MIT\n`);
    writeFileSync(join(root, 'packages', dir, 'package', 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  }
  return root;
}

function run(root, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, 'scripts', 'check-package-meta.mjs'), ...args], { cwd: root, env: { ...process.env, npm_config_registry: 'http://127.0.0.1:9/', ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

async function registry(t, manifests) {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.url);
    const body = manifests[req.url];
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body ?? { error: 'Not found' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}/`, seen };
}

const tool = (engines, dependencies, extra = {}) => ({ name: '@ai-ecoverse/tool', version: '1.0.0-1', ...(engines ? { engines: { 'slicc-kernel': engines } } : {}), dependencies, ...extra });
const lib = (version, engines) => ({ name: '@ai-ecoverse/lib', version, ...(engines ? { engines: { 'slicc-kernel': engines } } : {}) });

test('a floor below an exact @ai-ecoverse dependency\'s floor fails, and so does no floor at all', async (t) => {
  for (const engines of ['>=1.19.9', null]) {
    const root = fixture(t, { tool: tool(engines, { '@ai-ecoverse/lib': '2.0.0-1' }), lib: lib('2.0.0-1', '>=1.20.0') });
    const r = await run(root, ['--engines-floor', 'tool']);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, new RegExp(`engines\\.slicc-kernel ${engines ? '">=1\\.19\\.9"' : '\\(none\\)'} is below ">=1\\.20\\.0", the floor of its exact dependencies\\["@ai-ecoverse/lib"\\] = "2\\.0\\.0-1" \\(packages/lib/package/package\\.json\\)`));
    assert.match(r.stdout, /^package-meta: FAIL 1 problem\(s\) in 1 package\(s\)/m);
  }
});

test('a floor at or above every exact dependency\'s floor passes, in every dependency field', async (t) => {
  for (const engines of ['>=1.20.0', '>=1.20.1', '>=2.0.0']) {
    const root = fixture(t, {
      tool: tool(engines, { '@ai-ecoverse/lib': '2.0.0-1' }, { optionalDependencies: { '@ai-ecoverse/opt': '1.0.0' }, peerDependencies: { '@ai-ecoverse/peer': '*' } }),
      lib: lib('2.0.0-1', '>=1.20.0'),
      opt: { name: '@ai-ecoverse/opt', version: '1.0.0', engines: { 'slicc-kernel': '>=1.3.0' } },
    });
    const r = await run(root, ['--engines-floor', 'tool']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^package-meta: PASS 1 packages: engines\.slicc-kernel at or above every exact @ai-ecoverse dependency's floor/m);
  }
  const root = fixture(t, { tool: tool('>=1.20.0', {}, { optionalDependencies: { '@ai-ecoverse/opt': '1.0.0' } }), opt: { name: '@ai-ecoverse/opt', version: '1.0.0', engines: { 'slicc-kernel': '>=1.21.0' } } });
  const r = await run(root, ['--engines-floor', 'tool']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /below ">=1\.21\.0", the floor of its exact optionalDependencies\["@ai-ecoverse\/opt"\]/);
});

test('a dependency without a floor, a range and a non-@ai-ecoverse dependency are not compared', async (t) => {
  const root = fixture(t, {
    tool: tool(null, { '@ai-ecoverse/lib': '2.0.0-1', '@ai-ecoverse/ranged': '>=1.0.0-1 <1.0.1', other: '9.9.9' }),
    lib: lib('2.0.0-1', null),
    ranged: { name: '@ai-ecoverse/ranged', version: '1.0.0-1', engines: { 'slicc-kernel': '>=1.99.0' } },
  });
  const r = await run(root, ['--engines-floor', 'tool']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('a floor that is not ">=X.Y.Z" fails on either side', async (t) => {
  let root = fixture(t, { tool: tool('^1.30.0', { '@ai-ecoverse/lib': '2.0.0-1' }), lib: lib('2.0.0-1', '>=1.20.0') });
  let r = await run(root, ['--engines-floor', 'tool']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /engines\.slicc-kernel "\^1\.30\.0" is not a ">=X\.Y\.Z" floor to compare with @ai-ecoverse\/lib@2\.0\.0-1's ">=1\.20\.0"/);
  root = fixture(t, { tool: tool('>=1.30.0', { '@ai-ecoverse/lib': '2.0.0-1' }), lib: lib('2.0.0-1', '>=1.20.0 <2') });
  r = await run(root, ['--engines-floor', 'tool']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /@ai-ecoverse\/lib@2\.0\.0-1 engines\.slicc-kernel ">=1\.20\.0 <2" \(packages\/lib\/package\/package\.json\) is not a ">=X\.Y\.Z" floor/);
});

test('a pin at another version than this checkout\'s reads the floor from npm, once per version', async (t) => {
  const npm = await registry(t, { '/@ai-ecoverse%2flib/2.0.0-1': lib('2.0.0-1', '>=1.20.0') });
  const root = fixture(t, {
    tool: tool('>=1.10.0', { '@ai-ecoverse/lib': '2.0.0-1' }),
    tool2: { ...tool('>=1.20.0', { '@ai-ecoverse/lib': '2.0.0-1' }), name: '@ai-ecoverse/tool2' },
    lib: lib('2.0.0-2', '>=1.5.0'),
  });
  const r = await run(root, ['--engines-floor', 'tool', 'tool2'], { npm_config_registry: npm.url });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /check-package-meta --engines-floor \(tool\):\n {2}- package\.json engines\.slicc-kernel ">=1\.10\.0" is below ">=1\.20\.0", the floor of its exact dependencies\["@ai-ecoverse\/lib"\] = "2\.0\.0-1" \(npm\)/);
  assert.doesNotMatch(r.stderr, /\(tool2\)/);
  assert.deepEqual(npm.seen, ['/@ai-ecoverse%2flib/2.0.0-1']);
});

test('a pin that is neither this checkout\'s version nor on npm fails, and so does an unreachable registry', async (t) => {
  const npm = await registry(t, {});
  const root = fixture(t, { tool: tool('>=1.30.0', { '@ai-ecoverse/lib': '2.0.0-1' }), lib: lib('2.0.0-2', '>=1.20.0') });
  let r = await run(root, ['--engines-floor', 'tool'], { npm_config_registry: npm.url });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /its exact dependencies\["@ai-ecoverse\/lib"\] = "2\.0\.0-1" is neither this checkout's @ai-ecoverse\/lib nor on npm/);
  r = await run(root, ['--engines-floor', 'tool']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot read the engines\.slicc-kernel of its exact dependencies\["@ai-ecoverse\/lib"\] = "2\.0\.0-1": GET http:\/\/127\.0\.0\.1:9\/@ai-ecoverse%2flib\/2\.0\.0-1: /);
  assert.match(r.stdout, /^package-meta: FAIL /m);
});

test('NEGATIVE: main\'s wasi-uv 0.13.10-2 metadata fails the rule without its ENGINES_FLOOR_KNOWN entry', async (t) => {
  const root = fixture(t, { 'wasi-uv': WASI_UV_MAIN, 'wasix-python': WASIX_PYTHON_MAIN }, { edit: (s) => s.replace(/^ {2}\['wasi-uv', .*\n/m, '') });
  const r = await run(root, ['--engines-floor', 'wasi-uv']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /package\.json engines\.slicc-kernel ">=1\.104\.1" is below ">=1\.195\.29", the floor of its exact dependencies\["@ai-ecoverse\/wasix-python"\] = "3\.15\.2-2" \(packages\/wasix-python\/package\/package\.json\): raise it to ">=1\.195\.29" or later \(homescoop#2440\)/);
});

test('ENGINES_FLOOR_KNOWN lets main\'s wasi-uv 0.13.10-2 pass with a known line, and only that version and dependency', async (t) => {
  let root = fixture(t, { 'wasi-uv': WASI_UV_MAIN, 'wasix-python': WASIX_PYTHON_MAIN });
  let r = await run(root, ['--engines-floor', 'wasi-uv']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^package-meta: known: wasi-uv 0\.13\.10-2 \(homescoop#2441\): package\.json engines\.slicc-kernel ">=1\.104\.1" is below ">=1\.195\.29"/m);
  assert.match(r.stdout, /^package-meta: PASS 1 packages: .*, 1 known violation\(s\) listed in ENGINES_FLOOR_KNOWN$/m);

  root = fixture(t, { 'wasi-uv': { ...WASI_UV_MAIN, dependencies: { ...WASI_UV_MAIN.dependencies, '@ai-ecoverse/lib': '2.0.0-1' } }, 'wasix-python': WASIX_PYTHON_MAIN, lib: lib('2.0.0-1', '>=1.110.0') });
  r = await run(root, ['--engines-floor', 'wasi-uv']);
  assert.equal(r.status, 1, 'a dependency the entry does not name still fails');
  assert.match(r.stderr, /below ">=1\.110\.0", the floor of its exact dependencies\["@ai-ecoverse\/lib"\]/);
  assert.doesNotMatch(r.stderr, /wasix-python/);

  root = fixture(t, { 'wasi-uv': { ...WASI_UV_MAIN, version: '0.13.10-3' }, 'wasix-python': WASIX_PYTHON_MAIN });
  r = await run(root, ['--engines-floor', 'wasi-uv']);
  assert.equal(r.status, 1, 'the next -N is not exempt');
  assert.match(r.stderr, /is below ">=1\.195\.29"/);
  assert.match(r.stderr, /ENGINES_FLOOR_KNOWN in scripts\/check-package-meta\.mjs lists wasi-uv 0\.13\.10-2 \(homescoop#2441\), but package\.json is 0\.13\.10-3: a new version meets the rule, so drop the entry/);

  root = fixture(t, { 'wasi-uv': { ...WASI_UV_MAIN, version: '0.13.10-3', engines: { 'slicc-kernel': '>=1.195.29' } }, 'wasix-python': WASIX_PYTHON_MAIN });
  r = await run(root, ['--engines-floor', 'wasi-uv']);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stderr, /is below/);
  assert.match(r.stderr, /but package\.json is 0\.13\.10-3: a new version meets the rule, so drop the entry/);

  root = fixture(t, { 'wasi-uv': { ...WASI_UV_MAIN, engines: { 'slicc-kernel': '>=1.195.29' } }, 'wasix-python': WASIX_PYTHON_MAIN });
  r = await run(root, ['--engines-floor', 'wasi-uv']);
  assert.equal(r.status, 1, 'an entry that no longer matches a violation fails');
  assert.match(r.stderr, /lists wasi-uv 0\.13\.10-2 \(homescoop#2441\) for @ai-ecoverse\/wasix-python, which is no longer a violation: drop it from the entry/);
});

test('--all checks every live recipe and fails an ENGINES_FLOOR_KNOWN entry for a package that is not here', async (t) => {
  const root = fixture(t, { 'wasi-uv': WASI_UV_MAIN, 'wasix-python': WASIX_PYTHON_MAIN, tool: tool('>=1.0.0', {}) });
  const r = await run(root, ['--engines-floor', '--all']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^package-meta: known: wasi-uv 0\.13\.10-2/m);
  assert.match(r.stderr, /lists wasix-autoconf \(homescoop#2441\), which is no live package here: drop the entry/);
  assert.match(r.stdout, /^package-meta: FAIL 2 problem\(s\) in 3 package\(s\)/m);
  const usage = await run(root, ['--engines-floor']);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /--engines-floor \(--all \| <package>\.\.\.\)/);
});

test('the build\'s check-package-meta <package> runs the rule', async (t) => {
  const pkg = { ...tool('>=1.10.0', { '@ai-ecoverse/lib': '2.0.0-1' }), version: '1.2.3-1', description: 'tool', license: 'MIT', files: ['LICENSE'], repository: { type: 'git', url: REPOSITORY, directory: 'packages/tool/package' }, homescoop: { recipe: 'tool', upstream: '1.2.3' } };
  const root = fixture(t, { tool: pkg, lib: lib('2.0.0-1', '>=1.20.0') });
  writeFileSync(join(root, 'packages', 'tool', 'package', 'LICENSE'), LICENSE);
  let r = await run(root, ['tool']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /check-package-meta \(tool\):\n {2}- package\.json engines\.slicc-kernel ">=1\.10\.0" is below ">=1\.20\.0"/);
  assert.match(r.stdout, /^package-meta: FAIL tool: 1 problem$/m);
  writeFileSync(join(root, 'packages', 'tool', 'package', 'package.json'), JSON.stringify({ ...pkg, engines: { 'slicc-kernel': '>=1.20.0' } }));
  r = await run(root, ['tool']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^package-meta: PASS tool$/m);
});
