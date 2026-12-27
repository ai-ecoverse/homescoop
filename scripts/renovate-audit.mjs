#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { noteReader, repoOf } from './release-notes.mjs';
import { auditAdvisories, bundled, compareUpstream, components, pinKey, spelled } from './advisories.mjs';
import { crateLibraries, goPackages, registry, rustPackages } from './crate-libraries.mjs';
import { guestImages } from './guest-images.mjs';
import { languageParts } from './language-parts.mjs';
import { linkedLibraries, onlyOld, pinnedPackages } from './linked-libraries.mjs';
import { compareVersions } from './npm-parity.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const ISSUE_TITLE = 'renovate-audit: pins and updates that need someone';

export const UNFIXED_TITLE = 'Known problems without a released fix';

export const TRACKED_SINCE = '2026-12-22';
const PATIENCE = 30;
const CRATES_IO = 'registry+https://github.com/rust-lang/crates.io-index';
const DAY = 864e5;

export const PRERELEASE_OK = {
  'vi/websocat': 'websocat 4 has only alphas, and Renovate offers the next alpha and 4.0.0 itself',
};

export const MISSING_OK = {
  'danoon2/Boxedwine': 'pinned to a commit from before 26.1.1, its first release on GitHub',
};

export const NOT_TRACKED = {
  'boxedwine-fs': 'moves with boxedwine, which boots it',
  'boxedwine-fs/boxedwine': 'moves with boxedwine',
  'boxedwine-fs/build.sh': 'a link in its notices, not a download',
  'cmake/libraries': 'four libraries from CMake\'s master, until the recipe is at CMake 4.6.0',
  'emscripten-cache': 'moves with wasm-emscripten',
  'llvm-emscripten': 'the LLVM commit that wasm-emscripten\'s release names',
  'slicc-box64': 'Debian 13\'s build, which moves with Debian\'s archive',
  'slicc-box64/*': 'Debian 13\'s builds, which move with Debian\'s archive',
  'unkernel-pam-slicc': 'our own module; only Linux-PAM\'s headers are used',
  'wasi-cargo': 'moves with wasi-rustc: cargo from the same Rust source',
  'wasi-cargo/libgit2_sys': 'newer than in Rust\'s lock file; goes when Rust has it too',
  'wasi-cargo/libz_sys': 'newer than in Rust\'s lock file; goes when Rust has it too',
  'wasi-cargo/serde_json': 'newer than in Rust\'s lock file; goes when Rust has it too',
  'wasi-cargo/url': 'newer than in Rust\'s lock file; goes when Rust has it too',
  'wasi-cargo/form_urlencoded': 'moves with url',
  'wasi-rustc-names': 'moves with wasi-rustc',
  'wasi-zig-libc-src': 'moves with wasi-zig',
  'wasix-ruby/debug': 'newer than Ruby 3.4.13 bundles; goes when Ruby has it too',
  'wasix-f2c': 'CLAPACK 3.2.1, its last release',
  'wine64-fs': 'Wine stays at 10 until box64 runs Wine 11',
  zip: 'Info-ZIP\'s last release',
  'zip/unzip': 'Info-ZIP\'s last release',
  'aws-cli/colorama': 'AWS pins it in its own lock file',
  'aws-cli/distro': 'AWS pins it in its own lock file',
  'aws-cli/jmespath': 'AWS pins it in its own lock file',
  'aws-cli/prompt_toolkit': 'AWS pins it in its own lock file',
  'aws-cli/python_dateutil': 'AWS pins it in its own lock file',
  'aws-cli/ruamel_yaml': 'AWS pins it in its own lock file',
  'aws-cli/six': 'AWS pins it in its own lock file',
  'aws-cli/wcwidth': 'AWS pins it in its own lock file',
  'imagemagick/build.sh': 'the licence texts of our own libraries, at the versions dependencies.build pins',
  'imagemagick-heif/build.sh': 'the licence texts of our own libraries, at the versions dependencies.build pins',
  'imagemagick/gsfonts': 'the fonts\' last release',
  'imagemagick-heif/gsfonts': 'the fonts\' last release',
  'poppler/gsfonts': 'the fonts\' last release',
  'js-v86/*': 'the source and build inputs of the npm release it repackages',
  'js-vpod/*': 'the source and build inputs of the npm release it repackages',
  'kido-darwin/*': 'parts of the same image',
  'libheif/meson': 'a build tool; nothing of it ships',
  'webrtc-audio-processing/meson': 'a build tool; nothing of it ships',
  'webrtc-audio-processing/abseil': 'the version webrtc-audio-processing\'s wrap file names',
  'webrtc-audio-processing/abseil-wrap': 'the version webrtc-audio-processing\'s wrap file names',
  '*/cpython': 'the headers of the wasix-python it builds against',
  'py-bcrypt/target_lexicon': 'the version bcrypt\'s Cargo.lock names; build host only',
  'py-bcrypt/build.sh': 'getrandom, at the version bcrypt\'s Cargo.lock names',
  'py-cryptography/target_lexicon': 'the version cryptography\'s Cargo.lock names; build host only',
  'py-cryptography/cffi': 'moves with py-cffi',
  'py-cryptography/pycparser': 'moves with py-pycparser',
  'py-cffi/libffi': 'wasix-org\'s fork, which has no releases',
  'wasix-python/libffi': 'wasix-org\'s fork, which has no releases',
  'wasix-bind/libuv': 'wasix-org\'s fork, which has no releases',
  'wasix-f2c/f2c': 'Pyodide\'s fork, which has no releases',
  'py-contourpy/*': 'the numpy stack moves together, by hand (#211)',
  'py-kiwisolver/*': 'the numpy stack moves together, by hand (#211)',
  'py-matplotlib/*': 'the numpy stack moves together, by hand (#211)',
  'py-numpy/*': 'the numpy stack moves together, by hand (#211)',
  'py-pandas/*': 'the numpy stack moves together, by hand (#211)',
  'py-scipy/*': 'the numpy stack moves together, by hand (#211)',
  'wasix-sysroot/llvm_project': 'the commit behind the wasix-org LLVM release that is tracked',
  'wasix-websocat/mio': 'the version websocat\'s Cargo.lock names, from wasix-org\'s registry',
  '*/toolchain.binaryen': 'wasm-opt, a build tool; nothing of it ships',
  '*/toolchain.wabt': 'a build tool; nothing of it ships',
  '*/toolchain.minos': 'the macOS version to build for, not a download',
  '*/toolchain.llvm': 'the version of our own wasi-llvm',
  '*/toolchain.wasix_sysroot': 'our own package; its builder moves the pin',
  '*/toolchain.zig': 'the cross-compiler of two small native modules, moved by hand',
  'boxedwine/toolchain.emsdk_release': 'the hash of the tracked toolchain.emsdk',
  'kido/toolchain.rust': 'the Rust that built kido-wasm\'s own release',
  'kido-guest-agent/toolchain.rust': 'only for rust-lld, a build tool',
  'wasi-biome/toolchain.rust': 'the version biome\'s rust-toolchain.toml names',
  'wasi-cargo/toolchain.rust': 'moves with wasi-rustc',
  'wasi-pnpm/toolchain.rust': 'the version pnpm\'s own wasm build requires',
  'wasi-pnpm/toolchain.wasi_sdk': 'the version pnpm\'s own wasm build requires',
  'wasi-tsrs/toolchain.rust': 'the version tsrs\'s rust-toolchain.toml names',
  'wasix-websocat/toolchain.rust': 'moves with toolchain.wasix_rust, which names it',
};

const TOOLCHAIN_FILES = ['scripts/install-emsdk.sh', 'scripts/install-wasi-sdk.sh'];

const OWN = /^https:\/\/(?:registry\.npmjs\.org\/@ai-ecoverse|(?:raw\.githubusercontent|github)\.com\/ai-ecoverse)\//;
const BASH_PATCH = /\/gnu\/bash\/bash-[\d.]+-patches\/bash\d+-\d{3}$/;
const LICENCE = /\/(?:licen[cs]e|copying|copyright|mpl-|apache-)[^/]*$/i;
const ARCHIVE = /https?:\/\/[^\s"'$]*\d[^\s"'$]*\.(?:tar\.\w+|tgz|zip|crate|whl|deb)\b|(?<=\n\s*")[a-z][\w-]* \d[\w.]* [0-9a-f]{64}(?=")/g;

function compile(template, groups) {
  return template
    .replace(/\{\{#if (\w+)\}\}(.*?)\{\{else\}\}(.*?)\{\{\/if\}\}/g, (_, key, yes, no) => (groups[key] ? yes : no))
    .replace(/\{\{\{(\w+)\}\}\}/g, (_, key) => groups[key] ?? '');
}

function matches(manager, text) {
  const all = manager.matchStrings.flatMap((source) => [...text.matchAll(new RegExp(source, 'g'))]);
  if (manager.matchStringsStrategy !== 'combination' || !all.length) return all.map((m) => ({ groups: m.groups, at: m.index, text: m[0] }));
  const value = all.find((m) => m.groups?.currentValue);
  return [{ groups: Object.assign({}, ...all.map((m) => Object.fromEntries(Object.entries(m.groups ?? {}).filter(([, v]) => v !== undefined)))), at: value?.index, text: value?.[0] }];
}

const FIELDS = ['depName', 'packageName', 'currentValue', 'datasource', 'versioning', 'extractVersion', 'registryUrl', 'depType'];

export function pinsIn(config, packageFile, text) {
  const out = [];
  for (const manager of config.customManagers) {
    if (!manager.managerFilePatterns.some((p) => new RegExp(p.slice(1, -1)).test(packageFile))) continue;
    for (const { groups, at, text: matched } of matches(manager, text)) {
      const dep = {};
      for (const field of FIELDS) {
        const value = manager[`${field}Template`] ? compile(manager[`${field}Template`], groups) : groups[field];
        if (value) dep[field] = value;
      }
      if (!dep.depName || !dep.currentValue || !dep.datasource) continue;
      const { registryUrl, ...rest } = dep;
      out.push({ ...rest, packageName: dep.packageName ?? dep.depName, packageFile, manager: 'custom.regex', ...(registryUrl && { registryUrls: [registryUrl] }), at, end: at + matched.length });
    }
  }
  return out;
}

function files(dir) {
  return readdirSync(join(dir, 'packages')).sort().flatMap((name) => ['recipe.yaml', 'build.sh']
    .map((file) => ({ name, file, packageFile: `packages/${name}/${file}` }))
    .filter(({ packageFile }) => existsSync(join(dir, packageFile)))
    .map((f) => ({ ...f, text: readFileSync(join(dir, f.packageFile), 'utf8') })));
}

export function pins(config, dir = root) {
  const scripts = TOOLCHAIN_FILES.filter((packageFile) => existsSync(join(dir, packageFile))).map((packageFile) => ({ packageFile, text: readFileSync(join(dir, packageFile), 'utf8') }));
  const locks = readdirSync(join(dir, 'packages')).map((name) => `packages/${name}/Cargo.lock`).filter((f) => existsSync(join(dir, f))).map((packageFile) => ({ packageFile, text: readFileSync(join(dir, packageFile), 'utf8') }));
  return [...files(dir), ...scripts, ...locks].flatMap(({ packageFile, text }) => pinsIn(config, packageFile, text));
}

function toolchainOf(text) {
  const start = /^toolchain:\n/m.exec(text);
  if (!start) return [];
  const from = start.index + start[0].length;
  const next = /^[^\s#]/m.exec(text.slice(from));
  const end = next ? from + next.index : text.length;
  return [...text.slice(from, end).matchAll(/^ {2}([\w-]+): *(\S.*)$/gm)].filter((m) => !/sha256/.test(m[1])).map((m) => ({ key: m[1], value: m[2], at: from + m.index, end: from + m.index + m[0].length }));
}

function sourcesOf(text) {
  const start = /^sources:\n/m.exec(text);
  if (!start) return [];
  const from = start.index + start[0].length;
  const next = /^[^\s#]/m.exec(text.slice(from));
  const end = next ? from + next.index : text.length;
  const keys = [...text.slice(from, end).matchAll(/^ {2}([\w-]+):\s*$/gm)];
  return keys.map((m, i) => ({ key: m[1], at: from + m.index, end: i + 1 < keys.length ? from + keys[i + 1].index : end }));
}

const urlOf = (block) => /^\s+url: "?([^"\s]+)/m.exec(block)?.[1] ?? '';

export function untracked(config, list = files(root), reasons = NOT_TRACKED) {
  const missing = [];
  const used = new Set();
  const excused = (name, key) => {
    const entry = [`${name}/${key}`, `${name}/*`, `*/${key}`].find((k) => k in reasons);
    if (entry) used.add(entry);
    return Boolean(entry);
  };
  const retired = new Set(list.filter((f) => f.file === 'recipe.yaml' && /^builder:\s*["']?retired\b/m.test(f.text)).map((f) => f.name));
  for (const { name, file, packageFile, text } of list) {
    if (retired.has(name)) continue;
    const found = pinsIn(config, packageFile, text);
    if (file === 'build.sh') {
      for (const m of text.matchAll(ARCHIVE)) {
        if (OWN.test(m[0]) || found.some((p) => p.at < m.index + m[0].length && p.end > m.index)) continue;
        if (!excused(name, file)) missing.push({ name: `${name}/build.sh`, problem: `nothing tracks ${m[0]}` });
      }
      continue;
    }
    const sources = sourcesOf(text);
    const toolchain = toolchainOf(text);
    const inside = (p, s) => p.at >= s.at - 1 && p.at < s.end;
    const own = /^source:\n(?: {2}#.*\n)* {2}in-tree:/m.test(text) || OWN.test(urlOf(/^source:\n(?:^ .*\n|^\n)*/m.exec(text)?.[0] ?? ''));
    if (!own && !found.some((p) => ![...sources, ...toolchain].some((s) => inside(p, s)))) {
      if (name in reasons) used.add(name);
      else missing.push({ name, problem: 'nothing tracks its version' });
    }
    for (const t of toolchain) {
      if (excused(name, `toolchain.${t.key}`) || found.some((p) => inside(p, t))) continue;
      missing.push({ name: `${name}/toolchain.${t.key}`, problem: `nothing tracks ${t.value}` });
    }
    for (const s of sources) {
      const block = text.slice(s.at, s.end);
      const url = urlOf(block);
      const sameRelease = url.includes('{{') && !/^ {4}version:/m.test(block);
      if (sameRelease || OWN.test(url) || LICENCE.test(url) || BASH_PATCH.test(url)) continue;
      if (excused(name, s.key)) continue;
      if (!found.some((p) => inside(p, s))) missing.push({ name: `${name}/${s.key}`, problem: `nothing tracks ${url}` });
    }
  }
  const stale = Object.keys(reasons).filter((k) => !used.has(k)).map((k) => ({ name: k, problem: 'is in NOT_TRACKED, but no recipe needs it any more' }));
  return [...missing, ...stale];
}

export function judge({ depName, currentValue, ignoreUnstable }, { releases, error, archived }, versioning) {
  if (error) return `the lookup failed: ${error}`;
  const found = (releases ?? []).filter((r) => versioning.isVersion(r.version));
  if (!found.length) return 'Renovate finds no releases';
  if (archived) return `${archived} is archived, so it gets no new releases`;
  const current = found.find((r) => versioning.equals(r.version, currentValue));
  if (!current && MISSING_OK[depName]) return null;
  if (!current) return `Renovate finds ${found.length} releases, but not the ${currentValue} we ship`;
  const stable = versioning.isStable(current.version) && current.isStable !== false;
  if (!stable && ignoreUnstable !== false && !PRERELEASE_OK[depName]) return `Renovate reads ${currentValue} as a prerelease, so it offers no newer version`;
  return null;
}

export function blocked(dashboard) {
  if (!dashboard.includes('<!-- manual job -->')) return [{ name: 'Dependency Dashboard', problem: 'not found, so nobody knows which updates are blocked' }];
  const section = /^## PR Edited \(Blocked\)\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(dashboard)?.[1] ?? '';
  return [...section.matchAll(/<!-- rebase-branch=(\S+) -->(?!\[)(.*)$/gm)].map(([, branch, title]) => ({
    name: branch,
    problem: `"${title.trim()}" gets no pull request: a merged or closed one left this branch behind with commits Renovate didn't make. Delete the branch`,
  }));
}

export function missingPatches(listing, recipe, version) {
  const prefix = `bash${version.replaceAll('.', '')}-`;
  const names = (text) => new Set(text.match(new RegExp(`${prefix}\\d{3}(?!\\d)`, 'g')) ?? []);
  const applied = names(recipe);
  const missing = [...names(listing)].filter((p) => !applied.has(p)).sort();
  if (!missing.length) return null;
  return { name: 'bash (official patches)', problem: `the recipe doesn't name ${missing.length} of upstream's patches for ${version}, which have no tags for Renovate to see: ${missing.join(', ')}` };
}

async function bashPatches() {
  const dir = join(root, 'packages/bash');
  const recipe = readFileSync(join(dir, 'recipe.yaml'), 'utf8');
  const version = /^version:\s*"?([\d.]+)/m.exec(recipe)[1];
  const url = `https://ftp.gnu.org/gnu/bash/bash-${version}-patches/`;
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) return { name: 'bash (official patches)', problem: `${url} answered ${res.status}` };
  return missingPatches(await res.text(), [recipe, ...readdirSync(dir, { recursive: true })].join('\n'), version);
}

export function waits(newer, now, since = Date.parse(TRACKED_SINCE)) {
  const ready = newer
    .map(({ version, date, days }) => ({ version, from: Math.max(since, date ? Date.parse(date) + days * DAY : since) }))
    .filter(({ from }) => from <= now);
  if (!ready.length) return null;
  return { version: ready.at(-1).version, days: Math.floor((now - Math.min(...ready.map((r) => r.from))) / DAY) };
}

export function lockfiles(dir = root) {
  const own = readdirSync(join(dir, 'packages')).filter((p) => existsSync(join(dir, 'packages', p, 'Cargo.lock')) && !/^builder:\s*["']?retired\b/m.test(readFileSync(join(dir, 'packages', p, 'recipe.yaml'), 'utf8')));
  return [['crates', 'crates/Cargo.lock'], ...own.sort().map((p) => [p, `packages/${p}/Cargo.lock`])].map(([name, file]) => ({ name, file, text: readFileSync(join(dir, file), 'utf8') }));
}

export function lockedCrates(text) {
  return text.split(/^\[\[package\]\]$/m).slice(1).map((p) => Object.fromEntries([...p.matchAll(/^(name|version|source) = "([^"]+)"$/gm)].map((m) => m.slice(1))));
}

async function osvApi(path, body) {
  const res = await fetch(`https://api.osv.dev/v1/${path}`, { signal: AbortSignal.timeout(30000), ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  if (!res.ok) throw new Error(`api.osv.dev answered ${res.status}`);
  return res.json();
}

function fixOf(vuln, { name, version }) {
  const fixes = vuln.affected.filter((a) => a.package?.ecosystem === 'crates.io' && a.package.name === name).flatMap((a) => a.ranges ?? []).filter((r) => r.type === 'SEMVER').flatMap((r) => r.events).map((e) => e.fixed).filter((v) => v && compareVersions(v, version) > 0);
  return fixes.sort(compareVersions)[0] ?? null;
}

const acceptedAdvisories = () => JSON.parse(readFileSync(join(root, 'scripts/accepted-advisories.json'), 'utf8'));

export async function auditCrates(locks, api = osvApi, accepted = acceptedAdvisories().filter((a) => a.lockfile)) {
  const [crates, unchecked] = [[], []];
  const found = new Set();
  const key = (...parts) => JSON.stringify(parts);
  const listed = new Set(accepted.flatMap((a) => a.advisories.map((id) => key(a.lockfile, a.crate, a.version, id))));
  let checked = 0;
  for (const { name: owner, file, text } of locks) {
    try {
      const list = lockedCrates(text);
      if (!list.length) throw new Error('no crate found in it');
      const foreign = list.filter((c) => c.source && c.source !== CRATES_IO);
      if (foreign.length) unchecked.push({ name: file, problem: `not checked: ${foreign.map((c) => `${c.name} ${c.version}`).join(', ')} not from crates.io` });
      const asked = list.filter((c) => !foreign.includes(c)).map((c) => ({ ...c, locked: c.version, version: c.version.split('+')[0] }));
      const { results } = await api('querybatch', { queries: asked.map(({ name, version }) => ({ package: { name, ecosystem: 'crates.io' }, version })) });
      if (results?.length !== asked.length || results.some((r) => r.next_page_token)) throw new Error('OSV answered only a part of the crates');
      for (const [i, { vulns = [] }] of results.entries()) {
        const all = (await Promise.all(vulns.map((v) => api(`vulns/${v.id}`)))).filter((v) => !v.affected.every((a) => /^(?:unmaintained|notice)$/.test(a.database_specific?.informational ?? ''))).sort((a, b) => Number(b.id.startsWith('RUSTSEC')) - Number(a.id.startsWith('RUSTSEC')));
        const known = all.filter((v, k) => !all.slice(0, k).some((o) => o.id === v.id || (o.aliases ?? []).includes(v.id) || (v.aliases ?? []).includes(o.id)));
        const keyOf = (v) => key(file, asked[i].name, asked[i].locked, v.id);
        for (const v of known) found.add(keyOf(v));
        const kept = known.filter((v) => !listed.has(keyOf(v)));
        if (!kept.length) continue;
        const fixes = kept.map((v) => fixOf(v, asked[i]));
        const fix = fixes.includes(null) ? `no fixed version for ${kept.filter((_, k) => !fixes[k]).map((v) => v.id).join(', ')} yet` : `fixed in ${fixes.sort(compareVersions).at(-1)}`;
        crates.push({ name: `${owner} (${asked[i].name})`, problem: `${asked[i].version} has ${kept.map((v) => v.id).join(', ')}; ${fix}` });
      }
      checked += asked.length;
    } catch (err) {
      unchecked.push({ name: file, problem: `not checked: ${err.message}` });
    }
  }
  const failed = new Set(unchecked.map((u) => u.name));
  const stale = accepted
    .map((a) => ({ ...a, gone: failed.has(a.lockfile) ? [] : a.advisories.filter((id) => !found.has(key(a.lockfile, a.crate, a.version, id))) }))
    .filter((a) => a.gone.length)
    .map((a) => ({ name: `${a.lockfile} (${a.crate} ${a.version})`, problem: `${a.gone.join(', ')} no longer applies; remove it from scripts/accepted-advisories.json` }));
  return { checked, accepted: [...found].filter((k) => listed.has(k)).length, crates, stale, unchecked };
}

export function held(newer, now) {
  const wait = waits(newer ?? [], now);
  return wait && wait.days > PATIENCE ? `${wait.version} is ready; an update has waited ${wait.days} days for a tick on the dashboard` : null;
}

export async function audit(deps, look, { width = 8, now = Date.now(), again = async () => {}, later = new Map(), dates = new Map(), repos = new Map() } = {}) {
  const problems = new Array(deps.length);
  const waiting = [];
  let checked = 0;
  let next = 0;
  const check = async (at) => {
    const seen = await look(deps[at]);
    if (seen.later) later.set(pinKey(deps[at]), seen.later);
    if (seen.releases?.length) dates.set(deps[at].depName, seen.releases.map((r) => [spelled(deps[at].depName, r.version), r.releaseTimestamp]));
    const repo = repoOf(seen.sourceUrl) ?? (/^github-/.test(deps[at].datasource) ? deps[at].packageName : undefined);
    if (repo) repos.set(deps[at].depName, repo);
    if (seen.disabled) {
      problems[at] = seen.error && `the lookup of its newer releases failed, so a security fix may be missing here: ${seen.error}`;
      return false;
    }
    problems[at] = judge({ ...deps[at], ...seen.config }, seen, seen.versioning);
    if (!problems[at]) waiting[at] = held(seen.newer, now);
    return true;
  };
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < deps.length) if (await check(next++)) checked++;
  }));
  const failed = deps.map((_, i) => i).filter((i) => problems[i]);
  if (failed.length) await again();
  for (const i of failed) await check(i);
  const named = (list) => {
    const seen = new Set();
    return deps.flatMap((dep, i) => (list[i] ? [{ name: `${dep.packageFile.split('/')[1]} (${dep.depName})`, problem: list[i] }] : [])).filter(({ name, problem }) => !seen.has(name + problem) && seen.add(name + problem));
  };
  const findings = named(problems);
  if (!checked) findings.push({ name: 'renovate.json', problem: 'no pin was checked' });
  return { checked, findings, waiting: named(waiting) };
}

const count = ({ findings, security = [], waiting = [], crates = [], stale = [], unchecked = [], guests = [] }) => guests.filter((g) => g.urgent).length + findings.length + security.length + waiting.length + crates.length + stale.length + unchecked.length;

export function workedOn({ name }, prs) {
  const [, recipe, dep] = /^(\S+) \((.*)\)$/.exec(name) ?? [];
  return prs.filter(({ title, author, files }) => files.some((f) => [`packages/${recipe}/recipe.yaml`, `packages/${recipe}/Cargo.lock`, `${recipe}/Cargo.lock`].includes(f.path)) && (author.login !== 'app/renovate' || title.includes(` ${dep} `))).map((p) => `#${p.number}`);
}

export function plan(report, open, run, prs = []) {
  const issue = open.find((i) => i.title === ISSUE_TITLE);
  if (report && !count(report)) return issue ? { action: 'close', number: issue.number, body: `Every pin is fine again: ${run}` } : { action: 'none' };
  const section = (title, list = []) => (list.length ? `## ${title}\n\n${list.map((f) => `- **${f.name}**: ${f.problem}`).join('\n')}\n\n` : '');
  const idle = (list = []) => list.filter((f) => !workedOn(f, prs).length);
  const going = new Map([...(report?.security ?? []), ...(report?.waiting ?? []), ...(report?.crates ?? [])].map((f) => [f.name, workedOn(f, prs)]).filter(([, by]) => by.length));
  const body = report
    ? `${section('Security fixes we don\'t ship yet', idle(report.security))}${section('Updates that have waited for a tick for more than 30 days', idle(report.waiting))}${section('Crates in our own lockfiles with a known vulnerability', idle(report.crates))}${section('Security fixes and old updates whose package has an open pull request', [...going].map(([name, by]) => ({ name, problem: by.join(', ') })))}${report.old?.length ? `## Old releases of our own libraries, without a known security fix\n\n${report.old.join('; ')}\n\n` : ''}${section('Linux systems inside our packages', report.guests)}${section('Accepted advisories that match nothing any more', report.stale)}${section('Not checked, so not known to be safe', report.unchecked)}${section('Pins Renovate can\'t follow', report.findings)}${report.findings.length ? 'Renovate says nothing about a pin it can\'t follow, and never offers its updates (#2800). ' : ''}What to do: docs/renovate.md, "The audit". This issue closes itself when the next audit finds nothing.\n\nLast run: ${run}`
    : `The audit didn't finish, so nobody knows whether Renovate can follow every pin: ${run}`;
  return issue ? { action: 'edit', number: issue.number, body } : { action: 'create', body };
}

async function renovate(dir) {
  const dist = join(resolve(dir), 'node_modules/renovate/dist');
  const load = (file) => import(pathToFileURL(join(dist, file)));
  const [{ GlobalConfig }, { resolveConfigPresets }, { getConfig }, { mergeChildConfig }, { applyPackageRules }, { getPkgReleases }, { getDefaultVersioning }, { filterVersions }, versionings, memory, hostRules] = await Promise.all([
    'config/global.js',
    'config/presets/index.js',
    'config/defaults.js',
    'config/utils.js',
    'util/package-rules/index.js',
    'modules/datasource/index.js',
    'modules/datasource/common.js',
    'workers/repository/process/lookup/filter.js',
    'modules/versioning/index.js',
    'util/cache/memory/index.js',
    'util/host-rules.js',
  ].map(load));
  memory.init();
  GlobalConfig.set({ platform: 'github', endpoint: 'https://api.github.com/', localDir: root, userAgent: 'homescoop-renovate-audit' });
  if (process.env.GITHUB_TOKEN) hostRules.add({ hostType: 'github', matchHost: 'api.github.com', token: process.env.GITHUB_TOKEN }, { trusted: true });
  const repo = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
  const resolved = await resolveConfigPresets(structuredClone(repo));
  const config = mergeChildConfig(getConfig(), resolved.config ?? resolved);
  const archived = new Map();
  async function archivedRepo({ datasource, packageName }) {
    if (!/^github-/.test(datasource)) return null;
    if (!archived.has(packageName)) {
      const headers = { accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN && { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }) };
      const res = await fetch(`https://api.github.com/repos/${packageName}`, { headers });
      if (!res.ok) throw new Error(`api.github.com/repos/${packageName}: ${res.status}`);
      archived.set(packageName, (await res.json()).archived);
    }
    return archived.get(packageName) ? packageName : null;
  }
  async function newerThan(depConfig, res, versioning) {
    const { currentValue } = depConfig;
    if (!versioning.isVersion(currentValue)) return [];
    const types = {};
    for (const updateType of ['minor', 'major']) {
      const typed = await applyPackageRules(mergeChildConfig({ ...depConfig, updateType }, depConfig[updateType]), 'update-type');
      types[updateType] = { approval: typed.dependencyDashboardApproval === true, days: Number(/^(\d+) days?$/.exec(typed.minimumReleaseAge ?? '')?.[1] ?? 0) };
    }
    return filterVersions(depConfig, currentValue, res.tags?.latest, res.releases, versioning)
      .sort((a, b) => versioning.sortVersions(a.version, b.version))
      .map((r) => ({ version: r.version, date: r.releaseTimestamp, ...types[versioning.getMajor(r.version) === versioning.getMajor(currentValue) ? 'minor' : 'major'] }))
      .filter((r) => r.approval);
  }
  return {
    pins: pins(repo),
    async again() {
      await new Promise((resolve) => setTimeout(resolve, 60000));
      memory.init();
    },
    async look(dep) {
      let depConfig = mergeChildConfig(config, dep);
      depConfig.versioning ??= getDefaultVersioning(depConfig.datasource);
      depConfig = await applyPackageRules(depConfig, 'pre-lookup');
      const disabled = depConfig.enabled === false;
      const versioning = versionings.get(depConfig.versioning);
      const seen = { config: { ignoreUnstable: depConfig.ignoreUnstable }, versioning };
      try {
        const res = await getPkgReleases(depConfig);
        const newer = !disabled && res?.releases?.length ? await newerThan(depConfig, res, versioning) : [];
        const { currentValue } = depConfig;
        const later = (res?.releases ?? []).filter((r) => r.isStable !== false && versioning.isVersion(r.version) && versioning.isStable(r.version) && versioning.isVersion(currentValue) && versioning.isGreaterThan(r.version, currentValue)).map((r) => r.version).sort((a, b) => versioning.sortVersions(a, b));
        if (disabled) return { disabled, sourceUrl: res?.sourceUrl, ...(res?.releases?.length && { later, releases: res.releases }) };
        return { ...seen, newer, later, sourceUrl: res?.sourceUrl, releases: res?.releases, archived: await archivedRepo(depConfig) };
      } catch (err) {
        return { ...seen, disabled, error: String(err.err?.message ?? err.message).split('\n')[0] };
      }
    },
  };
}

export const partsIn = (config, sources) => (from, recipe) => components(pins(config, from), bundled(from, sources.untracked.filter((u) => u.owner === recipe)));

export function linkedIn(config, sources, dir = root, more = {}) {
  return linkedLibraries({ dir, componentsIn: partsIn(config, sources), ...more });
}

export function withLinked(own, linked) {
  return [...own.map((c) => ({ ...c, sharedBy: linked.sharedBy.get(JSON.stringify([c.owner, c.dep])) })), ...linked.components];
}

export function laterThan(later) {
  const newer = (c) => later.get(c.key)?.map((v) => spelled(c.dep, v)) ?? [...later].filter(([key]) => JSON.parse(key)[1] === c.dep).flatMap(([, list]) => list).map((v) => spelled(c.dep, v)).filter((v) => compareUpstream(v, c.version) > 0).sort(compareUpstream);
  return (c) => {
    if (!c.ours) return later.has(c.key) || newer(c).length ? newer(c) : undefined;
    return [...newer(c), ...(compareUpstream(c.ours.version, c.version) > 0 ? [c.ours.version] : [])].sort(compareUpstream);
  };
}

function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8' });
}

export function planUnfixed(report, open, run) {
  const issue = open.find((i) => i.title === UNFIXED_TITLE);
  if (!report || (!issue && !report.unfixed?.length)) return { action: 'none' };
  const list = report.unfixed?.length ? report.unfixed.map((f) => `- **${f.name}**: ${f.problem}`).join('\n') : 'None today.';
  const gaps = report.unchecked?.length ? 'Some sources or packages could not be checked in this run, so the list may be incomplete.\n\n' : '';
  const body = `Vulnerabilities in what we ship for which the audit knows no release with the fix. Nothing to do until there is one: a line then moves to "${ISSUE_TITLE}" by itself. If our build can't reach the code, an entry in scripts/accepted-advisories.json removes the line.\n\n${gaps}${list}\n\nThis list is rewritten every day and never closed by the audit. More: docs/renovate.md, "The audit".\n\nLast run: ${run}`;
  return issue ? { action: 'edit', number: issue.number, body } : { action: 'create', body };
}

function apply(title, { action, number, body }) {
  if (action === 'create') gh('issue', 'create', '--title', title, '--body', body);
  if (action === 'edit') gh('issue', 'edit', String(number), '--body', body);
  if (action === 'close') gh('issue', 'close', String(number), '--comment', body);
  console.log(`${title}: ${action}${number ? ` #${number}` : ''}`);
}

function file(report, run) {
  const open = [ISSUE_TITLE, UNFIXED_TITLE].flatMap((title) => JSON.parse(gh('issue', 'list', '--state', 'open', '--search', `in:title "${title}"`, '--json', 'number,title')));
  const prs = JSON.parse(gh('pr', 'list', '--state', 'open', '--limit', '200', '--json', 'number,title,author,files'));
  apply(ISSUE_TITLE, plan(report, open, run, prs));
  apply(UNFIXED_TITLE, planUnfixed(report, open, run));
}

async function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  if (argv.includes('--issue')) {
    file(process.env.REPORT ? JSON.parse(process.env.REPORT) : null, option('--issue'));
    return;
  }
  const dir = option('--renovate');
  if (!dir) {
    console.error('usage: renovate-audit.mjs --renovate <dir with node_modules/renovate> [--dashboard <file>]\n       REPORT=<json> renovate-audit.mjs --issue <run url>');
    process.exit(2);
  }
  const { pins: deps, look, again } = await renovate(dir);
  const later = new Map();
  const dates = new Map();
  const repos = new Map();
  const report = await audit(deps, look, { again, later, dates, repos });
  const all = acceptedAdvisories();
  const config = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
  const sources = JSON.parse(readFileSync(join(root, 'scripts/advisory-sources.json'), 'utf8'));
  const linked = linkedIn(config, sources);
  const inCrates = await crateLibraries(rustPackages(root), sources, registry, goPackages(root));
  const inside = await languageParts(root, { ...sources.languages, ...sources.bundles });
  const pinned = await pinnedPackages({ dir: root, componentsIn: partsIn(config, sources), deprecated: registry.deprecated });
  for (const [dep, url] of inside.repos) if (!repos.has(dep)) repos.set(dep, repoOf(url));
  for (const { library, tags } of Object.values(sources.crates)) if (library && !repos.has(library)) repos.set(library, repoOf(tags));
  const newer = laterThan(later);
  const { checked: programs, accepted: known, stale: gone, unchecked, ...found } = await auditAdvisories([...withLinked(components(deps), linked), ...inCrates.components, ...inside.components, ...pinned.components], {
    config: sources,
    accepted: all.filter((a) => a.package),
    later: (c) => (c.pinned ? [c.ours.version].filter((v) => compareUpstream(v, c.version) > 0) : c.crate ? (inCrates.later.get(JSON.stringify([c.dep, c.version])) ?? inside.later.get(JSON.stringify([c.dep, c.version]))) : newer(c)),
    dates: (c) => dates.get(c.dep) ?? [],
    notes: noteReader({ sources: sources.notes, repos }),
    notChecked: [...linked.unchecked, ...pinned.unchecked],
    gaps: [...inCrates.unchecked, ...inside.unchecked],
    unread: new Set([...inCrates.unread, ...inside.unread]),
  });
  report.old = onlyOld([...linked.old, ...pinned.old], found.security);
  report.guests = await guestImages(root, sources.guests);
  const { checked: locked, accepted, ...rust } = await auditCrates(lockfiles());
  Object.assign(report, rust, found, { stale: [...gone, ...rust.stale], unchecked: [...unchecked, ...inCrates.unchecked, ...inside.unchecked, { name: 'copies of other projects inside our packages', problem: `not checked: the audit doesn't read their versions: ${sources.unread}` }, ...rust.unchecked] });
  report.findings.push(...untracked(config), ...linked.findings);
  const patches = await bashPatches();
  if (patches) report.findings.push(patches);
  const dashboard = option('--dashboard');
  if (dashboard) report.findings.push(...blocked(readFileSync(dashboard, 'utf8')));
  for (const f of [...report.security, ...report.unfixed, ...report.waiting, ...report.crates, ...report.guests, ...report.stale, ...report.unchecked, ...report.findings]) console.log(`renovate-audit: ${f.name}: ${f.problem}`);
  if (report.old.length) console.log(`renovate-audit: old releases of our own libraries, without a known security fix: ${report.old.join('; ')}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `report=${JSON.stringify(report)}\n`);
  console.log(`renovate-audit: ${report.unfixed.length} package(s) with a known problem and no released fix`);
  if (count(report)) {
    console.log(`renovate-audit: FAIL ${count(report)} problem(s), ${report.checked} pins, ${programs} programs and libraries and ${locked} crates checked, ${accepted + known} advisories accepted`);
    process.exitCode = 1;
  } else console.log(`renovate-audit: PASS ${report.checked} pins, ${programs} programs and libraries and ${locked} crates, ${accepted + known} advisories accepted`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await main(process.argv.slice(2));
