#!/usr/bin/env node
/**
 * Gate package metadata before npm pack/publish.
 *
 *   node scripts/check-package-meta.mjs <package>
 *
 * Checks:
 *   - recipe about.license is a real SPDX id (not SEE_UPSTREAM / empty)
 *   - package.json license matches the recipe
 *   - package/LICENSE exists and is non-empty
 *   - package.json files includes LICENSE
 *   - the staged package.json carries the committed version (build.sh may
 *     rewrite package.json itself)
 *   - a .wasm that imports slicc.cred_get / cred_set / groups_get / groups_set
 *     (wasix-sysroot >= 2025.9.30-20: user ids from slicc-kernel, no fallback)
 *     needs engines["slicc-kernel"] >= 1.44.0
 */
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SLICC_SHIM_MARK, shimNoticeErrors } from './shim-notice.mjs';
import { spawnSync } from 'node:child_process';
import { driftErrors, readText, sourcePinErrors } from './upstream-version-text.mjs';
import { recipeTag, listRecipes } from './npm-tag.mjs';
import { PERL, inPerlRange, perlRange } from './check-exact-pins.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const usage = 'usage: check-package-meta.mjs <package>\n       check-package-meta.mjs --drift (--all | <package>...)\n       check-package-meta.mjs --engines-floor [--npm] (--all | <package>... | <package> --manifest <package.json>)';

function readRecipe(pkgName) {
  const r = spawnSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), pkgName, '--json'], {
    encoding: 'utf8',
    cwd: root,
  });
  if (r.status !== 0) throw new Error(r.stderr || `read-recipe ${pkgName} failed`);
  return JSON.parse(r.stdout);
}

const REPOSITORY_URL = 'git+https://github.com/ai-ecoverse/homescoop.git';

function repositoryErrors(pkgName, pkg) {
  const r = pkg.repository;
  const dir = `packages/${pkgName}/package`;
  const want = `"repository": { "type": "git", "url": "${REPOSITORY_URL}", "directory": "${dir}" }`;
  if (!r || typeof r !== 'object') return [`package.json has no repository (npm provenance on publish needs it, E422): add ${want}`];
  const errs = [];
  if (r.url !== REPOSITORY_URL) errs.push(`package.json repository.url is ${JSON.stringify(r.url ?? null)}, not "${REPOSITORY_URL}" (npm provenance checks it against the publishing repo)`);
  if (r.directory !== dir) errs.push(`package.json repository.directory is ${JSON.stringify(r.directory ?? null)}, not "${dir}"`);
  return errs;
}

function packageDrift(pkgName, recipe, pkg) {
  if (recipe.builder === 'retired') return [];
  return [
    ...repositoryErrors(pkgName, pkg),
    ...driftErrors({
      name: pkgName,
      upstream: recipe.version,
      pkg,
      summary: recipe.summary,
      readme: readText(join(root, 'packages', pkgName, 'package', 'README.md')),
    }),
    ...sourcePinErrors({ name: pkgName, commit: recipe.source?.commit, pkg }),
  ];
}

const DEP_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'];
const EXACT_PIN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const KERNEL_FLOOR = /^>=\s*(\d+)\.(\d+)\.(\d+)$/;
const REGISTRY = String(process.env.npm_config_registry || 'https://registry.npmjs.org/').replace(/\/*$/, '/');
const ENGINES_FLOOR_KNOWN = new Map([]);

let repoPackages;
function repoManifests(npmName) {
  if (!repoPackages) {
    repoPackages = new Map();
    for (const d of readdirSync(join(root, 'packages'))) {
      const f = join(root, 'packages', d, 'package', 'package.json');
      if (!existsSync(f)) continue;
      let j;
      try {
        j = JSON.parse(readFileSync(f, 'utf8'));
      } catch {
        continue;
      }
      if (typeof j.name !== 'string') continue;
      if (!repoPackages.has(j.name)) repoPackages.set(j.name, []);
      repoPackages.get(j.name).push({ dir: d, pkg: j });
    }
  }
  return repoPackages.get(npmName) ?? [];
}

const npmManifests = new Map();
function npmManifest(npmName, version) {
  return npmJson(`${REGISTRY}${npmName.replace('/', '%2f')}/${encodeURIComponent(version)}`);
}

function npmVersions(npmName) {
  return npmJson(`${REGISTRY}${npmName.replace('/', '%2f')}`, { accept: 'application/vnd.npm.install-v1+json' });
}

function npmJson(url, headers = {}) {
  if (!npmManifests.has(url)) {
    npmManifests.set(url, (async () => {
      let last;
      for (let i = 0; i < 3; i++) {
        if (i) await new Promise((r) => setTimeout(r, i * 1000));
        try {
          const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
          if (res.status === 404) return null;
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return await res.json();
        } catch (err) {
          last = err;
        }
      }
      throw new Error(`GET ${url}: ${last.message}`);
    })());
  }
  return npmManifests.get(url);
}

const floorOf = (spec) => KERNEL_FLOOR.exec(String(spec ?? '').trim())?.slice(1).map(Number) ?? null;
const floorBelow = (a, b) => {
  const i = a.findIndex((v, k) => v !== b[k]);
  return i >= 0 && a[i] < b[i];
};

async function perlsIn(spec, npm) {
  const perls = repoManifests(PERL).map((r) => ({ pkg: r.pkg, from: `packages/${r.dir}/package/package.json` }));
  if (npm) {
    for (const pkg of Object.values((await npmVersions(PERL))?.versions ?? {})) {
      if (!perls.some((p) => p.pkg.version === pkg.version)) perls.push({ pkg, from: 'npm' });
    }
  }
  return perls
    .filter((p) => inPerlRange(p.pkg.version, spec))
    .map(({ pkg, from }) => ({ version: pkg.version, from, want: pkg.engines?.['slicc-kernel'], floor: floorOf(pkg.engines?.['slicc-kernel']) }));
}

async function enginesFloorCheck(pkgName, pkg, { npm = false } = {}) {
  const own = pkg.engines?.['slicc-kernel'];
  const ownFloor = floorOf(own);
  const problems = [];
  const found = [];
  const deferred = [];
  for (const field of DEP_FIELDS) {
    for (const [dep, spec] of Object.entries(pkg[field] || {})) {
      if (dep === PERL && perlRange(spec)) {
        let perls;
        try {
          perls = await perlsIn(spec, npm);
        } catch (err) {
          problems.push(`cannot read which ${dep} its ${field} range takes: ${err.message}`);
          continue;
        }
        if (!npm) deferred.push({ dep, message: `${pkgName}: ${field}["${dep}"] is a range, so the engines.slicc-kernel floors of the published versions it takes are read from npm in ladder-build's npm-parity job (check-package-meta.mjs --engines-floor --npm)` });
        else if (!perls.length) problems.push(`its ${field}["${dep}"] range takes no version that is in this checkout or on npm`);
        for (const p of perls) if (p.want !== undefined && !p.floor) problems.push(`${dep}@${p.version} engines.slicc-kernel ${JSON.stringify(p.want)} (${p.from}) is not a ">=X.Y.Z" floor`);
        const top = perls.filter((p) => p.floor).reduce((a, b) => (!a || floorBelow(a.floor, b.floor) ? b : a), null);
        if (top && own !== undefined && !ownFloor) {
          problems.push(`package.json engines.slicc-kernel ${JSON.stringify(own)} is not a ">=X.Y.Z" floor to compare with ${dep}@${top.version}'s ${JSON.stringify(top.want)}`);
        } else if (top && (!ownFloor || floorBelow(ownFloor, top.floor))) {
          found.push({ dep, message: `package.json engines.slicc-kernel ${own === undefined ? '(none)' : JSON.stringify(own)} is below ${JSON.stringify(top.want)}, the floor of ${dep}@${top.version} (${top.from}), which its ${field} range takes: raise it to "${top.want}" or later (homescoop#2440)` });
        }
        continue;
      }
      if (!dep.startsWith('@ai-ecoverse/') || typeof spec !== 'string' || !EXACT_PIN.test(spec)) continue;
      const here = repoManifests(dep).find((r) => r.pkg.version === spec);
      if (!here && !npm) {
        const ours = repoManifests(dep).map((r) => r.pkg.version).join(', ');
        deferred.push({ dep, message: `${pkgName}: ${field}["${dep}"] = "${spec}" is not ${ours ? `this checkout's ${dep} (${ours})` : 'in this checkout'}, so its engines.slicc-kernel floor is read from npm in ladder-build's npm-parity job (check-package-meta.mjs --engines-floor --npm)` });
        continue;
      }
      const from = here ? `packages/${here.dir}/package/package.json` : 'npm';
      let manifest = here?.pkg;
      if (!manifest) {
        try {
          manifest = await npmManifest(dep, spec);
        } catch (err) {
          problems.push(`cannot read the engines.slicc-kernel of its exact ${field}["${dep}"] = "${spec}": ${err.message}`);
          continue;
        }
      }
      if (!manifest) {
        problems.push(`its exact ${field}["${dep}"] = "${spec}" is neither this checkout's ${dep} nor on npm`);
        continue;
      }
      const want = manifest.engines?.['slicc-kernel'];
      if (want === undefined) continue;
      const wantFloor = floorOf(want);
      if (!wantFloor) {
        problems.push(`${dep}@${spec} engines.slicc-kernel ${JSON.stringify(want)} (${from}) is not a ">=X.Y.Z" floor`);
      } else if (own !== undefined && !ownFloor) {
        problems.push(`package.json engines.slicc-kernel ${JSON.stringify(own)} is not a ">=X.Y.Z" floor to compare with ${dep}@${spec}'s ${JSON.stringify(want)}`);
      } else if (!ownFloor || floorBelow(ownFloor, wantFloor)) {
        found.push({ dep, message: `package.json engines.slicc-kernel ${own === undefined ? '(none)' : JSON.stringify(own)} is below ${JSON.stringify(want)}, the floor of its exact ${field}["${dep}"] = "${spec}" (${from}): raise it to "${want}" or later (homescoop#2440)` });
      }
    }
  }
  const known = ENGINES_FLOOR_KNOWN.get(pkgName);
  const notes = deferred.map((d) => d.message);
  if (!known) return { errors: [...problems, ...found.map((f) => f.message)], known: [], deferred: notes };
  const entry = `ENGINES_FLOOR_KNOWN in scripts/check-package-meta.mjs lists ${pkgName} ${known.version} (homescoop${known.issue})`;
  if (pkg.version !== known.version) {
    return { errors: [...problems, ...found.map((f) => f.message), `${entry}, but package.json is ${pkg.version}: a new version meets the rule, so drop the entry`], known: [], deferred: notes };
  }
  const listed = new Set(known.deps);
  const stale = known.deps.filter((d) => !found.some((f) => f.dep === d) && !deferred.some((f) => f.dep === d));
  const errors = [...problems, ...found.filter((f) => !listed.has(f.dep)).map((f) => f.message)];
  if (stale.length) errors.push(`${entry} for ${stale.join(', ')}, which ${stale.length > 1 ? 'are' : 'is'} no longer a violation: drop ${stale.length > 1 ? 'them' : 'it'} from the entry`);
  return { errors, known: found.filter((f) => listed.has(f.dep)).map((f) => `${pkgName} ${known.version} (homescoop${known.issue}): ${f.message}`), deferred: notes };
}

if (process.argv.includes('--engines-floor')) {
  const args = process.argv.slice(2).filter((a) => a !== '--engines-floor');
  let all = false;
  let npm = false;
  let manifest = null;
  let bad = false;
  const given = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--all') all = true;
    else if (args[i] === '--npm') npm = true;
    else if (args[i] === '--manifest' && args[i + 1] !== undefined && !args[i + 1].startsWith('-')) manifest = args[++i];
    else if (args[i].startsWith('-')) bad = true;
    else given.push(args[i]);
  }
  if (bad || (all ? given.length > 0 : !given.length) || (manifest !== null && given.length !== 1)) {
    console.error(usage);
    process.exit(2);
  }
  let failed = 0;
  let checked = 0;
  let knownCount = 0;
  let deferredCount = 0;
  try {
    const names = all ? listRecipes(root).filter((r) => !r.retired).map((r) => r.dir) : given;
    for (const n of names) {
      const pj = manifest ?? join(root, 'packages', n, 'package', 'package.json');
      if (!existsSync(pj)) {
        if (all) continue;
        console.error(`missing ${pj}`);
        failed++;
        continue;
      }
      checked++;
      const { errors, known, deferred } = await enginesFloorCheck(n, JSON.parse(readFileSync(pj, 'utf8')), { npm });
      for (const k of known) console.log(`package-meta: known: ${k}`);
      for (const d of deferred) console.log(`package-meta: deferred: ${d}`);
      knownCount += known.length;
      deferredCount += deferred.length;
      if (errors.length) {
        failed++;
        console.error(`check-package-meta --engines-floor (${n}):`);
        for (const e of errors) console.error(`  - ${e}`);
      }
    }
    if (all) {
      for (const [n, k] of ENGINES_FLOOR_KNOWN) {
        if (!names.includes(n) || !existsSync(join(root, 'packages', n, 'package', 'package.json'))) {
          failed++;
          console.error(`ENGINES_FLOOR_KNOWN in scripts/check-package-meta.mjs lists ${n} (homescoop${k.issue}), which is no live package here: drop the entry`);
        }
      }
    }
  } catch (err) {
    console.error(`check-package-meta --engines-floor: ${err.message}`);
    failed++;
  }
  if (failed) {
    console.log(`package-meta: FAIL ${failed} problem(s) in ${checked} package(s): engines.slicc-kernel against the floors of exact @ai-ecoverse dependencies`);
    process.exit(1);
  }
  console.log(`package-meta: PASS ${checked} packages: engines.slicc-kernel at or above every exact @ai-ecoverse dependency's floor, ${knownCount} known violation(s) listed in ENGINES_FLOOR_KNOWN${npm ? '' : `, ${deferredCount} pin(s) not at this checkout's version left to --npm`}`);
  process.exit(0);
}

if (process.argv.includes('--drift')) {
  const rest = process.argv.slice(2).filter((a) => a !== '--drift');
  const all = rest.includes('--all');
  const names = all
    ? readdirSync(join(root, 'packages')).filter((n) => existsSync(join(root, 'packages', n, 'recipe.yaml'))).sort()
    : rest.filter((a) => !a.startsWith('-'));
  if (!names.length || rest.some((a) => a.startsWith('-') && a !== '--all')) {
    console.error(usage);
    process.exit(2);
  }
  let failed = 0;
  let checked = 0;
  for (const n of names) {
    const pj = join(root, 'packages', n, 'package', 'package.json');
    if (!existsSync(pj)) {
      if (all) continue;
      console.error(`missing ${pj}`);
      failed++;
      continue;
    }
    const recipe = readRecipe(n);
    if (recipe.builder === 'retired') continue;
    checked++;
    const errs = packageDrift(n, recipe, JSON.parse(readFileSync(pj, 'utf8')));
    if (errs.length) {
      failed++;
      console.error(`check-package-meta --drift (${n}):`);
      for (const e of errs) console.error(`  - ${e}`);
    }
  }
  if (failed) {
    console.error(`check-package-meta --drift: ${failed} of ${checked} packages drift from their recipe`);
    console.log(`package-meta: FAIL ${failed} of ${checked} packages drift from their recipe`);
    process.exit(1);
  }
  console.log(`check-package-meta --drift: ${checked} packages match their recipe`);
  console.log(`package-meta: PASS ${checked} packages match their recipe`);
  process.exit(0);
}

const name = process.argv[2];
if (!name || name.startsWith('-')) {
  console.error(usage);
  process.exit(2);
}

const recipePath = join(root, 'packages', name, 'recipe.yaml');
const pkgPath = join(root, 'packages', name, 'package', 'package.json');
const licPath = join(root, 'packages', name, 'package', 'LICENSE');

if (!existsSync(recipePath)) {
  console.error(`missing ${recipePath}`);
  console.log(`package-meta: FAIL ${name}: no recipe.yaml`);
  process.exit(1);
}
if (!existsSync(pkgPath)) {
  console.error(`missing ${pkgPath}`);
  console.log(`package-meta: FAIL ${name}: no package/package.json`);
  process.exit(1);
}

const recipe = readRecipe(name);
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const about = recipe.about || {};
const recipeLic = String(about.license || '').trim();
const pkgLic = String(pkg.license || '').trim();
const errors = [];

try {
  const tag = recipeTag(readFileSync(recipePath, 'utf8'));
  const own = pkg.publishConfig?.tag;
  if (tag !== 'latest' && own !== undefined && own !== tag) {
    errors.push(`package.json publishConfig.tag "${own}" != recipe npm-tag "${tag}" (drop publishConfig.tag; ladder-build passes --tag)`);
  }
} catch (err) {
  errors.push(`recipe ${err.message}`);
}

if (!recipeLic || recipeLic === 'SEE_UPSTREAM') {
  errors.push(`recipe about.license must be SPDX (got ${recipeLic || '(empty)'})`);
}
if (!pkgLic) {
  errors.push('package.json license missing');
} else if (recipeLic && pkgLic !== recipeLic) {
  errors.push(`package.json license "${pkgLic}" != recipe "${recipeLic}"`);
}
if (!existsSync(licPath) || statSync(licPath).size < 32) {
  errors.push('package/LICENSE missing or too small (stage upstream COPYING/LICENSE)');
}
// homescoop's own Apache-2.0 text is not an upstream licence (#123).
const rootLic = join(root, 'LICENSE');
if (
  existsSync(licPath) && existsSync(rootLic) && !/\bApache-2\.0\b/.test(recipeLic) &&
  readFileSync(licPath, 'utf8') === readFileSync(rootLic, 'utf8')
) {
  errors.push(`package/LICENSE is homescoop's Apache-2.0 text, not the ${recipeLic} upstream licence`);
}
// The committed file too: build.sh usually stages the upstream licence over
// it, so the check above passes, but a packaging-only path ships the
// committed copy (tar 1.35.0-3, diffutils 3.12.0, patch 2.8.0 did).
if (existsSync(rootLic) && !/\bApache-2\.0\b/.test(recipeLic)) {
  const tracked = spawnSync('git', ['-C', root, 'show', `HEAD:packages/${name}/package/LICENSE`], {
    encoding: 'utf8',
  });
  if (tracked.status === 0 && tracked.stdout === readFileSync(rootLic, 'utf8')) {
    errors.push(
      `committed packages/${name}/package/LICENSE is homescoop's Apache-2.0 text; commit the ${recipeLic} upstream licence`,
    );
  }
}
// A Rust wasm links crates.io crates whose licences ask for their notice in
// every copy (homescoop#343): build.sh must generate THIRD-PARTY-NOTICES.md
// (homescoop_notice_rust) and package.json must ship it.
const buildSh = join(root, 'packages', name, 'build.sh');
if (existsSync(buildSh) && /\bcargo\b[^\n]*\bbuild\b|\$\{CARGO\[@\]\}"? build/.test(readFileSync(buildSh, 'utf8')) && pkg.slicc?.abi === 'wasi') {
  const notices = join(root, 'packages', name, 'package', 'THIRD-PARTY-NOTICES.md');
  if (!existsSync(notices) || statSync(notices).size < 200) {
    errors.push('Rust wasm package without a generated THIRD-PARTY-NOTICES.md (homescoop_notice_rust in build.sh)');
  }
  if (!Array.isArray(pkg.files) || !pkg.files.includes('THIRD-PARTY-NOTICES.md')) {
    errors.push('package.json files[] must include "THIRD-PARTY-NOTICES.md" (Rust wasm package)');
  }
}
const files = pkg.files;
if (!Array.isArray(files) || !files.includes('LICENSE')) {
  errors.push('package.json files[] must include "LICENSE"');
}

// The staged package.json carries the committed version: build scripts that
// write package.json themselves once shipped a stale -N (wasix-ruby 3.4.11-10
// staged "3.4.11-9"). The recipe's version is the padded upstream one
// (5.3 for 5.3.0-13) and may run ahead of a Renovate bump, so it is no gate.
const committed = spawnSync('git', ['-C', root, 'show', `HEAD:packages/${name}/package/package.json`], { encoding: 'utf8' });
if (committed.status === 0) {
  let want;
  try { want = JSON.parse(committed.stdout).version; } catch { want = undefined; }
  if (want && want !== pkg.version) {
    errors.push(`staged package.json version "${pkg.version}" != committed "${want}" (does build.sh write its own version?)`);
  }
}

// wasix-sysroot -20 asks slicc-kernel for user ids (slicc.cred_*), with no
// fallback: a binary that does needs a kernel with users (K1, 1.44.0).
const CRED = new Set(['cred_get', 'cred_set', 'groups_get', 'groups_set']);
function wasmImports(buf) {
  if (buf.length < 8 || buf.readUInt32LE(0) !== 0x6d736100) return [];
  let p = 8;
  const u32 = () => { let r = 0, s = 0, b; do { b = buf[p++]; r |= (b & 0x7f) << s; s += 7; } while (b & 0x80); return r >>> 0; };
  const str = () => { const n = u32(); const s = buf.toString('utf8', p, p + n); p += n; return s; };
  const limits = () => { const f = u32(); u32(); if (f & 1) u32(); };
  const out = [];
  while (p < buf.length) {
    const id = buf[p++]; const size = u32(); const end = p + size;
    if (id === 2) {
      for (let n = u32(); n > 0; n--) {
        const module = str(); const field = str(); const kind = buf[p++];
        if (kind === 0) u32(); else if (kind === 1) { p++; limits(); } else if (kind === 2) limits();
        else if (kind === 3) p += 2; else if (kind === 4) { p++; u32(); }
        out.push([module, field]);
      }
      return out;
    }
    p = end;
  }
  return out;
}
function* wasmFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const f = join(dir, e.name);
    if (e.isDirectory()) yield* wasmFiles(f);
    else if (e.isFile() && (e.name.endsWith('.wasm') || /\.so$/.test(e.name))) yield f;
  }
}
const credUsers = [];
for (const f of wasmFiles(join(root, 'packages', name, 'package'))) {
  if (wasmImports(readFileSync(f)).some(([m, n]) => m === 'slicc' && CRED.has(n))) credUsers.push(f);
}
if (credUsers.length) {
  const want = [1, 44, 0];
  const floor = /^>=\s*(\d+)\.(\d+)\.(\d+)$/.exec(String(pkg.engines?.['slicc-kernel'] ?? '').trim());
  const ok = floor && floor.slice(1).map(Number).reduce((c, v, i) => c || (v !== want[i] ? Math.sign(v - want[i]) : 0), 0) >= 0;
  if (!ok) {
    errors.push(`${credUsers.length} binaries ask slicc-kernel for user ids (slicc.cred_*, wasix-sysroot >= -20, no fallback): package.json needs "engines": { "slicc-kernel": ">=1.44.0" } or later (got ${JSON.stringify(pkg.engines?.['slicc-kernel'] ?? null)})`);
  }
}

{
  const floor = await enginesFloorCheck(name, pkg);
  errors.push(...floor.errors);
  for (const k of floor.known) console.log(`package-meta: known: ${k}`);
  for (const d of floor.deferred) console.log(`package-meta: deferred: ${d}`);
}

// LLVM's Support library compiles in third-party code whose licences ask
// for their notice in binary copies (homescoop#1046, #1098, #1086): Henry
// Spencer's regex (llvm/lib/Support/COPYRIGHT.regex), BLAKE3 and xxHash. A
// package whose archives or wasm carry any of it ships all three notices
// (homescoop_notice_llvm_support in build.sh).
const LLVM_SUPPORT = [Buffer.from('llvm_regcomp'), Buffer.from('llvm_regexec() failed to match'), Buffer.from('llvm_blake3_hasher'), Buffer.from('xxh3_64bits')];
function* binaries(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const f = join(dir, e.name);
    if (e.isDirectory()) yield* binaries(f);
    else if (e.isFile() && /\.(?:a|o|wasm|so)$/.test(e.name)) yield f;
  }
}
const pkgDir = join(root, 'packages', name, 'package');
// No editing leftovers beside a recipe's patches (homescoop#1453: wasi-fnox
// 1.39.0-6 committed 0016's .patch.head and .patch.new): apply scripts glob
// *.patch, so a *.patch.* file is never applied and only drifts.
{
  const recipeDir = join(root, 'packages', name);
  for (const d of [recipeDir, join(recipeDir, 'patches')].filter((d) => existsSync(d))) {
    for (const f of readdirSync(d)) if (/\.patch\.[^/]+$/.test(f)) errors.push(`${d.slice(root.length + 1)}/${f}: a stray *.patch.* file beside the recipe's patches (homescoop#1453)`);
  }
}
// package.json homescoop.patches, where a package keeps one, names exactly
// the patches its build applies: the recipe dir's *.patch and patches/*.patch
// (homescoop#1347: wasi-biome 2.5.15-5 left 0002 out).
if (Array.isArray(pkg.homescoop?.patches)) {
  const recipeDir = join(root, 'packages', name);
  const applied = [recipeDir, join(recipeDir, 'patches')]
    .filter((d) => existsSync(d))
    .flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.patch')))
    .sort();
  const listed = [...pkg.homescoop.patches].sort();
  if (JSON.stringify(applied) !== JSON.stringify(listed)) {
    errors.push(`package.json homescoop.patches [${listed.join(', ')}] != the recipe's patches [${applied.join(', ')}] (homescoop#1347)`);
  }
}
const llvmUser = existsSync(pkgDir) && [...binaries(pkgDir)].find((f) => {
  const b = readFileSync(f);
  return LLVM_SUPPORT.some((m) => b.includes(m));
});
if (llvmUser) {
  const text = ['THIRD-PARTY-NOTICES.md', 'LICENSE'].map((f) => join(pkgDir, f)).filter(existsSync).map((f) => readFileSync(f, 'utf8')).join('\n');
  const missing = [['Henry Spencer', 'the regex notice (llvm/lib/Support/COPYRIGHT.regex)'], ['BLAKE3', 'BLAKE3 (llvm/lib/Support/BLAKE3/LICENSE)'], ['Yann Collet', 'xxHash (llvm/lib/Support/xxhash.cpp)']]
    .filter(([marker]) => !text.includes(marker)).map(([, what]) => what);
  if (missing.length) {
    errors.push(`${llvmUser.slice(pkgDir.length + 1)} carries LLVM Support code, but the package's notices lack ${missing.join(', ')}: call homescoop_notice_llvm_support <llvm-project dir> in build.sh (homescoop#1098)`);
  }
  if (!Array.isArray(pkg.files) || !pkg.files.includes('THIRD-PARTY-NOTICES.md')) {
    errors.push('package.json files[] must include "THIRD-PARTY-NOTICES.md" (LLVM Support notices)');
  }
}

const shimUser = existsSync(pkgDir) && [...binaries(pkgDir)].find((f) => f.endsWith('.wasm') && readFileSync(f).includes(SLICC_SHIM_MARK));
if (shimUser) {
  const shim = shimNoticeErrors(shimUser.slice(pkgDir.length + 1), pkg, existsSync(join(pkgDir, 'THIRD-PARTY-NOTICES.md')) ? readFileSync(join(pkgDir, 'THIRD-PARTY-NOTICES.md'), 'utf8') : null, name);
  errors.push(...shim.errors);
  if (shim.known) console.log(`package-meta: known: ${name} links the slicc shims without their notice (homescoop${shim.known})`);
}

errors.push(...packageDrift(name, recipe, pkg));

if (errors.length) {
  console.error(`check-package-meta (${name}):`);
  for (const e of errors) console.error(`  - ${e}`);
  console.log(`package-meta: FAIL ${name}: ${errors.length} problem${errors.length === 1 ? '' : 's'}`);
  process.exit(1);
}
console.log(`${name}: license ${pkgLic} ok`);
console.log(`package-meta: PASS ${name}`);
