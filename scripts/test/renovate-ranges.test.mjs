import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recipePins } from './renovate-pins.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const renovate = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
const before = JSON.parse(readFileSync(join(root, 'scripts/test/fixtures/renovate/main-b3c71d32.json'), 'utf8'));
const mainBeforeMemoryPeak = JSON.parse(readFileSync(join(root, 'scripts/test/fixtures/renovate/main-84494621.json'), 'utf8'));
const mainBeforeOwnPinAge = JSON.parse(readFileSync(join(root, 'scripts/test/fixtures/renovate/main-e308c231.json'), 'utf8'));
const mainBeforeGroup = JSON.parse(readFileSync(join(root, 'scripts/test/fixtures/renovate/main-4f666871.json'), 'utf8'));
const mainBeforeDates = JSON.parse(readFileSync(join(root, 'scripts/test/fixtures/renovate/main-4009acb4.json'), 'utf8'));

const PRESET_NPM_RANGE_STRATEGY = 'pin';
const RENOVATE_AGE_BEHAVIOUR = 'timestamp-required';
const PRESET_GROUPS = [
  {
    matchPackageNames: ['@ai-ecoverse/slicc-shared-web', 'ai-ecoverse/slicc-shared-web'],
    groupName: 'slicc-shared-web',
  },
];
const MODELLED = new Set([
  'matchManagers',
  'matchFileNames',
  'matchPackageNames',
  'matchDepNames',
  'matchUpdateTypes',
  'matchCurrentValue',
  'matchDatasources',
  'matchDepTypes',
]);

function glob(pattern) {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      re += '.*';
      i++;
      if (pattern[i + 1] === '/') i++;
    } else if (c === '*') re += '[^/]*';
    else if (c === '{' || c === '}') re += c === '{' ? '(?:' : ')';
    else if (c === ',') re += '|';
    else re += c.replace(/[.+?^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

function pattern(p) {
  if (p.length > 2 && p.startsWith('/') && p.endsWith('/')) return new RegExp(p.slice(1, -1));
  return glob(p);
}

function matchList(list, value) {
  const neg = list.filter((p) => p.startsWith('!')).map((p) => pattern(p.slice(1)));
  const pos = list.filter((p) => !p.startsWith('!')).map(pattern);
  if (neg.some((r) => r.test(value))) return false;
  return pos.length === 0 || pos.some((r) => r.test(value));
}

function matches(rule, dep) {
  for (const key of Object.keys(rule).filter((k) => k.startsWith('match'))) {
    if (!MODELLED.has(key)) throw new Error(`renovate-ranges: ${key} is not modelled; teach this test`);
  }
  if (rule.matchManagers && !rule.matchManagers.includes(dep.manager)) return false;
  if (rule.matchDatasources && !rule.matchDatasources.includes(dep.datasource ?? 'npm')) return false;
  if (rule.matchDepTypes && !rule.matchDepTypes.includes(dep.depType)) return false;
  if (rule.matchFileNames && !rule.matchFileNames.some((p) => glob(p).test(dep.file))) return false;
  if (rule.matchPackageNames && !matchList(rule.matchPackageNames, dep.packageName ?? dep.name)) return false;
  if (rule.matchDepNames && !matchList(rule.matchDepNames, dep.name)) return false;
  if (rule.matchUpdateTypes && !rule.matchUpdateTypes.includes(dep.updateType)) return false;
  if (rule.matchCurrentValue && !pattern(rule.matchCurrentValue).test(dep.value)) return false;
  return true;
}

function branchName(dep, groupName, prefix) {
  if (!groupName) return `renovate/${prefix}${dep.name.replace('@', '').replace(/\//g, '-').toLowerCase()}-<major>.x`;
  const slug = groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `renovate/${prefix}${dep.updateType === 'major' ? 'major-' : ''}${slug}`;
}

function resolve(dep, config = renovate) {
  let rangeStrategy = PRESET_NPM_RANGE_STRATEGY;
  let automerge = true;
  let enabled = true;
  let minimumReleaseAge;
  let minimumReleaseAgeBehaviour = RENOVATE_AGE_BEHAVIOUR;
  let groupName;
  let additionalBranchPrefix = '';
  for (const rule of [...PRESET_GROUPS, ...config.packageRules]) {
    if (!matches(rule, dep)) continue;
    if ('rangeStrategy' in rule) rangeStrategy = rule.rangeStrategy;
    if ('automerge' in rule) automerge = rule.automerge;
    if ('enabled' in rule) enabled = rule.enabled;
    if ('minimumReleaseAge' in rule) minimumReleaseAge = rule.minimumReleaseAge;
    if ('minimumReleaseAgeBehaviour' in rule) minimumReleaseAgeBehaviour = rule.minimumReleaseAgeBehaviour;
    if ('groupName' in rule) groupName = rule.groupName;
    if ('additionalBranchPrefix' in rule) additionalBranchPrefix = rule.additionalBranchPrefix;
  }
  return { rangeStrategy, automerge, enabled, minimumReleaseAge, minimumReleaseAgeBehaviour, groupName, branch: branchName(dep, groupName, additionalBranchPrefix) };
}

const UPDATE_TYPES = ['patch', 'minor', 'major', 'pin', 'bump'];

function updated(config) {
  const out = [];
  for (const d of deps.filter((x) => x.name.startsWith('@ai-ecoverse/'))) {
    for (const updateType of UPDATE_TYPES) {
      if (resolve({ ...d, updateType }, config).enabled) out.push(`${d.file} ${d.name} ${d.value} ${updateType}`);
    }
  }
  return out;
}

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

function entries(file, m) {
  const out = [];
  for (const type of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [name, value] of Object.entries(m[type] || {})) out.push({ manager: 'npm', file, name, value });
  }
  return out;
}

function shipped() {
  const out = [];
  for (const dir of readdirSync(join(root, 'packages')).sort()) {
    const file = `packages/${dir}/package/package.json`;
    if (!existsSync(join(root, file))) continue;
    out.push(...entries(file, JSON.parse(readFileSync(join(root, file), 'utf8'))));
  }
  return out;
}

const FROZEN = {
  'packages/xz/package/package.json': 'scripts/test/fixtures/renovate/xz-5.8.4-7-package.json',
};

function closedDeps(file) {
  if (!FROZEN[file]) return deps;
  return entries(file, JSON.parse(readFileSync(join(root, FROZEN[file]), 'utf8')));
}

const deps = shipped();
const ranges = deps.filter((d) => /^>=\S+ <\S+$/.test(d.value));
const pins = deps.filter((d) => d.name.startsWith('@ai-ecoverse/') && EXACT.test(d.value));

const ours = deps.filter((d) => d.name.startsWith('@ai-ecoverse/'));
const others = deps.filter((d) => !d.name.startsWith('@ai-ecoverse/'));

test('the shipped manifests have exact @ai-ecoverse pins, >= < ranges and other dependencies to check', () => {
  assert.ok(pins.length > 0, 'no exact @ai-ecoverse pin in packages/*/package/package.json');
  assert.ok(ranges.length > 0, 'no >= < range in packages/*/package/package.json');
  assert.ok(others.length > 0, 'no non-@ai-ecoverse dependency in packages/*/package/package.json');
});

test('Renovate never updates an @ai-ecoverse dependency in a shipped manifest: a re-pin without a new -N fails npm-parity', () => {
  assert.deepEqual(updated(renovate), []);
});

const CLOSED = [
  ['wasm-clang', '@ai-ecoverse/wasix-sysroot', 1702],
  ['wasm-clang', '@ai-ecoverse/wasm-binaryen', 1703],
  ['wasm-emscripten', '@ai-ecoverse/wasm-binaryen', 1703],
  ['wasm-emscripten', '@ai-ecoverse/wasm-clang', 1707],
  ['xz', '@ai-ecoverse/wasm-coreutils', 1708],
  ['wasi-uv', '@ai-ecoverse/wasix-python', 1709],
];

test('NEGATIVE: main\'s renovate.json before this change lets the closed re-pins through, and this one does not', () => {
  assert.ok(updated(before).length > 0);
  for (const [pkg, name, pr] of CLOSED) {
    const file = `packages/${pkg}/package/package.json`;
    const d = closedDeps(file).find((x) => x.file === file && x.name === name);
    assert.ok(d, `#${pr}: ${file} no longer depends on ${name}`);
    const old = resolve({ ...d, updateType: 'patch' }, before);
    assert.equal(old.enabled, true, `#${pr} ${file} ${name}`);
    assert.equal(old.automerge, true, `#${pr} ${file} ${name}`);
    assert.equal(resolve({ ...d, updateType: 'patch' }).enabled, false, `#${pr} ${file} ${name}`);
  }
});

test('the other dependencies of a shipped manifest never get the shared preset\'s pin (#1700): rangeStrategy is replace', () => {
  for (const d of others) {
    for (const updateType of ['patch', 'minor', 'major']) {
      assert.equal(resolve({ ...d, updateType }).rangeStrategy, 'replace', `${d.file} ${d.name} ${d.value}`);
    }
  }
});

test('the root package.json devDependencies keep updating with the shared preset\'s pin and automerge', () => {
  const m = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const names = Object.keys(m.devDependencies || {}).filter((n) => n !== 'slicc-kernel-negative');
  assert.ok(names.some((n) => n.startsWith('@ai-ecoverse/')), 'no @ai-ecoverse devDependency in the root package.json');
  for (const name of names) {
    for (const updateType of ['patch', 'minor']) {
      const r = resolve({ manager: 'npm', file: 'package.json', name, value: m.devDependencies[name], updateType });
      assert.equal(r.enabled, true, `${name} ${updateType}`);
      assert.equal(r.rangeStrategy, PRESET_NPM_RANGE_STRATEGY, name);
      assert.equal(r.automerge, true, `${name} ${updateType}`);
    }
  }
});

const LADDER_BUILD = '.github/workflows/ladder-build.yml';
const MEMORY_PEAK = 'ai-ecoverse/slicc-shared-web/.github/actions/memory-peak';
const PIPELINE = 'ai-ecoverse/slicc-shared-web/.github/workflows/pipeline.yml';

function workflowDeps() {
  const out = [];
  for (const name of readdirSync(join(root, '.github/workflows')).filter((f) => /^ladder-.*\.ya?ml$/.test(f)).sort()) {
    const file = `.github/workflows/${name}`;
    const text = readFileSync(join(root, file), 'utf8');
    for (const [, ref] of text.matchAll(/^\s*-?\s*uses:\s*['"]?([^\s'"#]+)/gm)) {
      if (ref.startsWith('./') || ref.startsWith('docker://') || !ref.includes('@')) continue;
      const [target, value] = ref.split('@');
      const [owner, repo, ...rest] = target.split('/');
      const path = rest.join('/');
      const depType = /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path) ? 'workflow' : 'action';
      out.push({ manager: 'github-actions', datasource: 'github-tags', file, name: `${owner}/${repo}`, target, value, depType });
    }
  }
  return out;
}

const actions = workflowDeps();
const memoryPeak = actions.filter((d) => d.target === MEMORY_PEAK);
const pipeline = actions.filter((d) => d.target === PIPELINE);

function branchAutomerges(updates, config) {
  return updates.every((u) => resolve(u, config).automerge);
}

test('ladder-build.yml has memory-peak steps and the pipeline.yml pin, both named ai-ecoverse/slicc-shared-web', () => {
  assert.ok(memoryPeak.length > 0, `no ${MEMORY_PEAK} step in ${LADDER_BUILD}`);
  assert.ok(memoryPeak.every((d) => d.file === LADDER_BUILD && d.depType === 'action' && d.name === 'ai-ecoverse/slicc-shared-web'));
  assert.equal(pipeline.length, 1, `${PIPELINE} pin in ${LADDER_BUILD}`);
  assert.equal(pipeline[0].depType, 'workflow');
  assert.equal(pipeline[0].name, 'ai-ecoverse/slicc-shared-web');
});

test('memory-peak minors and patches automerge; its majors stay manual', () => {
  for (const d of memoryPeak) {
    for (const updateType of ['minor', 'patch']) {
      const r = resolve({ ...d, updateType });
      assert.equal(r.enabled, true, `${d.target}@${d.value} ${updateType}`);
      assert.equal(r.automerge, true, `${d.target}@${d.value} ${updateType}`);
    }
    assert.equal(resolve({ ...d, updateType: 'major' }).automerge, false, `${d.target}@${d.value} major`);
    assert.equal(resolve({ ...d, updateType: 'digest' }).automerge, false, `${d.target}@${d.value} digest`);
  }
});

test('every other action and pin in the ladder workflows stays manual, the pipeline.yml pin included', () => {
  const others = actions.filter((d) => d.target !== MEMORY_PEAK);
  assert.ok(others.some((d) => d.target === PIPELINE));
  assert.ok(others.some((d) => d.name === 'actions/checkout'));
  const armed = [];
  for (const d of others) {
    for (const updateType of ['patch', 'minor', 'major', 'digest']) {
      if (resolve({ ...d, updateType }).automerge) armed.push(`${d.file} ${d.target}@${d.value} ${updateType}`);
    }
  }
  assert.deepEqual(armed, []);
});

test('the pipeline.yml pin keeps getting its minors and patches offered, by hand: a major moves in its own pull request', () => {
  assert.equal(pipeline.length, 1);
  for (const updateType of ['minor', 'patch']) {
    const r = resolve({ ...pipeline[0], updateType });
    assert.equal(r.enabled, true, `${pipeline[0].target}@${pipeline[0].value} ${updateType}`);
    assert.equal(r.automerge, false, `${pipeline[0].target}@${pipeline[0].value} ${updateType}`);
  }
  const off = { ...renovate, packageRules: [...renovate.packageRules, { matchFileNames: ['.github/workflows/ladder-*.yml'], enabled: false }] };
  assert.equal(resolve({ ...pipeline[0], updateType: 'minor' }, off).enabled, false);
});

const rootManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

function rootDev(name) {
  const value = rootManifest.devDependencies[name];
  assert.ok(value, `no ${name} devDependency in the root package.json`);
  const alias = /^npm:(@?[^@]+)@/.exec(value);
  return { manager: 'npm', file: 'package.json', name, packageName: alias ? alias[1] : name, value, depType: 'devDependencies' };
}

const tooling = rootDev('@ai-ecoverse/slicc-shared-web');
const certAlias = rootDev('slicc-shared-web-cert');
const GROUP = 'slicc-shared-web';
const COMBINED = 'renovate/slicc-shared-web';
const MEMORY_PEAK_BRANCH = 'renovate/actions-slicc-shared-web';

function branches(updates, config) {
  const out = new Map();
  for (const u of updates) {
    const { branch } = resolve(u, config);
    if (!out.has(branch)) out.set(branch, []);
    out.get(branch).push(u.target ?? u.name);
  }
  return out;
}

function release(updateType) {
  return [...memoryPeak, ...pipeline, tooling].map((d) => ({ ...d, updateType }));
}

test('the pipeline.yml pin and the root @ai-ecoverse/slicc-shared-web devDependency resolve to one group and one branch, renovate/slicc-shared-web', () => {
  assert.equal(pipeline.length, 1);
  for (const updateType of ['minor', 'patch']) {
    const pin = { ...pipeline[0], updateType };
    const npm = { ...tooling, updateType };
    assert.ok(renovate.packageRules.some((r) => r.groupName === GROUP && matches(r, pin) && matches(r, npm)), `renovate.json groups both itself, not only the shared preset (${updateType})`);
    for (const d of [pin, npm]) {
      const r = resolve(d);
      assert.equal(r.groupName, GROUP, `${d.target ?? d.name} ${updateType}`);
      assert.equal(r.branch, COMBINED, `${d.target ?? d.name} ${updateType}`);
    }
  }
});

test('memory-peak keeps its own branch, renovate/actions-slicc-shared-web, and its automerge', () => {
  for (const d of memoryPeak) {
    for (const updateType of ['minor', 'patch']) {
      const r = resolve({ ...d, updateType });
      assert.equal(r.branch, MEMORY_PEAK_BRANCH, `${d.target}@${d.value} ${updateType}`);
      assert.notEqual(r.branch, resolve({ ...pipeline[0], updateType }).branch, `${d.target}@${d.value} ${updateType}`);
      assert.equal(r.automerge, true, `${d.target}@${d.value} ${updateType}`);
    }
  }
});

test('the combined branch stays manual, because it moves ladder-build.yml; the memory-peak branch automerges', () => {
  for (const updateType of ['minor', 'patch']) {
    const byBranch = branches(release(updateType), renovate);
    assert.deepEqual([...byBranch.keys()].sort(), [COMBINED, MEMORY_PEAK_BRANCH].sort(), updateType);
    assert.deepEqual(byBranch.get(COMBINED).sort(), [PIPELINE, tooling.name].sort(), updateType);
    assert.ok(byBranch.get(MEMORY_PEAK_BRANCH).every((t) => t === MEMORY_PEAK), updateType);
    const combined = [...pipeline, tooling].map((d) => ({ ...d, updateType }));
    assert.equal(branchAutomerges(combined, renovate), false, updateType);
    assert.equal(branchAutomerges(memoryPeak.map((d) => ({ ...d, updateType })), renovate), true, updateType);
    assert.equal(branchAutomerges([{ ...tooling, updateType }], renovate), true, `${updateType}: the devDependency alone, when the pin has already moved`);
  }
});

test('the slicc-shared-web-cert alias (npm:@ai-ecoverse/slicc-shared-web@1.x) is left as it was', () => {
  assert.match(certAlias.value, /^npm:@ai-ecoverse\/slicc-shared-web@1\./);
  assert.equal(certAlias.packageName, '@ai-ecoverse/slicc-shared-web');
  for (const updateType of ['minor', 'patch']) {
    const d = { ...certAlias, updateType };
    assert.deepEqual(resolve(d), resolve(d, mainBeforeGroup), updateType);
    assert.ok(!renovate.packageRules.some((r) => r.groupName === GROUP && matches(r, d)), updateType);
  }
});

test('NEGATIVE: main\'s renovate.json before this change puts the pipeline.yml pin and the devDependency on different branches (#2350/#2362, #2372, #2376, #2398)', () => {
  for (const updateType of ['minor', 'patch']) {
    const pin = resolve({ ...pipeline[0], updateType }, mainBeforeGroup);
    const npm = resolve({ ...tooling, updateType }, mainBeforeGroup);
    assert.equal(pin.branch, MEMORY_PEAK_BRANCH, updateType);
    assert.equal(npm.branch, COMBINED, updateType);
    assert.notEqual(pin.branch, npm.branch, updateType);
    assert.ok(!mainBeforeGroup.packageRules.some((r) => r.groupName === GROUP), updateType);
    const byBranch = branches(release(updateType), mainBeforeGroup);
    assert.deepEqual(byBranch.get(COMBINED), [tooling.name], updateType);
    assert.ok(byBranch.get(MEMORY_PEAK_BRANCH).includes(PIPELINE), updateType);
  }
});

test('NEGATIVE: main\'s renovate.json before this change leaves memory-peak manual (#1715, #1734, #1742, #1745, #1753), and the pipeline.yml pin stays manual on both', () => {
  for (const d of memoryPeak) {
    for (const updateType of ['minor', 'patch']) {
      assert.equal(resolve({ ...d, updateType }, mainBeforeMemoryPeak).automerge, false, `${d.target}@${d.value} ${updateType}`);
      assert.equal(resolve({ ...d, updateType }).automerge, true, `${d.target}@${d.value} ${updateType}`);
    }
  }
  for (const d of pipeline) {
    for (const updateType of ['minor', 'patch']) {
      assert.equal(resolve({ ...d, updateType }, mainBeforeMemoryPeak).automerge, false, `${d.target}@${d.value} ${updateType}`);
      assert.equal(resolve({ ...d, updateType }).automerge, false, `${d.target}@${d.value} ${updateType}`);
    }
  }
});

const PRESET_OWN_RELEASE_AGE = '1 hour';

test('our own workflow pins (the pipeline.yml pin and memory-peak) wait the preset\'s 1 hour, not the 3 days of other actions', () => {
  for (const d of [...pipeline, ...memoryPeak]) {
    for (const updateType of ['minor', 'patch']) {
      const age = resolve({ ...d, updateType }).minimumReleaseAge;
      assert.ok(age === undefined || age === PRESET_OWN_RELEASE_AGE, `${d.target}@${d.value} ${updateType} waits ${age}`);
    }
  }
  const checkout = actions.find((d) => d.name === 'actions/checkout');
  assert.equal(resolve({ ...checkout, updateType: 'minor' }).minimumReleaseAge, '3 days', 'other actions keep their 3 days');
});

test('NEGATIVE: main\'s renovate.json before this change holds the pipeline.yml pin 3 days, so it trailed the 1-hour devDependency (v3.3.2 vs 3.5.3)', () => {
  for (const updateType of ['minor', 'patch']) {
    assert.equal(resolve({ ...pipeline[0], updateType }, mainBeforeOwnPinAge).minimumReleaseAge, '3 days', updateType);
  }
});

const DATED = {
  'github-releases': 'published_at of the GitHub release',
  'github-tags': 'the date GitHub gives for the tag or its commit',
  'gitlab-releases': 'released_at of the GitLab release',
  'gitlab-tags': 'created_at of the tagged commit, from the GitLab API',
  npm: 'the version\'s entry in time in the packument',
  pypi: 'the earliest upload_time of the version\'s files',
  crate: 'pubtime in the crates.io index, or created_at from its API',
  cpan: 'the release\'s date in MetaCPAN\'s API',
  'golang-version': 'the release\'s Date in golang/website',
  'python-version': 'release_date in python.org\'s downloads API',
  'ruby-version': 'the release\'s date on ruby-lang.org',
  'rust-version': 'the date in the release manifest\'s path',
  'custom.bind': 'the release directory\'s time in ISC\'s listing',
  'custom.binutils': 'the tarball\'s file time in the kernel.org mirror\'s listing',
  'custom.curl': 'published_at of the GitHub release',
  'custom.curl-cacert': 'the day in the file name',
  'custom.file': 'the tarball\'s file time in astron.com\'s listing',
  'custom.freetype': 'created_at of the tag, from the GitLab API',
  'custom.git': 'the tarball\'s file time in kernel.org\'s listing',
  'custom.gnu': 'the tarball\'s file time in the kernel.org mirror\'s listing',
  'custom.gnupg': 'the tarball\'s file time in gnupg.org\'s listing',
  'custom.google-cloud-sdk': 'timeCreated of the archive in Google\'s bucket',
  'custom.openssh': 'the day in the release notes',
  'custom.sqlite': 'the day in SQLite\'s release history',
  'custom.tzdata': 'the tarball\'s file time in IANA\'s listing',
  'custom.which': 'the tarball\'s file time in the kernel.org mirror\'s listing',
  'custom.zig': 'the release\'s date in ziglang.org\'s index',
};
const DATED_GIT_TAGS = {
  'https://gitlab.com/': 'Renovate reads a gitlab.com repository\'s tags through the GitLab API, not git ls-remote',
};

function hasDates({ datasource, packageName }) {
  if (datasource === 'git-tags') return Object.keys(DATED_GIT_TAGS).some((host) => packageName.startsWith(host));
  return datasource in DATED;
}

const recipes = recipePins(renovate).map((d) => ({ ...d, file: d.packageFile, name: d.depName, value: d.currentValue }));
const dated = recipes.filter(hasDates);
const undated = recipes.filter((d) => !hasDates(d));

test('every datasource a recipe uses gives release dates (DATED, DATED_GIT_TAGS), or its updates get a PR without one and never automerge', () => {
  assert.ok(undated.length > 0, 'no recipe reads a datasource without dates');
  for (const d of undated) {
    for (const updateType of ['patch', 'minor', 'major']) {
      const r = resolve({ ...d, updateType });
      assert.equal(r.minimumReleaseAgeBehaviour, 'timestamp-optional', `${d.file}: ${d.datasource} ${d.name} gives no release date, so a ${updateType} would never get a PR; give it dates or cover it in renovate.json`);
      assert.equal(r.automerge, false, `${d.file}: ${d.datasource} ${d.name} ${updateType} would automerge at any age`);
    }
  }
});

test('a datasource with dates keeps the preset\'s 7 days (14 for a major), a required date and its automerge', () => {
  const without = { ...renovate, packageRules: renovate.packageRules.filter((rule) => !('minimumReleaseAgeBehaviour' in rule)) };
  assert.equal(without.packageRules.length, renovate.packageRules.length - 1);
  for (const d of dated) {
    for (const updateType of ['patch', 'minor', 'major']) {
      const r = resolve({ ...d, updateType });
      assert.equal(r.minimumReleaseAgeBehaviour, RENOVATE_AGE_BEHAVIOUR, `${d.file} ${d.name} ${updateType}`);
      assert.equal(r.minimumReleaseAge, undefined, `${d.file} ${d.name} ${updateType}: renovate.json overrides the preset's age`);
      assert.deepEqual(r, resolve({ ...d, updateType }, without), `${d.file} ${d.name} ${updateType}: the rule for datasources without dates changes it`);
    }
  }
});

test('DATED and DATED_GIT_TAGS name only what recipes use, and each custom datasource in DATED sets releaseTimestamp', () => {
  for (const datasource of Object.keys(DATED)) {
    assert.ok(recipes.some((d) => d.datasource === datasource), `no recipe uses ${datasource}; drop it from DATED`);
    if (!datasource.startsWith('custom.')) continue;
    const { transformTemplates = [] } = renovate.customDatasources[datasource.slice('custom.'.length)];
    assert.match(transformTemplates.join(), /"releaseTimestamp":/, datasource);
  }
  for (const host of Object.keys(DATED_GIT_TAGS)) {
    assert.ok(recipes.some((d) => d.datasource === 'git-tags' && d.packageName.startsWith(host)), `no git-tags recipe on ${host}; drop it from DATED_GIT_TAGS`);
  }
});

test('the rule for datasources without dates comes after every overrideDatasource: Renovate applies rules in order, from the recipe\'s own datasource', () => {
  const undatedRule = renovate.packageRules.findIndex((r) => 'minimumReleaseAgeBehaviour' in r);
  assert.ok(undatedRule > renovate.packageRules.findLastIndex((r) => 'overrideDatasource' in r));
});

test('a pin without a # renovate: line waits for a tick on the dashboard and never automerges, and the toolchain waits whatever its package\'s rule says', () => {
  const added = recipes.filter((d) => d.depType);
  assert.ok(added.length > 50, `${added.length} pins from the managers without a # renovate: line`);
  const approval = (d, updateType, config = renovate) => config.packageRules.filter((r) => matches(r, { ...d, updateType }) && 'dependencyDashboardApproval' in r).at(-1)?.dependencyDashboardApproval ?? false;
  for (const d of added) for (const updateType of ['patch', 'minor', 'major']) {
    assert.equal(approval(d, updateType), true, `${d.file} ${d.name} ${updateType}`);
    assert.equal(resolve({ ...d, updateType }).automerge, false, `${d.file} ${d.name} ${updateType}`);
  }
  for (const d of recipes.filter((x) => !x.depType)) assert.equal(approval(d, 'minor'), false, `${d.file} ${d.name}`);
  const own = renovate.packageRules.findIndex((r) => r.matchDepTypes?.includes('bundled-source') && r.additionalBranchPrefix);
  const on = { ...renovate, packageRules: renovate.packageRules.toSpliced(own + 1, 0, { matchFileNames: ['packages/wasm-*/recipe.yaml', 'packages/wasix-ruby/recipe.yaml'], dependencyDashboardApproval: false }) };
  const held = (name, updateType) => approval(added.find((d) => d.name === name && d.depType === 'recipe-source'), updateType, on);
  assert.deepEqual([held('ruby', 'patch'), held('WebAssembly/binaryen', 'major'), held('emscripten-core/emscripten', 'patch'), held('emscripten-core/emscripten', 'major')], [false, true, false, true]);
});

const PROTOC = ['connect-go', 'go', 'go-grpc'].map((name) => `packages/wasi-protoc-gen-${name}/recipe.yaml`);

test('Go, Rust, wasi-sdk and Emscripten are tracked where a program is built with them, and the protoc plugins stay on their Go line (#2793)', () => {
  const toolchains = recipes.filter((d) => d.depType === 'toolchain');
  for (const name of ['go', 'rust', 'WebAssembly/wasi-sdk', 'emscripten-core/emscripten', 'wasix-org/rust']) assert.ok(toolchains.some((d) => d.name === name), name);
  assert.ok(toolchains.some((d) => d.file === 'scripts/install-emsdk.sh'));
  for (const d of toolchains.filter((x) => x.name === 'go')) {
    const enabled = ['patch', 'minor', 'major'].map((updateType) => resolve({ ...d, updateType }).enabled);
    assert.deepEqual(enabled, PROTOC.includes(d.file) ? [true, false, false] : [true, true, true], d.file);
  }
});

test('Renovate finds Go in OSV only for golang-version, the name go and depType toolchain, so a Go security release opens at once', () => {
  const go = recipes.filter((d) => d.depType === 'toolchain' && d.name === 'go');
  assert.ok(go.length > 0);
  for (const d of go) assert.deepEqual([d.datasource, d.packageName, d.depType], ['golang-version', 'go', 'toolchain'], d.file);
});

test('a fix for a vulnerability Renovate knows about never waits: osvVulnerabilityAlerts is on, and no rule holds it back', () => {
  assert.equal(renovate.osvVulnerabilityAlerts, true);
  assert.equal(renovate.vulnerabilityAlerts, undefined, 'the preset takes security updates at once, and Renovate turns the dashboard approval off for them');
});

test('git patch releases automerge; a minor or major waits for a worker', () => {
  const git = recipes.find((d) => d.name === 'git/git');
  const automerge = (config) => ['patch', 'minor', 'major'].map((updateType) => resolve({ ...git, updateType }, config).automerge);
  assert.deepEqual(automerge(renovate), [true, false, false]);
  assert.deepEqual(automerge(mainBeforeDates), [true, true, false]);
});

test('wasi-zig waits for a worker at any version: it builds on a matching wasi-llvm', () => {
  const zig = recipes.find((d) => d.name === 'ziglang/zig');
  for (const updateType of ['patch', 'minor', 'major']) assert.equal(resolve({ ...zig, updateType }).automerge, false, updateType);
});

test('a wasi-pnpm bump waits for someone to read wasi-pnpm-cargo-test, which ci can\'t see; without its rule it would automerge (#2641)', () => {
  const file = 'packages/wasi-pnpm/recipe.yaml';
  const own = (rule) => rule.matchFileNames?.includes(file);
  const rules = renovate.packageRules.filter(own);
  assert.equal(rules.length, 1);
  assert.match(rules[0].description, /read wasi-pnpm-cargo-test before queueing/);
  const without = { ...renovate, packageRules: renovate.packageRules.filter((rule) => !own(rule)) };
  for (const datasource of ['github-releases', 'npm']) {
    const pnpm = { manager: 'regex', file, name: 'pnpm/pnpm', packageName: 'pnpm/pnpm', datasource, value: '12.9.1' };
    for (const updateType of ['patch', 'minor', 'major']) assert.equal(resolve({ ...pnpm, updateType }).automerge, false, `${datasource} ${updateType}`);
    for (const updateType of ['patch', 'minor']) assert.equal(resolve({ ...pnpm, updateType }, without).automerge, true, `${datasource} ${updateType} without the rule`);
  }
});

test('NEGATIVE: main\'s renovate.json before this change requires a date from datasources that have none, so their updates never got a PR (#2787)', () => {
  for (const d of undated) {
    for (const updateType of ['patch', 'minor']) {
      const r = resolve({ ...d, updateType }, mainBeforeDates);
      assert.equal(r.minimumReleaseAgeBehaviour, RENOVATE_AGE_BEHAVIOUR, `${d.file} ${d.name} ${updateType}`);
      assert.equal(r.automerge, true, `${d.file} ${d.name} ${updateType}`);
    }
  }
});
