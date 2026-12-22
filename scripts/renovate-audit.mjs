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

export function pins(config, dir = root) {
  const manager = config.customManagers.find((m) => m.managerFilePatterns.some((p) => p.includes('recipe')));
  const out = [];
  for (const name of readdirSync(join(dir, 'packages')).sort()) {
    const packageFile = `packages/${name}/recipe.yaml`;
    if (!existsSync(join(dir, packageFile))) continue;
    for (const { groups } of readFileSync(join(dir, packageFile), 'utf8').matchAll(new RegExp(manager.matchStrings[0], 'g'))) {
      const { registryUrl, ...dep } = Object.fromEntries(Object.entries(groups).filter(([, v]) => v !== undefined));
      dep.depName ??= dep.datasource;
      dep.packageName ??= dep.depName;
      out.push({ ...dep, packageFile, manager: 'custom.regex', ...(registryUrl && { registryUrls: [registryUrl] }) });
    }
  }
  return out;
}

export function judge({ depName, currentValue, ignoreUnstable }, { releases, error, archived }, versioning) {
  if (error) return `the lookup failed: ${error}`;
  const found = (releases ?? []).filter((r) => versioning.isVersion(r.version));
  if (!found.length) return 'Renovate finds no releases';
  if (archived) return `${archived} is archived, so it gets no new releases`;
  const current = found.find((r) => versioning.equals(r.version, currentValue));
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

export async function audit(deps, look) {
  const findings = [];
  let checked = 0;
  for (const dep of deps) {
    const seen = await look(dep);
    if (seen.disabled) continue;
    checked++;
    const problem = judge({ ...dep, ...seen.config }, seen, seen.versioning);
    if (problem) findings.push({ name: `${dep.packageFile.split('/')[1]} (${dep.depName})`, problem });
  }
  if (!checked) findings.push({ name: 'renovate.json', problem: 'no pin was checked' });
  return { checked, findings };
}

export function plan(report, open, run) {
  const issue = open.find((i) => i.title === ISSUE_TITLE);
  if (report && !report.findings.length) return issue ? { action: 'close', number: issue.number, body: `Every pin is fine again: ${run}` } : { action: 'none' };
  const body = report
    ? `Renovate can't follow these pins, so it will never offer their updates, security releases included. It says nothing about them itself (#2800).\n\n${report.findings.map((f) => `- **${f.name}**: ${f.problem}`).join('\n')}\n\nFix the datasource in \`renovate.json\` (docs/renovate.md, "The audit"). This issue closes itself when the next audit finds nothing.\n\nLast run: ${run}`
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
