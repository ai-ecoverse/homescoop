import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { compare } from '../cert-kernel-floor.mjs';
import { inPerlRange, perlRange, perlSeries } from '../check-exact-pins.mjs';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['check-package-meta.mjs', 'check-exact-pins.mjs', 'shim-notice.mjs', 'read-recipe.mjs', 'upstream-version-text.mjs', 'npm-tag.mjs', 'package-meta-versions.json'];
const REPOSITORY = 'git+https://github.com/ai-ecoverse/homescoop.git';
const LICENSE = 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software.\n';

const WASI_UV_PUBLISHED = { name: '@ai-ecoverse/wasi-uv', version: '0.13.10-2', engines: { 'slicc-kernel': '>=1.104.1' }, dependencies: { '@ai-ecoverse/wasix-python': '3.15.2-2' } };
const WASIX_PYTHON_MAIN = { name: '@ai-ecoverse/wasix-python', version: '3.15.2-2', engines: { 'slicc-kernel': '>=1.195.29' } };
const checkoutManifest = (dir) => JSON.parse(readFileSync(join(scripts, '..', 'packages', dir, 'package', 'package.json'), 'utf8'));
const AUTOMAKE = {
  'wasix-automake': { name: '@ai-ecoverse/wasix-automake', version: '1.17.0-15', dependencies: { '@ai-ecoverse/wasix-autoconf': '2.72.0-12', '@ai-ecoverse/wasix-perl': '5.42.0-22' } },
  'wasix-autoconf': { name: '@ai-ecoverse/wasix-autoconf', version: '2.72.0-12' },
  'wasix-perl': { name: '@ai-ecoverse/wasix-perl', version: '5.42.0-22', engines: { 'slicc-kernel': '>=1.120.0' } },
};
const AUTOCONF = {
  'wasix-autoconf': { name: '@ai-ecoverse/wasix-autoconf', version: '2.72.0-12', dependencies: { '@ai-ecoverse/wasix-perl': '5.42.0-22', '@ai-ecoverse/wasix-m4': '1.4.20-7' } },
  'wasix-perl': { name: '@ai-ecoverse/wasix-perl', version: '5.42.0-23', engines: { 'slicc-kernel': '>=1.120.0' } },
  'wasix-m4': { name: '@ai-ecoverse/wasix-m4', version: '1.4.20-7', engines: { 'slicc-kernel': '>=1.44.0' } },
};
const automake = (extra) => ({ ...AUTOMAKE, 'wasix-automake': { ...AUTOMAKE['wasix-automake'], ...extra } });

const KNOWN = [
  ['wasix-autoconf', { version: '2.72.0-12', issue: '#2441', deps: ['@ai-ecoverse/wasix-perl', '@ai-ecoverse/wasix-m4'] }],
  ['wasix-automake', { version: '1.17.0-15', issue: '#2441', deps: ['@ai-ecoverse/wasix-perl'] }],
];
const withKnown = { edit: (source) => source.replace(/const ENGINES_FLOOR_KNOWN = new Map\(\[[^]*?\]\);\n/, `const ENGINES_FLOOR_KNOWN = new Map(${JSON.stringify(KNOWN)});\n`) };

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
  const r = await run(root, ['--engines-floor', '--npm', 'tool', 'tool2'], { npm_config_registry: npm.url });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /check-package-meta --engines-floor \(tool\):\n {2}- package\.json engines\.slicc-kernel ">=1\.10\.0" is below ">=1\.20\.0", the floor of its exact dependencies\["@ai-ecoverse\/lib"\] = "2\.0\.0-1" \(npm\)/);
  assert.doesNotMatch(r.stderr, /\(tool2\)/);
  assert.deepEqual(npm.seen, ['/@ai-ecoverse%2flib/2.0.0-1']);
});

test('a pin that is neither this checkout\'s version nor on npm fails, and so does an unreachable registry', async (t) => {
  const npm = await registry(t, {});
  const root = fixture(t, { tool: tool('>=1.30.0', { '@ai-ecoverse/lib': '2.0.0-1' }), lib: lib('2.0.0-2', '>=1.20.0') });
  let r = await run(root, ['--engines-floor', '--npm', 'tool'], { npm_config_registry: npm.url });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /its exact dependencies\["@ai-ecoverse\/lib"\] = "2\.0\.0-1" is neither this checkout's @ai-ecoverse\/lib nor on npm/);
  r = await run(root, ['--engines-floor', '--npm', 'tool']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot read the engines\.slicc-kernel of its exact dependencies\["@ai-ecoverse\/lib"\] = "2\.0\.0-1": GET http:\/\/127\.0\.0\.1:9\/@ai-ecoverse%2flib\/2\.0\.0-1: /);
  assert.match(r.stdout, /^package-meta: FAIL /m);
});

test('NEGATIVE: the published wasi-uv 0.13.10-2 fails the rule, since ENGINES_FLOOR_KNOWN no longer lists wasi-uv (homescoop#2441)', async (t) => {
  const root = fixture(t, { 'wasi-uv': WASI_UV_PUBLISHED, 'wasix-python': WASIX_PYTHON_MAIN });
  const r = await run(root, ['--engines-floor', 'wasi-uv']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /package\.json engines\.slicc-kernel ">=1\.104\.1" is below ">=1\.195\.29", the floor of its exact dependencies\["@ai-ecoverse\/wasix-python"\] = "3\.15\.2-2" \(packages\/wasix-python\/package\/package\.json\): raise it to ">=1\.195\.29" or later \(homescoop#2440\)/);
  assert.doesNotMatch(r.stdout, /^package-meta: known: wasi-uv/m);
});

test('NEGATIVE: the published wasix-autoconf 2.72.0-12 fails the rule for both its exact dependencies, since ENGINES_FLOOR_KNOWN no longer lists wasix-autoconf (homescoop#2441)', async (t) => {
  const root = fixture(t, { ...AUTOCONF, 'wasix-perl': AUTOMAKE['wasix-perl'] });
  const r = await run(root, ['--engines-floor', 'wasix-autoconf']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /package\.json engines\.slicc-kernel \(none\) is below ">=1\.120\.0", the floor of its exact dependencies\["@ai-ecoverse\/wasix-perl"\] = "5\.42\.0-22" \(packages\/wasix-perl\/package\/package\.json\): raise it to ">=1\.120\.0" or later \(homescoop#2440\)/);
  assert.match(r.stderr, /engines\.slicc-kernel \(none\) is below ">=1\.44\.0", the floor of its exact dependencies\["@ai-ecoverse\/wasix-m4"\] = "1\.4\.20-7"/);
  assert.doesNotMatch(r.stdout, /^package-meta: known:/m);
});

test('NEGATIVE: the published wasix-automake 1.17.0-15 fails the rule, since ENGINES_FLOOR_KNOWN no longer lists wasix-automake (homescoop#2441)', async (t) => {
  const r = await run(fixture(t, AUTOMAKE), ['--engines-floor', 'wasix-automake']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /package\.json engines\.slicc-kernel \(none\) is below ">=1\.120\.0", the floor of its exact dependencies\["@ai-ecoverse\/wasix-perl"\] = "5\.42\.0-22" \(packages\/wasix-perl\/package\/package\.json\): raise it to ">=1\.120\.0" or later \(homescoop#2440\)/);
  assert.doesNotMatch(r.stdout, /^package-meta: known:/m);
});

for (const [dir, lower] of [
  ['wasi-uv', ['>=1.104.1', '>=1.195.28', undefined]],
  ['wasix-autoconf', ['>=1.44.0', '>=1.119.2', undefined]],
  ['wasix-automake', ['>=1.44.0', '>=1.119.2', undefined]],
]) {
  test(`this checkout's ${dir} meets the highest floor of its dependencies and passes with no ENGINES_FLOOR_KNOWN entry`, async (t) => {
    const own = checkoutManifest(dir);
    assert.doesNotMatch(readFileSync(join(scripts, 'check-package-meta.mjs'), 'utf8'), new RegExp(`\\['${dir}', \\{`));
    const { packages: published } = JSON.parse(readFileSync(join(scripts, 'cert-kernel-floor-snapshot.json'), 'utf8'));
    const tree = { [dir]: own };
    const onNpm = {};
    const floors = [];
    for (const [name, pin] of Object.entries(own.dependencies)) {
      const checkout = checkoutManifest(name.replace('@ai-ecoverse/', ''));
      tree[name.replace('@ai-ecoverse/', '')] = checkout;
      let engines = checkout.engines?.['slicc-kernel'];
      let what = `its exact dependencies["${name}"] = "${pin}"`;
      const range = perlRange(pin);
      if (range) {
        assert.ok(inPerlRange(checkout.version, pin), `${dir} takes ${name} from ${range.floor}: not this checkout's ${checkout.version}`);
        what = `${name}@${checkout.version} (packages/wasix-perl/package/package.json), which its dependencies range takes`;
        onNpm[`/${name.replace('/', '%2f')}`] = { name, versions: { [checkout.version]: checkout } };
      } else if (pin !== checkout.version) {
        const known = published[name]?.versions[pin];
        assert.ok(known, `${dir} pins ${name} ${pin}: neither this checkout's ${checkout.version} nor a version in scripts/cert-kernel-floor-snapshot.json`);
        engines = known.engines;
        onNpm[`/${name.replace('/', '%2f')}/${pin}`] = { name, version: pin, ...(engines ? { engines: { 'slicc-kernel': engines } } : {}) };
      }
      if (engines) floors.push({ what, engines });
    }
    const top = floors.sort((a, b) => compare(a.engines.slice(2), b.engines.slice(2))).at(-1);
    assert.ok(top, `${dir} pins a dependency with a kernel floor`);
    let args = ['--engines-floor', dir];
    let env = {};
    let pass = /^package-meta: PASS 1 packages: .*, 0 known violation\(s\) listed in ENGINES_FLOOR_KNOWN, 0 pin\(s\) not at this checkout's version left to --npm$/m;
    const away = Object.keys(onNpm).length;
    if (away) {
      const offline = await run(fixture(t, tree), args);
      assert.equal(offline.status, 0, offline.stdout + offline.stderr);
      assert.match(offline.stdout, new RegExp(`^package-meta: deferred: ${dir}: dependencies\\[`, 'm'));
      assert.match(offline.stdout, new RegExp(`, ${away} pin\\(s\\) not at this checkout's version left to --npm$`, 'm'));
      const npm = await registry(t, onNpm);
      args = ['--engines-floor', '--npm', dir];
      env = { npm_config_registry: npm.url };
      pass = /^package-meta: PASS 1 packages: .*, 0 known violation\(s\) listed in ENGINES_FLOOR_KNOWN$/m;
    }
    const r = await run(fixture(t, tree), args, env);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /^package-meta: (known|deferred):/m);
    assert.match(r.stdout, pass);
    for (const engines of lower) {
      const bad = await run(fixture(t, { ...tree, [dir]: { ...own, engines: engines ? { 'slicc-kernel': engines } : undefined } }), args, env);
      assert.equal(bad.status, 1, `${engines}: ${bad.stdout}${bad.stderr}`);
      assert.ok(bad.stderr.includes(`is below "${top.engines}", the floor of ${top.what}`), bad.stderr);
    }
  });
}

test('ENGINES_FLOOR_KNOWN lets a listed wasix-automake 1.17.0-15 pass with a known line, and only that version and dependency', async (t) => {
  let root = fixture(t, AUTOMAKE, withKnown);
  let r = await run(root, ['--engines-floor', 'wasix-automake']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^package-meta: known: wasix-automake 1\.17\.0-15 \(homescoop#2441\): package\.json engines\.slicc-kernel \(none\) is below ">=1\.120\.0"/m);
  assert.match(r.stdout, /^package-meta: PASS 1 packages: .*, 1 known violation\(s\) listed in ENGINES_FLOOR_KNOWN, 0 pin\(s\) not at this checkout's version left to --npm$/m);

  root = fixture(t, { ...automake({ dependencies: { ...AUTOMAKE['wasix-automake'].dependencies, '@ai-ecoverse/lib': '2.0.0-1' } }), lib: lib('2.0.0-1', '>=1.110.0') }, withKnown);
  r = await run(root, ['--engines-floor', 'wasix-automake']);
  assert.equal(r.status, 1, 'a dependency the entry does not name still fails');
  assert.match(r.stderr, /below ">=1\.110\.0", the floor of its exact dependencies\["@ai-ecoverse\/lib"\]/);
  assert.doesNotMatch(r.stderr, /wasix-perl/);

  root = fixture(t, automake({ version: '1.17.0-16' }), withKnown);
  r = await run(root, ['--engines-floor', 'wasix-automake']);
  assert.equal(r.status, 1, 'the next -N is not exempt');
  assert.match(r.stderr, /is below ">=1\.120\.0"/);
  assert.match(r.stderr, /ENGINES_FLOOR_KNOWN in scripts\/check-package-meta\.mjs lists wasix-automake 1\.17\.0-15 \(homescoop#2441\), but package\.json is 1\.17\.0-16: a new version meets the rule, so drop the entry/);

  root = fixture(t, automake({ version: '1.17.0-16', engines: { 'slicc-kernel': '>=1.120.0' } }), withKnown);
  r = await run(root, ['--engines-floor', 'wasix-automake']);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stderr, /is below/);
  assert.match(r.stderr, /but package\.json is 1\.17\.0-16: a new version meets the rule, so drop the entry/);

  root = fixture(t, automake({ engines: { 'slicc-kernel': '>=1.120.0' } }), withKnown);
  r = await run(root, ['--engines-floor', 'wasix-automake']);
  assert.equal(r.status, 1, 'an entry that no longer matches a violation fails');
  assert.match(r.stderr, /lists wasix-automake 1\.17\.0-15 \(homescoop#2441\) for @ai-ecoverse\/wasix-perl, which is no longer a violation: drop it from the entry/);
});

test('--all checks every live recipe and fails an ENGINES_FLOOR_KNOWN entry for a package that is not here', async (t) => {
  const root = fixture(t, { 'wasix-automake': AUTOMAKE['wasix-automake'], 'wasix-perl': AUTOMAKE['wasix-perl'], 'wasi-uv': checkoutManifest('wasi-uv'), 'wasix-python': checkoutManifest('wasix-python'), tool: tool('>=1.0.0', {}) }, withKnown);
  const r = await run(root, ['--engines-floor', '--all']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^package-meta: known: wasix-automake 1\.17\.0-15/m);
  assert.doesNotMatch(r.stdout, /^package-meta: known: wasi-uv/m);
  assert.match(r.stderr, /lists wasix-autoconf \(homescoop#2441\), which is no live package here: drop the entry/);
  assert.doesNotMatch(r.stderr, /wasi-uv/);
  assert.match(r.stdout, /^package-meta: FAIL 1 problem\(s\) in 5 package\(s\)/m);
  const usage = await run(root, ['--engines-floor']);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /--engines-floor \[--npm\] \(--all \| <package>\.\.\. \| <package> --manifest <package\.json>\)/);
  for (const args of [['--all', 'tool'], ['--all', '--manifest', 'x.json'], ['tool', 'wasi-uv', '--manifest', 'x.json'], ['tool', '--manifest'], ['tool', '--registry']]) {
    const bad = await run(root, ['--engines-floor', ...args]);
    assert.equal(bad.status, 2, args.join(' '));
  }
});

test('without --npm nothing reads npm: a pin that is not this checkout\'s version is deferred, so an unreachable registry cannot fail a build', async (t) => {
  const npm = await registry(t, { '/@ai-ecoverse%2fwasix-perl/5.42.0-22': { name: '@ai-ecoverse/wasix-perl', version: '5.42.0-22', engines: { 'slicc-kernel': '>=1.120.0' } } });
  const root = fixture(t, AUTOCONF, withKnown);
  const deferred = /^package-meta: deferred: wasix-autoconf: dependencies\["@ai-ecoverse\/wasix-perl"\] = "5\.42\.0-22" is not this checkout's @ai-ecoverse\/wasix-perl \(5\.42\.0-23\), so its engines\.slicc-kernel floor is read from npm in ladder-build's npm-parity job/m;
  for (const env of [{ npm_config_registry: npm.url }, {}]) {
    const r = await run(root, ['--engines-floor', 'wasix-autoconf'], env);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, deferred);
    assert.match(r.stdout, /^package-meta: known: wasix-autoconf 2\.72\.0-12 \(homescoop#2441\): .*wasix-m4/m);
    assert.doesNotMatch(r.stdout + r.stderr, /no longer a violation/, 'a deferred dependency the entry names is not stale');
    assert.match(r.stdout, /^package-meta: PASS 1 packages: .*, 1 known violation\(s\) listed in ENGINES_FLOOR_KNOWN, 1 pin\(s\) not at this checkout's version left to --npm$/m);
  }
  const pkg = { ...tool('>=1.10.0', { '@ai-ecoverse/wasix-perl': '5.42.0-22' }), version: '1.2.3-1', description: 'tool', license: 'MIT', files: ['LICENSE'], repository: { type: 'git', url: REPOSITORY, directory: 'packages/tool/package' }, homescoop: { recipe: 'tool', upstream: '1.2.3' } };
  const build = fixture(t, { tool: pkg, 'wasix-perl': AUTOCONF['wasix-perl'] });
  writeFileSync(join(build, 'packages', 'tool', 'package', 'LICENSE'), LICENSE);
  const r = await run(build, ['tool'], { npm_config_registry: npm.url });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^package-meta: deferred: tool: dependencies\["@ai-ecoverse\/wasix-perl"\] = "5\.42\.0-22"/m);
  assert.match(r.stdout, /^package-meta: PASS tool$/m);
  assert.deepEqual(npm.seen, [], 'the build mode and --engines-floor without --npm never fetch');
  const online = await run(build, ['--engines-floor', '--npm', 'tool'], { npm_config_registry: npm.url });
  assert.equal(online.status, 1);
  assert.match(online.stderr, /engines\.slicc-kernel ">=1\.10\.0" is below ">=1\.120\.0", the floor of its exact dependencies\["@ai-ecoverse\/wasix-perl"\] = "5\.42\.0-22" \(npm\)/);
});

test('--npm reads the deferred pins: a wasix-autoconf 2.72.0-12 that ENGINES_FLOOR_KNOWN lists passes with both its known dependencies', async (t) => {
  const npm = await registry(t, { '/@ai-ecoverse%2fwasix-perl/5.42.0-22': { name: '@ai-ecoverse/wasix-perl', version: '5.42.0-22', engines: { 'slicc-kernel': '>=1.120.0' } } });
  const root = fixture(t, AUTOCONF, withKnown);
  const r = await run(root, ['--engines-floor', '--npm', 'wasix-autoconf'], { npm_config_registry: npm.url });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /deferred/);
  assert.match(r.stdout, /^package-meta: known: wasix-autoconf 2\.72\.0-12 \(homescoop#2441\): .*is below ">=1\.120\.0", the floor of its exact dependencies\["@ai-ecoverse\/wasix-perl"\] = "5\.42\.0-22" \(npm\)/m);
  assert.match(r.stdout, /^package-meta: PASS 1 packages: .*, 2 known violation\(s\) listed in ENGINES_FLOOR_KNOWN$/m);
  assert.deepEqual(npm.seen, ['/@ai-ecoverse%2fwasix-perl/5.42.0-22']);
});

test('a wasix-perl range: the highest floor among the perls it takes today counts, in this checkout and on npm (NEGATIVE: the check skipped every range)', async (t) => {
  const PERL = '@ai-ecoverse/wasix-perl';
  const perl = (version, floor) => ({ name: PERL, version, ...(floor && { engines: { 'slicc-kernel': floor } }) });
  const autoconf = (floor) => ({ name: '@ai-ecoverse/wasix-autoconf', version: '2.73.0-2', ...(floor && { engines: { 'slicc-kernel': floor } }), dependencies: { [PERL]: perlSeries('5.42.3-1') } });
  const repo = (floor, here) => fixture(t, { 'wasix-autoconf': autoconf(floor), 'wasix-perl': here });
  const packument = (...perls) => registry(t, { '/@ai-ecoverse%2fwasix-perl': { name: PERL, versions: Object.fromEntries(perls.map((p) => [p.version, p])) } });
  const check = (root, npm) => run(root, ['--engines-floor', ...(npm ? ['--npm'] : []), 'wasix-autoconf'], npm ? { npm_config_registry: npm.url } : {});
  const old = perl('5.42.0-24', '>=1.300.0');
  const lowest = perl('5.42.3-1', '>=1.120.0');
  const later = perl('5.44.0-1', '>=1.206.0');

  let r = await check(repo('>=1.120.0', later));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /engines\.slicc-kernel ">=1\.120\.0" is below ">=1\.206\.0", the floor of @ai-ecoverse\/wasix-perl@5\.44\.0-1 \(packages\/wasix-perl\/package\/package\.json\), which its dependencies range takes: raise it to ">=1\.206\.0" or later/);

  r = await check(repo('>=1.206.0', old));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^package-meta: deferred: wasix-autoconf: dependencies\["@ai-ecoverse\/wasix-perl"\] is a range, so the engines\.slicc-kernel floors of the published versions it takes are read from npm/m);

  const npm = await packument(old, lowest, later, perl('5.42.4-1'), perl('5.46.0-1', '>=1.400.0'));
  for (const here of [lowest, old]) {
    r = await check(repo('>=1.120.0', here), npm);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /is below ">=1\.206\.0", the floor of @ai-ecoverse\/wasix-perl@5\.44\.0-1 \(npm\)/);
  }
  r = await check(repo(undefined, lowest), npm);
  assert.match(r.stderr, /engines\.slicc-kernel \(none\) is below ">=1\.206\.0"/);
  r = await check(repo('1.206.0', lowest), npm);
  assert.match(r.stderr, /engines\.slicc-kernel "1\.206\.0" is not a ">=X\.Y\.Z" floor to compare with @ai-ecoverse\/wasix-perl@5\.44\.0-1's ">=1\.206\.0"/);
  r = await check(repo('>=1.206.0', lowest), npm);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /deferred/);
  assert.deepEqual([...new Set(npm.seen)], ['/@ai-ecoverse%2fwasix-perl'], 'one request for all versions');

  r = await check(repo('>=1.206.0', old), await packument(old));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /its dependencies\["@ai-ecoverse\/wasix-perl"\] range takes no version that is in this checkout or on npm/);
  r = await check(repo('>=1.206.0', lowest), await packument(perl('5.44.0-1', '^1.206.0')));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /@ai-ecoverse\/wasix-perl@5\.44\.0-1 engines\.slicc-kernel "\^1\.206\.0" \(npm\) is not a ">=X\.Y\.Z" floor/);
  r = await check(repo('>=1.206.0', lowest), { url: 'http://127.0.0.1:9/' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot read which @ai-ecoverse\/wasix-perl its dependencies range takes: GET http:\/\/127\.0\.0\.1:9\/@ai-ecoverse%2fwasix-perl: /);
});

test('--manifest checks the built package.json in place of the checkout\'s', async (t) => {
  const uv = checkoutManifest('wasi-uv');
  let root = fixture(t, { 'wasi-uv': uv, 'wasix-python': WASIX_PYTHON_MAIN });
  const built = join(root, 'built-package.json');
  writeFileSync(built, JSON.stringify({ ...uv, dependencies: { '@ai-ecoverse/wasix-python': '3.15.2-2' }, engines: { 'slicc-kernel': '>=1.104.1' } }));
  let r = await run(root, ['--engines-floor', '--npm', 'wasi-uv', '--manifest', built]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /engines\.slicc-kernel ">=1\.104\.1" is below ">=1\.195\.29"/);
  writeFileSync(built, JSON.stringify({ ...uv, dependencies: { '@ai-ecoverse/wasix-python': '3.15.2-2' }, engines: { 'slicc-kernel': '>=1.195.29' } }));
  r = await run(root, ['--engines-floor', '--npm', 'wasi-uv', '--manifest', built]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stderr, /is below/);
  root = fixture(t, automake({}), withKnown);
  writeFileSync(built, JSON.stringify({ ...AUTOMAKE['wasix-automake'], version: '1.17.0-16' }));
  r = await run(root, ['--engines-floor', '--npm', 'wasix-automake', '--manifest', built]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /lists wasix-automake 1\.17\.0-15 \(homescoop#2441\), but package\.json is 1\.17\.0-16/);
  r = await run(root, ['--engines-floor', '--npm', 'wasi-uv', '--manifest', join(root, 'nope.json')]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /missing .*nope\.json/);
});

test('ladder-build\'s npm-parity job runs the --npm half on the built tarball\'s package.json through gate.mjs, and host-run.sh never passes --npm', () => {
  const yml = readFileSync(join(scripts, '..', '.github', 'workflows', 'ladder-build.yml'), 'utf8');
  const job = yml.slice(yml.indexOf('\n  npm-parity:\n'), yml.indexOf('\n  test:\n'));
  assert.ok(job.length > 100, 'the npm-parity job is in ladder-build.yml');
  assert.match(job, /tar -xzOf \.homescoop-out\/package\.tgz package\/package\.json > "\$manifest"\n\s*node scripts\/gate\.mjs package-meta -- node scripts\/check-package-meta\.mjs --engines-floor --npm "\$PKG" --manifest "\$manifest"/);
  assert.match(job, /PKG: \$\{\{ matrix\.package \}\}/);
  const hostRun = readFileSync(join(scripts, 'host-run.sh'), 'utf8');
  assert.match(hostRun, /check-package-meta\.mjs" "\$name"/);
  assert.doesNotMatch(hostRun, /--npm/);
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
