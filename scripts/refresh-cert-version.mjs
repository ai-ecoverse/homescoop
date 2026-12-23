#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = 'cert-version';
const CERT_FILE = /^packages\/[^/]+\/(?:cert\/meta\.json|(?:cert|test)\/.+\.m?js|test\/fixtures\/.+)$/;
const SKIPPED = /(?:^|\/)(?:NEGATIVE\.md|package-lock\.json|node_modules\/.*)$/;
const COMMENT = /^\s*(?:\/\/|\/?\*)|\s\/\/\s(?!.*['"`])/;
const QUOTED = /\b(?:native(?:ly)?|upstream|linux|cpython|as|like|match(?:es)?|since|until|before|after|from|in|by|up to)\b[^'"`;:,()]*$/i;
const PRINTED = /(?:version\b|\s-[vV]\b|\$\^V|\bimport\b|\bnames?\b|\breports?\b|\bprints?\b|→|\\u2192)[^;]{0,160}$/;
const WHEEL = /^-[\w.]+(?:-[\w.]+)*\.whl\b/;
const RELEASE_NOTE = /^\s*"\d[\w.]*-\d/;
const LEAD = '(?<=^|[^\\w.]|_|\\\\[nrt]|(?:^|[^A-Za-z0-9]|\\\\[nrt])(?:[vV]|go))(?<!(?:^|[^A-Za-z0-9])\\d+[-:,])';
const UNIT = '\\s?(?:%|(?:[KMGTP]i?B|[kmGM]?B|[kMG]?Hz|bytes?|ns|[µu]s|ms|s|secs?|seconds?|min|minutes?|h|hours?|x|px|fps)(?!\\w))';
const TRAIL = '(?!(?!git\\b)\\w|\\\\{0,2}\\.\\d|[-:/]\\d|,\\d{3})';
const NUMBER = /^\d+$/;
const DECIMAL = /^\d+\.\d+$/;

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const spelled = (version) => String(version).split('.').map(escaped).join('\\\\{0,2}\\.');

export const versionPattern = (version) => new RegExp(`${LEAD}${spelled(version)}${TRAIL}${NUMBER.test(version) || DECIMAL.test(version) ? `(?!${UNIT})` : ''}`, 'g');

const loosePattern = (version) => (NUMBER.test(version) ? versionPattern(version) : new RegExp(`(?<![\\d.]|\\d\\\\)${spelled(version)}(?!\\d|\\\\{0,2}\\.\\d|-\\d)`, 'g'));

function inString(line, at) {
  let quote = null;
  for (let i = 0; i < at; i++) {
    if (line[i] === '\\') i++;
    else if (quote ? line[i] === quote : `'"\``.includes(line[i])) quote = quote ? null : line[i];
  }
  return quote !== null;
}

function isVersion(line, at, text, { name, from, kind, whole }) {
  if (!whole) return false;
  const tool = escaped(name.replace(/^(?:wasix?|wasm|js|py)-/, ''));
  if (NUMBER.test(from) || kind === 'golden') return new RegExp(`\\b(?:version|${tool})[ _]v?$`).test(line.slice(0, at));
  return !DECIMAL.test(from) || kind !== 'spec' || text.includes('\\') || inString(line, at);
}

function keepReason(line, at, text, context) {
  const { kind, exceptions } = context;
  const before = line.slice(0, at);
  const after = line.slice(at + text.length);
  const comment = kind === 'golden' ? -1 : line.search(COMMENT);
  if (exceptions.some((e) => e.text && line.includes(e.text))) return 'exception';
  if (comment >= 0 && at >= comment) return 'comment';
  if (kind === 'other') return 'file type';
  if (!isVersion(line, at, text, context)) return 'unsure';
  if (kind === 'golden' || text.includes('\\')) return null;
  if (kind === 'spec') return QUOTED.test(before) ? 'prose' : null;
  if (WHEEL.test(after)) return null;
  return RELEASE_NOTE.test(line) || !PRINTED.test(before) || QUOTED.test(before) || after.startsWith("'s") ? 'prose' : null;
}

export function rewriteLine(line, { name, from, to, kind = 'spec', exceptions = [], own = () => null }) {
  const spots = [];
  const whole = new Set([...line.matchAll(versionPattern(from))].map((m) => m.index));
  const text = line.replace(loosePattern(from), (m, at) => {
    const why = keepReason(line, at, m, { name, from, kind, exceptions, whole: whole.has(at) }) ?? own(line, at, m);
    spots.push({ at, why, moves: !why });
    if (why) return m;
    return String(to).split('.').join(/\\{0,2}\./.exec(m)?.[0] ?? '.');
  });
  return { text, spots };
}

function checklistLines(lines) {
  const start = lines.findIndex((l) => /^\s*"checklist":\s*\[/.test(l));
  const end = start < 0 ? -1 : lines.findIndex((l, i) => i > start && /^\s*\]/.test(l));
  return (i) => i > start && i < end;
}

export function recipeVersion(text) {
  return /^version:\s*(["']?)(.+?)\1\s*(?:#.*)?$/m.exec(text)?.[2] ?? null;
}

function filesUnder(root, dir) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name)).replaceAll('\\', '/'))
    .filter((f) => !SKIPPED.test(f))
    .sort();
}

const kindOf = (file) => (!CERT_FILE.test(file) ? 'other' : file.endsWith('/cert/meta.json') ? 'checklist' : file.includes('/test/fixtures/') ? 'golden' : 'spec');

export function loadExceptions(root) {
  return JSON.parse(readFileSync(join(root, 'scripts/cert-version-exceptions.json'), 'utf8'));
}

export function planCertVersion(root, name, from, to, exceptions = loadExceptions(root)[name] ?? [], { tool = name, own, read = (file) => readFileSync(join(root, file), 'utf8') } = {}) {
  const rows = [];
  const changes = new Map();
  if (String(from) === String(to)) return { rows, changes };
  const named = new RegExp(spelled(from));
  for (const file of ['cert', 'test'].flatMap((d) => filesUnder(root, `packages/${name}/${d}`))) {
    const source = read(file);
    if (source.includes('\0') || !named.test(source)) continue;
    const kind = kindOf(file);
    const lines = source.split('\n');
    const wanted = kind === 'checklist' ? checklistLines(lines) : () => true;
    const mine = exceptions.filter((e) => file === `packages/${name}/${e.file}`);
    const out = lines.map((line, i) => {
      if (!wanted(i) || !named.test(line)) return line;
      const r = rewriteLine(line, { name: tool, from, to, kind, exceptions: mine, own });
      rows.push(...r.spots.map((spot) => ({ name, file, line: i + 1, kind, source: line, ...spot })));
      return r.text;
    });
    if (out.some((line, i) => line !== lines[i])) changes.set(file, out.join('\n'));
  }
  return { rows, changes };
}

export function activeRecipes(root) {
  return readdirSync(join(root, 'packages'))
    .sort()
    .filter((name) => existsSync(join(root, 'packages', name, 'recipe.yaml')))
    .map((name) => ({ name, text: readFileSync(join(root, 'packages', name, 'recipe.yaml'), 'utf8') }))
    .filter(({ text }) => !/^builder:\s*retired\b/m.test(text))
    .map(({ name, text }) => ({ name, version: recipeVersion(text) }));
}

export function negativeSpecs(root, name) {
  const file = join(root, 'packages', name, 'cert/meta.json');
  if (!existsSync(file)) return [];
  const { negatives = [] } = JSON.parse(readFileSync(file, 'utf8'));
  return [...new Set(negatives.flatMap((e) => e.specs))].map((spec) => `packages/${name}/cert/${spec}`);
}

const excerpt = ({ source, at }) => source.slice(Math.max(0, at - 60), at + 60).trim();

function report(name, from, to, { rows, changes }) {
  const moved = rows.filter((r) => r.moves);
  const left = rows.filter((r) => !r.moves);
  const say = (verb, r) => `${GATE}: ${verb} ${r.file}:${r.line}${r.why ? ` (${r.why})` : ''}: ${excerpt(r)}`;
  const lines = [...moved.map((r) => say('moved', r)), ...left.map((r) => say('left', r))];
  const count = (n) => `${n} mention${n === 1 ? '' : 's'}`;
  const verdict = moved.length
    ? `${count(moved.length)} moved in ${changes.size} file${changes.size === 1 ? '' : 's'}${left.length ? `, ${count(left.length)} left (above)` : ''}`
    : left.length
      ? `NOTHING CHANGED, although cert/ or test/ has ${count(left.length)} of ${from} (above); if the cert fails on the version, edit those lines by hand`
      : `nothing to change: no line in cert/ or test/ names ${from}`;
  return [...lines, `${GATE}: PASS ${name}: ${from} → ${to}: ${verdict}`];
}

function baseVersion(root, name, base) {
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 24 });
  if (git('rev-parse', '--verify', '--quiet', `${base}^{commit}`).status !== 0) throw new Error(`no commit ${base} to read the old version from (RECIPE_SHA_BASE)`);
  const shown = git('show', `${base}:packages/${name}/recipe.yaml`);
  return shown.status === 0 ? recipeVersion(shown.stdout) : null;
}

function refreshCertVersion(root, name, base = process.env.RECIPE_SHA_BASE || 'origin/main') {
  const file = join(root, 'packages', name, 'recipe.yaml');
  if (!existsSync(file)) throw new Error(`no packages/${name}/recipe.yaml`);
  const to = recipeVersion(readFileSync(file, 'utf8'));
  if (!to) throw new Error(`packages/${name}/recipe.yaml has no version`);
  const from = baseVersion(root, name, base);
  if (from === null) return [`${GATE}: PASS ${name}: ${base} has no version of it, so there is none to replace`];
  if (from === to) return [`${GATE}: PASS ${name}: still ${to}, as on ${base}`];
  const plan = planCertVersion(root, name, from, to);
  for (const [path, text] of plan.changes) writeFileSync(join(root, path), text);
  return report(name, from, to, plan);
}

function list(root) {
  const rows = activeRecipes(root).flatMap(({ name, version }) => planCertVersion(root, name, version, `${version}.next`).rows.filter((r) => r.moves).map((r) => ({ ...r, version })));
  const lines = rows.map((r) => `${r.kind} ${r.file}:${r.line} ${r.version}: ${excerpt(r)}`);
  const total = (kinds) => {
    const of = rows.filter((r) => kinds.includes(r.kind));
    const distinct = (key) => new Set(of.map(key)).size;
    return `${distinct((r) => `${r.file}:${r.line}`)} lines, ${distinct((r) => r.file)} files, ${distinct((r) => r.name)} packages`;
  };
  return [...lines, `specs and tests: ${total(['spec', 'golden'])}`, `cert/meta.json checklists: ${total(['checklist'])}`];
}

function main(argv) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const names = argv.filter((a) => !a.startsWith('-'));
  const listing = argv.length === 1 && argv[0] === '--list';
  if (!listing && (names.length !== 1 || argv.length !== 1)) {
    console.error('usage: refresh-cert-version.mjs <package> | --list');
    return 2;
  }
  try {
    for (const line of listing ? list(root) : refreshCertVersion(root, names[0])) console.log(line);
    return 0;
  } catch (e) {
    console.log(`${GATE}: FAIL ${names[0] ?? '--list'}: ${e.message}. Nothing was written.`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
