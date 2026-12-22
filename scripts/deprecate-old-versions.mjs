#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import semver from 'semver';

const root = fileURLToPath(new URL('..', import.meta.url));
const REGISTRY = 'https://registry.npmjs.org/';
const PNPM = join(root, 'node_modules/pnpm/bin/pnpm.mjs');
const PNPM_ACCEPTS = ['application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*', 'application/json; q=1.0, */*'];
const DAY = 24 * 60 * 60 * 1000;

export const PLACEHOLDERS = ['0.0.0', '0.0.0-stage'];
export const PLACEHOLDER_TEXT = 'Placeholder without a program. Please install the latest version.';
export const KEEP = JSON.parse(readFileSync(join(root, 'scripts/deprecate-keep.json'), 'utf8'));
export const USAGE = `usage: deprecate-old-versions.mjs <package>@<fixed version> [--range <range>] [--yes]
       deprecate-old-versions.mjs <package> --placeholders [--yes]

Deprecates the versions of a package before the fixed one (or those in --range),
its placeholders first. --placeholders deprecates only the placeholders.
Without --yes it only prints what it would do. Run npm ci first.`;

export const fixText = (name, fixed) => `Security fixes are in ${fixed}. Please update: npm install -g ${name}@${fixed}`;

const isPlaceholder = (version) => PLACEHOLDERS.includes(version);
const textOf = (packument, version) => packument.versions?.[version]?.deprecated || '';

export function plan(packument, { fixed: asked, range: askedRange, placeholdersOnly = false, keep = {}, now = Date.now() }) {
  const { name } = packument;
  const versions = Object.keys(packument.versions ?? {});
  const latest = packument['dist-tags']?.latest;
  const fixed = placeholdersOnly ? latest : asked;
  const range = askedRange ?? `<${fixed}`;
  const problems = [];
  const matched = placeholdersOnly ? [] : versions.filter((v) => !isPlaceholder(v) && semver.satisfies(v, range, { includePrerelease: true })).sort(semver.compare);
  if (!fixed || isPlaceholder(fixed)) problems.push(`${name} has no real release yet`);
  if (!placeholdersOnly) {
    const published = Date.parse(packument.time?.[fixed]);
    if (!versions.includes(fixed)) problems.push(`${name}@${fixed} is not on npm`);
    else if (!(now - published > DAY)) problems.push(`${fixed} is not a day old (published ${packument.time?.[fixed]}): pnpm would pass over it and install an older version`);
    if (fixed !== latest) problems.push(`${fixed} is not npm's latest, ${latest} is`);
    if (textOf(packument, fixed)) problems.push(`${fixed} is itself deprecated: ${textOf(packument, fixed)}`);
    if (semver.validRange(range) === null) problems.push(`"${range}" is not a semver range`);
    else if (!matched.length) problems.push(`${range} matches no version`);
    const tooNew = matched.filter((v) => semver.valid(fixed) && semver.gte(v, fixed));
    if (tooNew.length) problems.push(`${range} also matches ${tooNew.join(', ')}, not older than ${fixed}`);
    const gone = Object.keys(keep).filter((v) => !versions.includes(v));
    if (gone.length) problems.push(`scripts/deprecate-keep.json keeps ${gone.join(', ')}, which npm doesn't have`);
  }
  const kept = matched.filter((v) => Object.hasOwn(keep, v));
  const placeholders = PLACEHOLDERS.filter((v) => versions.includes(v));
  const old = matched.filter((v) => !kept.includes(v));
  const writes = [{ text: PLACEHOLDER_TEXT, versions: placeholders }, { text: fixText(name, fixed), versions: old }]
    .map((w) => ({ ...w, versions: w.versions.filter((v) => textOf(packument, v) !== w.text) }))
    .filter((w) => w.versions.length);
  return { name, fixed, range, matched, kept, placeholders, old, writes, problems };
}

export function undoOf(writes, packument) {
  return writes.toReversed().flatMap(({ versions }) => [...Map.groupBy(versions, (v) => textOf(packument, v))].map(([text, group]) => ({ text, versions: group })));
}

export const specOf = (name, versions) => `${name}@${versions.join(' || ')}`;

const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
const commandOf = (name, { text, versions }) => `npm-2fa run deprecate ${quote(specOf(name, versions))} ${quote(text)}`;

export function resolvedIn(lockfile) {
  const packages = lockfile.split('\npackages:\n')[1]?.split('\nsnapshots:\n')[0] ?? '';
  return [...packages.matchAll(/^ {2}'?(@?[^@\s']+)@([^\s':]+)'?:$/gm)].map(([, name, version]) => ({ name, version }));
}

function exec(command, args, options = {}) {
  return new Promise((done) => {
    const child = spawn(command, args, options);
    let out = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { out += d; });
    child.on('error', (err) => done({ code: -1, out: err.message }));
    child.on('close', (code) => done({ code: code ?? -1, out }));
  });
}

async function pooled(items, size, fn) {
  const out = [];
  const queue = items.entries();
  await Promise.all(Array.from({ length: size }, async () => {
    for (const [i, item] of queue) out[i] = await fn(item);
  }));
  return out;
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`registry GET ${url} -> ${res.status}`);
  return res.json();
}

const urlOf = (registry, name) => `${registry}${name.replace('/', '%2f')}`;

async function resolveOnce(spec, registry) {
  const home = mkdtempSync(join(tmpdir(), 'homescoop-deprecate-'));
  try {
    const cwd = join(home, 'project');
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'package.json'), '{}\n');
    const r = await exec(process.execPath, [PNPM, 'add', '--lockfile-only', `--registry=${registry}`, spec], { cwd, env: { PATH: process.env.PATH, HOME: home }, timeout: 120_000 });
    const lock = join(cwd, 'pnpm-lock.yaml');
    return { ...r, resolved: r.code === 0 && existsSync(lock) ? resolvedIn(readFileSync(lock, 'utf8')) : [] };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

export async function resolveWithPnpm(spec, name, { registry = REGISTRY, attempts = 3 } = {}) {
  let r;
  for (let i = 0; i < attempts; i++) {
    r = await resolveOnce(spec, registry);
    if (r.resolved.some((p) => p.name === name)) break;
  }
  const got = r.resolved.filter((p) => p.name === name || p.name.startsWith('@ai-ecoverse/')).map((p) => `${p.name}@${p.version}`);
  const empty = r.resolved.filter((p) => isPlaceholder(p.version)).map((p) => `${p.name}@${p.version}`);
  let problem = '';
  if (empty.length) problem = `gets the placeholder ${empty.join(', ')}`;
  else if (!r.resolved.some((p) => p.name === name)) problem = `gets nothing: ${/╰─▶ (.*)/.exec(r.out)?.[1] ?? `pnpm exited ${r.code}: ${r.out.trim()}`}`;
  return { spec, got, problem };
}

export function ourRecipes(dir = join(root, 'packages')) {
  return readdirSync(dir)
    .map((d) => join(dir, d, 'package/package.json'))
    .filter((f) => existsSync(f))
    .map((f) => JSON.parse(readFileSync(f, 'utf8')).name);
}

export async function dependentsOf(name, { registry = REGISTRY, recipes = ourRecipes() } = {}) {
  const names = new Set(recipes);
  for (let from = 0, total = 1; from < total; from += 250) {
    const page = await getJson(`${registry}-/v1/search?text=scope:ai-ecoverse&size=250&from=${from}`);
    if (!page) throw new Error(`${registry} has no package search`);
    total = page.total;
    for (const { package: p } of page.objects) names.add(p.name);
  }
  const manifests = (await pooled([...names], 16, (n) => getJson(`${urlOf(registry, n)}/latest`))).filter(Boolean);
  const found = new Set([name]);
  for (const target of found) {
    for (const m of manifests) {
      if ([m.dependencies, m.peerDependencies, m.optionalDependencies].some((d) => d && Object.hasOwn(d, target))) found.add(m.name);
    }
  }
  found.delete(name);
  return [...found].sort();
}

async function shown(name, writes, { registry, pollMs, waitMs }) {
  const end = Date.now() + waitMs;
  for (;;) {
    const seen = await Promise.all(PNPM_ACCEPTS.map((accept) => getJson(urlOf(registry, name), { accept }).catch(() => null)));
    if (seen.every((p) => p && writes.every((w) => w.versions.every((v) => textOf(p, v) === w.text)))) return true;
    if (Date.now() + pollMs > end) return false;
    await sleep(pollMs);
  }
}

async function deprecate(name, write, { registry, npm2fa, log }) {
  log(commandOf(name, write));
  const r = await exec(npm2fa, ['run', 'deprecate', specOf(name, write.versions), write.text, `--registry=${registry}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.code !== 0) log(`npm-2fa exited ${r.code}: ${r.out.trim()}`);
  return r.code === 0;
}

async function takeBack(name, attempted, packument, options) {
  const now = await getJson(`${urlOf(options.registry, name)}?write=true`).catch(() => null);
  const changed = attempted
    .map((w) => ({ ...w, versions: w.versions.filter((v) => w.done || !now || textOf(now, v) !== textOf(packument, v)) }))
    .filter((w) => w.versions.length);
  const undo = undoOf(changed, packument);
  for (const w of undo) await deprecate(name, w, options);
  return !undo.length || shown(name, undo, options);
}

function describe(p, packument, keep, log) {
  const list = (versions) => versions.map((v) => `\n    ${v}${textOf(packument, v) ? ` (now: ${textOf(packument, v)})` : ''}`).join('');
  log(`${p.name}: npm's latest is ${packument['dist-tags']?.latest}`);
  log(`  placeholders, deprecated first: ${p.placeholders.length || 'none'}${list(p.placeholders)}`);
  if (p.placeholders.length) log(`  text: ${PLACEHOLDER_TEXT}`);
  if (p.matched.length) {
    log(`  ${p.range} matches ${p.matched.length}, ${p.old.length} to deprecate:${list(p.old)}`);
    log(`  text: ${fixText(p.name, p.fixed)}`);
  }
  for (const v of p.kept) log(`  kept: ${v} (${keep[v]})`);
  const rest = p.old.length + p.placeholders.length - p.writes.reduce((n, w) => n + w.versions.length, 0);
  if (rest) log(`  ${rest} of them already have their text`);
}

export async function run({ name, fixed, range, placeholdersOnly = false, yes = false, registry = REGISTRY, npm2fa = 'npm-2fa', keep = KEEP[name] ?? {}, recipes = ourRecipes(), now = Date.now(), pollMs = 15_000, waitMs = 15 * 60_000, log = console.log }) {
  const options = { registry, npm2fa, pollMs, waitMs, log };
  const packument = await getJson(`${urlOf(registry, name)}?write=true`);
  if (!packument) {
    log(`deprecate: REFUSED: ${name} is not on npm`);
    return 1;
  }
  const p = plan(packument, { fixed, range, placeholdersOnly, keep, now });
  describe(p, packument, keep, log);
  if (p.problems.length) {
    for (const problem of p.problems) log(`deprecate: REFUSED: ${problem}`);
    return 1;
  }
  if (!p.writes.length) {
    log('deprecate: PASS: nothing to change');
    return 0;
  }

  const requests = [[name, name], [`${name}@*`, name], ...(await dependentsOf(name, { registry, recipes })).map((d) => [d, d])];
  const check = async (when) => {
    log(`pnpm add ${when}:`);
    const results = await pooled(requests, 6, ([spec, wanted]) => resolveWithPnpm(spec, wanted, { registry }));
    for (const r of results) log(`  ${r.spec}: ${r.problem || r.got.join(', ')}`);
    return results.filter((r) => r.problem);
  };
  const before = (await check('before the change')).map((r) => r.spec);
  if (before.length && !placeholdersOnly) {
    log(`deprecate: REFUSED: ${before.join(', ')} can't be installed even before the change`);
    return 1;
  }
  if (!yes) {
    log('deprecate: DRY RUN: nothing changed; --yes does it');
    return 0;
  }

  const undoCommands = undoOf(p.writes, packument).map((w) => `\n  ${commandOf(name, w)}`).join('');
  log(`npm's cache can take minutes to show the change. If this stops before its last line, take the change back with:${undoCommands}`);
  const attempted = [];
  let reason = '';
  try {
    for (const w of p.writes) {
      const entry = { ...w, done: false };
      attempted.push(entry);
      entry.done = await deprecate(name, w, options);
      if (!entry.done) throw new Error('npm-2fa failed');
    }
    if (!(await shown(name, p.writes, options))) throw new Error(`npm did not show the change within ${Math.round(waitMs / 60_000)} minutes`);
    const failed = (await check('after the change')).filter((r) => !before.includes(r.spec));
    reason = failed.map((r) => `${r.spec} ${r.problem}`).join('; ');
  } catch (err) {
    reason = err.message;
  }
  if (!reason) {
    log(`deprecate: PASS: ${p.writes.map((w) => specOf(name, w.versions)).join(' and ')}`);
    return 0;
  }
  log(`${reason}. Taking the change back.`);
  const back = await takeBack(name, attempted, packument, options);
  log(back ? `deprecate: TAKEN BACK: ${reason}. ${name} is as it was` : `deprecate: NOT TAKEN BACK: ${reason}. npm doesn't show the old state; run by hand:${undoCommands}`);
  return 1;
}

export function parse(argv) {
  const out = { yes: false, placeholdersOnly: false };
  const rest = [...argv];
  while (rest.length) {
    const arg = rest.shift();
    if (arg === '--yes') out.yes = true;
    else if (arg === '--placeholders') out.placeholdersOnly = true;
    else if (arg === '--range' && rest.length) out.range = rest.shift();
    else if (arg.startsWith('-') || out.name) return null;
    else {
      const at = arg.lastIndexOf('@');
      out.name = at > 0 ? arg.slice(0, at) : arg;
      if (at > 0) out.fixed = arg.slice(at + 1);
    }
  }
  if (!out.name || (out.placeholdersOnly ? out.fixed || out.range : !semver.valid(out.fixed))) return null;
  return out;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const options = parse(process.argv.slice(2));
  if (!options) {
    console.error(USAGE);
    process.exit(2);
  }
  process.exitCode = await run(options);
}
