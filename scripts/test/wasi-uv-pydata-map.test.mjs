/**
 * Keeps scripts/homescoop-pydata-map.json aligned with native py-*
 * packages (those that declare slicc.python.requires.abi) and with
 * wasix-python's `_slicc_pip.HOMESCOOP_PIP_NATIVE` (same PyPI keys).
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { MAP, PATCH, PATCH_URL, TABLE, baked, driftErrors, fileAdded } from '../../packages/wasi-uv/cert/lib/natives.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const mapPath = join(root, 'scripts/homescoop-pydata-map.json');
const pipMod = join(root, 'packages/wasix-python/stdlib/_slicc_pip.py');

/** PyPI distribution name for a homescoop py-* recipe dir. */
function pypiName(dir) {
  const bare = dir.replace(/^py-/, '');
  if (bare === 'pillow') return 'pillow';
  if (bare === 'python-dateutil') return 'python-dateutil';
  return bare;
}

function nativePyDirs() {
  const packages = join(root, 'packages');
  return readdirSync(packages)
    .filter((d) => d.startsWith('py-'))
    .filter((d) => {
      const pj = join(packages, d, 'package/package.json');
      let data;
      try {
        data = JSON.parse(readFileSync(pj, 'utf8'));
      } catch {
        return false;
      }
      const abi = data?.slicc?.python?.requires?.abi;
      return typeof abi === 'string' && /^cp\d+$/.test(abi);
    })
    .sort();
}

test('homescoop-pydata-map.json lists every ABI-native py-* under its PyPI name', () => {
  const map = JSON.parse(readFileSync(mapPath, 'utf8'));
  assert.equal(map.version, 1);
  assert.equal(map.catalog.id, 'pydata');
  assert.match(map.messageTemplate, /\{pypi\}/);
  assert.match(map.messageTemplate, /\{npm\}/);

  const byPypi = new Map(Object.entries(map.packages));
  const natives = nativePyDirs();
  assert.ok(natives.length >= 7, `expected native py-* dirs, got ${natives.join(',')}`);

  for (const dir of natives) {
    const name = pypiName(dir);
    const entry = byPypi.get(name);
    assert.ok(entry, `map missing PyPI key "${name}" for ${dir}`);
    assert.equal(entry.kind, 'native');
    assert.equal(entry.npm, `@ai-ecoverse/${dir}`);
  }

  for (const [name, entry] of byPypi) {
    assert.equal(entry.kind, 'native', name);
    const dir = entry.npm.replace('@ai-ecoverse/', '');
    assert.ok(natives.includes(dir), `map has ${name} → ${entry.npm} but ${dir} is not an ABI-native py-*`);
  }
});

test('pydata catalog members point at catalog id pydata; matplotlib deps do not', () => {
  const map = JSON.parse(readFileSync(mapPath, 'utf8'));
  for (const name of ['numpy', 'scipy', 'pandas', 'matplotlib']) {
    assert.equal(map.packages[name].catalog, 'pydata', name);
  }
  for (const name of ['pillow', 'contourpy', 'kiwisolver']) {
    assert.equal(map.packages[name].catalog, null, name);
  }
});

function pipNatives() {
  assert.ok(existsSync(pipMod), `_slicc_pip.py missing at ${pipMod}`);
  const r = spawnSync(
    'python3',
    [
      '-c',
      `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(root, 'packages/wasix-python/stdlib'))})
import _slicc_pip as g
print(json.dumps({k: {"npm": v["npm"], "catalog": v["catalog"]} for k, v in g.HOMESCOOP_PIP_NATIVE.items()}))
`,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout.trim());
}

test('wasix-python _slicc_pip.HOMESCOOP_PIP_NATIVE matches the shared map keys/npm/catalog', () => {
  const pip = pipNatives();
  const map = JSON.parse(readFileSync(mapPath, 'utf8')).packages;
  assert.deepEqual(Object.keys(pip).sort(), Object.keys(map).sort(), 'PyPI key sets differ');
  for (const [name, entry] of Object.entries(map)) {
    assert.deepEqual(pip[name], { npm: entry.npm, catalog: entry.catalog }, name);
  }
});

const uvPatch = () => readFileSync(PATCH_URL, 'utf8');
const mapCopy = () => JSON.parse(readFileSync(mapPath, 'utf8'));

test("wasi-uv's 0007 bakes every map name with the map's message, so uv and pip refuse the same names", () => {
  const patch = uvPatch();
  assert.deepEqual(driftErrors(patch), []);
  const rows = baked(patch);
  assert.deepEqual(rows.map(([name]) => name), Object.keys(MAP.packages), 'in the map order');
  assert.deepEqual(rows.map(([name]) => name).sort(), Object.keys(pipNatives()).sort(), "the names _slicc_pip.py refuses");
  const numpy = new Map(rows).get('numpy');
  assert.equal(numpy.split('\n').length, 3);
  assert.match(numpy, /^`numpy` has no WASIX wheel on PyPI/);
  assert.match(numpy, /^Install Python data tools \(pydata\) from seven's Install\/Update, or: pnpm add -g @ai-ecoverse\/py-numpy$/m);
  assert.match(new Map(rows).get('bcrypt'), /^Install: pnpm add -g @ai-ecoverse\/py-bcrypt$/m, 'a name in no catalog names only its npm package');
  assert.doesNotMatch(rows.map(([, text]) => text).join('\n'), /^error: |\{\w+\}/m, "uv prints its own error: header, and no placeholder is left");
});

test('NEGATIVE: the drift check fails a map name 0007 lacks, a name the map dropped, another npm id, hint or template', () => {
  const patch = uvPatch();
  const added = mapCopy();
  added.packages.pyyaml = { npm: '@ai-ecoverse/py-pyyaml', catalog: null, kind: 'native' };
  assert.match(driftErrors(patch, added).join('\n'), /does not refuse pyyaml, which the map lists/);
  const dropped = mapCopy();
  delete dropped.packages.bcrypt;
  assert.match(driftErrors(patch, dropped).join('\n'), /refuses bcrypt, which the map does not list/);
  const moved = mapCopy();
  moved.packages.scipy.npm = '@ai-ecoverse/py-scipy-next';
  assert.match(driftErrors(patch, moved).join('\n'), /message for scipy is not the map's/);
  const hint = mapCopy();
  hint.catalog.installHint = 'Install/Update → Python data tools (pydata)';
  assert.equal(driftErrors(patch, hint).length, 4, 'every pydata member');
  const template = mapCopy();
  template.messageTemplate = template.messageTemplate.replace('--no-deps', '--no-dependencies');
  assert.equal(driftErrors(patch, template).length, Object.keys(MAP.packages).length);
  const twice = driftErrors(patch.replace('+        "scipy",\n', '+        "numpy",\n')).join('\n');
  assert.match(twice, /does not refuse scipy, which the map lists/);
  assert.match(twice, /lists a name twice/);
});

test('NEGATIVE: the series of the published 0.13.15-2 has no 0007, and the drift check fails it', () => {
  const series = readdirSync(join(root, 'packages/wasi-uv')).filter((f) => /^\d{4}-.*\.patch$/.test(f)).sort();
  assert.equal(series.at(-1), PATCH, 'applied last, after 0006');
  const before = series.filter((f) => f !== PATCH).map((f) => readFileSync(join(root, 'packages/wasi-uv', f), 'utf8')).join('\n');
  assert.deepEqual(driftErrors(before), [`${PATCH} adds no ${TABLE} with a NATIVE table`]);
  assert.deepEqual(driftErrors(''), [`${PATCH} adds no ${TABLE} with a NATIVE table`]);
});

test('0007 refuses on WASI only, before the sdist is fetched for an install and next to both NoBuild guards; editable and first-party sources still build', () => {
  const patch = uvPatch();
  const guard = '+        self.homescoop_native(source)?;\n';
  assert.equal(patch.split(guard).length - 1, 3, 'three guards');
  assert.ok(patch.includes(`     ) -> Result<BuiltWheelMetadata, Error> {\n${guard}         let built_wheel_metadata = match &source {\n`), 'download_and_build, before the sdist is fetched');
  assert.ok(patch.includes(`             }\n         }\n \n${guard}+\n         // Build into a temporary directory, to prevent partial builds.\n`), "build_distribution, right after upstream's NoBuild guard");
  assert.ok(patch.includes(`             };\n         }\n \n${guard}+\n         // Ensure that the _installed_ Python version is compatible with the \`requires-python\`\n`), "build_metadata, right after its NoBuild guard, before a build environment");
  const rust = fileAdded(patch, TABLE);
  assert.match(rust, /^        if !cfg!\(target_os = "wasi"\) \|\| source\.is_editable\(\) \|\| self\.is_first_party\(source\) \{\n            return Ok\(\(\)\);$/m);
  assert.match(rust, /NATIVE\.iter\(\)\.find\(\|\(pypi, _\)\| \*pypi == name\.as_str\(\)\)/, "by uv's normalized PackageName");
  assert.match(patch, /^\+    #\[error\("\{0\}"\)\]\n\+    HomescoopNative\(&'static str\),$/m, 'a dedicated Error variant');
  assert.match(patch, /^             \| Self::NoBuildPackage\(_\)\n\+            \| Self::HomescoopNative\(_\)$/m, 'a user failure (exit 1), as NoBuild is');
  assert.match(patch, /^\+mod homescoop;$/m);
});

test("the map's PyPI names are PEP 503 normalized, as uv's PackageName compares them", () => {
  for (const name of Object.keys(MAP.packages)) {
    assert.equal(name, name.toLowerCase().replace(/[-_.]+/g, '-'), name);
  }
});
