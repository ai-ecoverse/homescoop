#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const ISSUE_TITLE = 'renovate-audit: pins Renovate can\'t follow';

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
  'emscripten-cache': 'moves with wasm-emscripten',
  'llvm-emscripten': 'the LLVM commit that wasm-emscripten\'s release names',
  'slicc-box64': 'Debian 13\'s build, which moves with Debian\'s archive',
  'slicc-box64/*': 'Debian 13\'s builds, which move with Debian\'s archive',
  'unkernel-pam-slicc': 'our own module; only Linux-PAM\'s headers are used',
  'wasi-cargo': 'moves with wasi-rustc: cargo from the same Rust source',
  'wasi-rustc-names': 'moves with wasi-rustc',
  'wasi-zig-libc-src': 'moves with wasi-zig',
  'wasix-f2c': 'CLAPACK 3.2.1, its last release',
  'wine64-fs': 'Wine stays at 10 until box64 runs Wine 11',
  zip: 'Info-ZIP\'s last release',
  'zip/unzip': 'Info-ZIP\'s last release',
  'aws-cli/*': 'AWS pins these in its own lock file',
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
};

const OWN = /^https:\/\/(?:registry\.npmjs\.org\/@ai-ecoverse|(?:raw\.githubusercontent|github)\.com\/ai-ecoverse)\//;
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
  return files(dir).flatMap(({ packageFile, text }) => pinsIn(config, packageFile, text));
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
    const inside = (p, s) => p.at >= s.at - 1 && p.at < s.end;
    const own = /^source:\n(?: {2}#.*\n)* {2}in-tree:/m.test(text) || OWN.test(urlOf(/^source:\n(?:^ .*\n|^\n)*/m.exec(text)?.[0] ?? ''));
    if (!own && !found.some((p) => !sources.some((s) => inside(p, s)))) {
      if (name in reasons) used.add(name);
      else missing.push({ name, problem: 'nothing tracks its version' });
    }
    for (const s of sources) {
      const block = text.slice(s.at, s.end);
      const url = urlOf(block);
      const sameRelease = url.includes('{{') && !/^ {4}version:/m.test(block);
      if (sameRelease || OWN.test(url) || LICENCE.test(url)) continue;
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

export async function audit(deps, look, width = 8) {
  const problems = new Array(deps.length);
  let checked = 0;
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < deps.length) {
      const at = next++;
      const seen = await look(deps[at]);
      if (seen.disabled) continue;
      checked++;
      problems[at] = judge({ ...deps[at], ...seen.config }, seen, seen.versioning);
    }
  }));
  const findings = deps.flatMap((dep, i) => (problems[i] ? [{ name: `${dep.packageFile.split('/')[1]} (${dep.depName})`, problem: problems[i] }] : []));
  if (!checked) findings.push({ name: 'renovate.json', problem: 'no pin was checked' });
  return { checked, findings };
}

export function plan(report, open, run) {
  const issue = open.find((i) => i.title === ISSUE_TITLE);
  if (report && !report.findings.length) return issue ? { action: 'close', number: issue.number, body: `Every pin is fine again: ${run}` } : { action: 'none' };
  const body = report
    ? `Renovate can't follow these, so it will never offer their updates, security releases included. It says nothing about them itself (#2800).\n\n${report.findings.map((f) => `- **${f.name}**: ${f.problem}`).join('\n')}\n\nFix the datasource in \`renovate.json\` (docs/renovate.md, "The audit"). This issue closes itself when the next audit finds nothing.\n\nLast run: ${run}`
    : `The audit didn't finish, so nobody knows whether Renovate can follow every pin: ${run}`;
  return issue ? { action: 'edit', number: issue.number, body } : { action: 'create', body };
}

async function renovate(dir) {
  const dist = join(resolve(dir), 'node_modules/renovate/dist');
  const load = (file) => import(pathToFileURL(join(dist, file)));
  const [{ GlobalConfig }, { resolveConfigPresets }, { getConfig }, { mergeChildConfig }, { applyPackageRules }, { getPkgReleases }, { getDefaultVersioning }, versionings, memory, hostRules] = await Promise.all([
    'config/global.js',
    'config/presets/index.js',
    'config/defaults.js',
    'config/utils.js',
    'util/package-rules/index.js',
    'modules/datasource/index.js',
    'modules/datasource/common.js',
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
  return {
    pins: pins(repo),
    async look(dep) {
      let depConfig = mergeChildConfig(config, dep);
      depConfig.versioning ??= getDefaultVersioning(depConfig.datasource);
      depConfig = await applyPackageRules(depConfig, 'pre-lookup');
      if (depConfig.enabled === false) return { disabled: true };
      const versioning = versionings.get(depConfig.versioning);
      const seen = { config: { ignoreUnstable: depConfig.ignoreUnstable }, versioning };
      try {
        const res = await getPkgReleases(depConfig);
        return { ...seen, releases: res?.releases, archived: await archivedRepo(depConfig) };
      } catch (err) {
        return { ...seen, error: String(err.err?.message ?? err.message).split('\n')[0] };
      }
    },
  };
}

function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8' });
}

function file(report, run) {
  const open = JSON.parse(gh('issue', 'list', '--state', 'open', '--search', `in:title "${ISSUE_TITLE}"`, '--json', 'number,title'));
  const { action, number, body } = plan(report, open, run);
  if (action === 'create') gh('issue', 'create', '--title', ISSUE_TITLE, '--body', body);
  if (action === 'edit') gh('issue', 'edit', String(number), '--body', body);
  if (action === 'close') gh('issue', 'close', String(number), '--comment', body);
  console.log(`renovate-audit issue: ${action}${number ? ` #${number}` : ''}`);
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
  const { pins: deps, look } = await renovate(dir);
  const report = await audit(deps, look);
  report.findings.push(...untracked(JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'))));
  const patches = await bashPatches();
  if (patches) report.findings.push(patches);
  const dashboard = option('--dashboard');
  if (dashboard) report.findings.push(...blocked(readFileSync(dashboard, 'utf8')));
  for (const f of report.findings) console.log(`renovate-audit: ${f.name}: ${f.problem}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `report=${JSON.stringify(report)}\n`);
  if (report.findings.length) {
    console.log(`renovate-audit: FAIL ${report.findings.length} problem(s), ${report.checked} pins checked`);
    process.exitCode = 1;
  } else console.log(`renovate-audit: PASS ${report.checked} pins`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await main(process.argv.slice(2));
