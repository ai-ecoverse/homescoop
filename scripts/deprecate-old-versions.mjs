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
       deprecate-old-versions.mjs <package>... --placeholders [--yes]

Deprecates the versions of a package before the fixed one (or those in --range),
its placeholders first. --placeholders deprecates only the placeholders, of one
or more packages, and waits for npm's cache once.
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

export async function manifestsOf({ registry = REGISTRY, recipes = ourRecipes() } = {}) {
  const names = new Set(recipes);
  for (let from = 0, total = 1; from < total; from += 250) {
    const page = await getJson(`${registry}-/v1/search?text=scope:ai-ecoverse&size=250&from=${from}`);
    if (!page) throw new Error(`${registry} has no package search`);
    total = page.total;
    for (const { package: p } of page.objects) names.add(p.name);
  }
  return (await pooled([...names], 16, (n) => getJson(`${urlOf(registry, n)}/latest`))).filter(Boolean);
}

export function dependentsOf(name, manifests) {
  const found = new Set([name]);
  for (const target of found) {
    for (const m of manifests) {
      if ([m.dependencies, m.peerDependencies, m.optionalDependencies].some((d) => d && Object.hasOwn(d, target))) found.add(m.name);
    }
  }
  found.delete(name);
  return [...found].sort();
}

async function hidden(jobs, { registry, pollMs, waitMs }) {
  const end = Date.now() + waitMs;
  let left = jobs;
  for (;;) {
    const seen = await pooled(left, 16, ({ name, writes }) => Promise.all(PNPM_ACCEPTS.map((accept) => getJson(urlOf(registry, name), { accept }).catch(() => null)))
      .then((docs) => docs.every((p) => p && writes.every((w) => w.versions.every((v) => textOf(p, v) === w.text)))));
    left = left.filter((_, i) => !seen[i]);
    if (!left.length || Date.now() + pollMs > end) return left;
    await sleep(pollMs);
  }
}

async function deprecate(name, write, { registry, npm2fa, log }) {
  log(commandOf(name, write));
  const r = await exec(npm2fa, ['run', 'deprecate', specOf(name, write.versions), write.text, `--registry=${registry}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.code !== 0) log(`npm-2fa exited ${r.code}: ${r.out.trim()}`);
  return r.code === 0;
}

async function takeBack(failed, options) {
  const jobs = [];
  for (const { name, packument, attempted } of failed) {
    const now = await getJson(`${urlOf(options.registry, name)}?write=true`).catch(() => null);
    const changed = attempted
      .map((w) => ({ ...w, versions: w.versions.filter((v) => w.done || !now || textOf(now, v) !== textOf(packument, v)) }))
      .filter((w) => w.versions.length);
    const writes = undoOf(changed, packument);
    for (const w of writes) await deprecate(name, w, options);
    if (writes.length) jobs.push({ name, writes });
  }
  return (await hidden(jobs, options)).map((j) => j.name);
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

export async function run({ names, fixed, range, placeholdersOnly = false, yes = false, registry = REGISTRY, npm2fa = 'npm-2fa', keep: kept, recipes = ourRecipes(), now = Date.now(), pollMs = 15_000, waitMs = 15 * 60_000, log = console.log }) {
  const options = { registry, npm2fa, pollMs, waitMs, log };
  const refused = [];
  const jobs = [];
  for (const name of names) {
    const packument = await getJson(`${urlOf(registry, name)}?write=true`);
    if (!packument) {
      refused.push(`${name} is not on npm`);
      continue;
    }
    const keep = kept ?? KEEP[name] ?? {};
    const p = plan(packument, { fixed, range, placeholdersOnly, keep, now });
    describe(p, packument, keep, log);
    refused.push(...p.problems);
    if (p.writes.length) jobs.push({ name, packument, writes: p.writes, attempted: [], undo: undoOf(p.writes, packument), reasons: [] });
  }
  if (refused.length) {
    for (const problem of refused) log(`deprecate: REFUSED: ${problem}`);
    return 1;
  }
  if (!jobs.length) {
    log('deprecate: PASS: nothing to change');
    return 0;
  }

  const manifests = await manifestsOf({ registry, recipes });
  const requests = new Map();
  for (const job of jobs) {
    for (const [spec, wanted] of [[job.name, job.name], [`${job.name}@*`, job.name], ...dependentsOf(job.name, manifests).map((d) => [d, d])]) {
      if (!requests.has(spec)) requests.set(spec, { spec, wanted, jobs: [] });
      requests.get(spec).jobs.push(job);
    }
  }
  const check = async (when, list) => {
    log(`pnpm add ${when}:`);
    const results = await pooled(list, 6, async (request) => ({ ...request, ...(await resolveWithPnpm(request.spec, request.wanted, { registry })) }));
    for (const r of results) log(`  ${r.spec}: ${r.problem || r.got.join(', ')}`);
    return results.filter((r) => r.problem);
  };
  const before = (await check('before the change', [...requests.values()])).map((r) => r.spec);
  if (before.length && !placeholdersOnly) {
    log(`deprecate: REFUSED: ${before.join(', ')} can't be installed even before the change`);
    return 1;
  }
  if (!yes) {
    log('deprecate: DRY RUN: nothing changed; --yes does it');
    return 0;
  }

  const byHand = (list) => list.flatMap((job) => job.undo.map((w) => `\n  ${commandOf(job.name, w)}`)).join('');
  log(`npm's cache can take minutes to show the change. If this stops before its last line, take the change back with:${byHand(jobs)}`);
  for (const job of jobs) {
    for (const w of job.writes) {
      const entry = { ...w, done: false };
      job.attempted.push(entry);
      entry.done = await deprecate(job.name, w, options);
      if (!entry.done) break;
    }
    if (job.attempted.some((w) => !w.done)) {
      job.reasons.push('npm-2fa failed');
      break;
    }
  }
  const written = jobs.filter((job) => job.attempted.length && !job.reasons.length);
  for (const { name } of await hidden(written, options)) written.find((job) => job.name === name).reasons.push(`npm did not show the change within ${Math.round(waitMs / 60_000)} minutes`);
  const visible = written.filter((job) => !job.reasons.length);
  if (visible.length) {
    try {
      const failed = await check('after the change', [...requests.values()].filter((r) => r.jobs.some((job) => visible.includes(job))));
      for (const r of failed.filter((f) => !before.includes(f.spec))) for (const job of r.jobs) if (visible.includes(job)) job.reasons.push(`${r.spec} ${r.problem}`);
    } catch (err) {
      for (const job of visible) job.reasons.push(err.message);
    }
  }
  const failed = jobs.filter((job) => job.reasons.length);
  if (failed.length) log(`Taking back ${failed.map((job) => job.name).join(', ')}.`);
  const stuck = await takeBack(failed, options);
  for (const job of jobs) {
    const reason = job.reasons.join('; ');
    if (!job.attempted.length) log(`deprecate: NOT DONE: ${job.name}: stopped before it; the same command goes on from here`);
    else if (!reason) log(`deprecate: PASS: ${job.writes.map((w) => specOf(job.name, w.versions)).join(' and ')}`);
    else if (!stuck.includes(job.name)) log(`deprecate: TAKEN BACK: ${reason}. ${job.name} is as it was`);
    else log(`deprecate: NOT TAKEN BACK: ${reason}. npm doesn't show the old state; run by hand:${byHand([job])}`);
  }
  return failed.length ? 1 : 0;
}

export function parse(argv) {
  const out = { names: [], yes: false, placeholdersOnly: false };
  const rest = [...argv];
  while (rest.length) {
    const arg = rest.shift();
    if (arg === '--yes') out.yes = true;
    else if (arg === '--placeholders') out.placeholdersOnly = true;
    else if (arg === '--range' && rest.length) out.range = rest.shift();
    else if (arg.startsWith('-')) return null;
    else {
      const at = arg.lastIndexOf('@');
      const name = at > 0 ? arg.slice(0, at) : arg;
      if (!out.names.includes(name)) out.names.push(name);
      if (at > 0) out.fixed = arg.slice(at + 1);
    }
  }
  if (out.placeholdersOnly ? !out.names.length || out.fixed || out.range : out.names.length !== 1 || !semver.valid(out.fixed)) return null;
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
