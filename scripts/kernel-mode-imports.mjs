#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KERNEL, compare, parseVersion } from './cert-kernel-floor.mjs';
import { RECIPE, TABLE, listed, loadTable, openPackage, readManifest, scan } from './kernel-import-floor.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const STATE = 'scripts/kernel-mode-imports.json';
export const LIST = 'dist/emscripten-imports.json';
export const RECORD = 'node scripts/kernel-mode-imports.mjs --record';
const NAME = /^@ai-ecoverse\/[a-z0-9][a-z0-9._-]*$/;
const MAIN = new Set(['main', '__main_argc_argv']);

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const keyOf = (i) => `${i.module}.${i.name}`;
const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;

export function parseList(text, kernel) {
  const list = JSON.parse(text);
  const keys = (table) => Object.entries(table ?? {}).flatMap(([module, names]) => names.map((name) => `${module}.${name}`));
  const { env, wasi_snapshot_preview1: wasi, prefixes, unsupported } = list;
  for (const [module, names] of Object.entries({ env, wasi_snapshot_preview1: wasi })) {
    if (!Array.isArray(names) || !names.length) throw new Error(`${KERNEL}@${kernel} ${LIST} lists no ${module} names`);
  }
  const names = new Set(keys({ env, wasi_snapshot_preview1: wasi }));
  const starts = keys(prefixes);
  const failing = new Set(keys(unsupported));
  return { kernel, has: (key) => names.has(key) || starts.some((p) => key.startsWith(p)), fails: (key) => failing.has(key) };
}

export function npmPack(spec, dir) {
  try {
    execFileSync('npm', ['pack', spec, '--pack-destination', dir, '--ignore-scripts', '--loglevel=error'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    throw new Error(`npm pack ${spec} failed: ${(err.stderr || err.message).trim()}`);
  }
  const file = readdirSync(dir).find((f) => f.endsWith('.tgz'));
  if (!file) throw new Error(`npm pack ${spec} wrote no tarball`);
  return join(dir, file);
}

function readList(pkg, version) {
  const file = join(pkg, LIST);
  if (!existsSync(file)) throw new Error(`${KERNEL}@${version} has no ${LIST}; 1.210.0 is the first release with it`);
  return parseList(readFileSync(file, 'utf8'), version);
}

function withTemp(run) {
  const work = mkdtempSync(join(tmpdir(), 'kernel-mode-imports-'));
  try {
    return run(work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function withPackage(target, run) {
  const opened = openPackage(target);
  try {
    return run(opened.pkg);
  } finally {
    opened.close();
  }
}

export function loadList(dir = root, pack = npmPack) {
  const version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).devDependencies?.[KERNEL];
  if (!parseVersion(version)) throw new Error(`package.json devDependencies pins ${KERNEL} to ${JSON.stringify(version)}, not an exact version`);
  const installed = join(dir, 'node_modules', KERNEL);
  if (existsSync(join(installed, 'package.json')) && readManifest(installed, installed).version === version) return readList(installed, version);
  const { integrity } = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8')).packages?.[`node_modules/${KERNEL}`] ?? {};
  return withTemp((work) => {
    const tgz = pack(`${KERNEL}@${version}`, work);
    const got = `sha512-${createHash('sha512').update(readFileSync(tgz)).digest('base64')}`;
    if (got !== integrity) throw new Error(`${KERNEL}@${version} from npm has the integrity ${got}, but package-lock.json has ${integrity}`);
    return withPackage(tgz, (pkg) => readList(pkg, version));
  });
}

export function parseState(text) {
  const state = JSON.parse(text);
  if (!isObject(state)) throw new Error(`${STATE} is not a JSON object`);
  for (const [name, programs] of Object.entries(state)) {
    if (!NAME.test(name)) throw new Error(`${STATE}: ${JSON.stringify(name)} is not an @ai-ecoverse package`);
    if (!isObject(programs)) throw new Error(`${STATE}: ${name} is not an object of "<program>": ["<module>.<name>"]`);
    for (const [file, keys] of Object.entries(programs)) {
      if (!Array.isArray(keys) || !keys.length || !keys.every((k) => typeof k === 'string' && /^[^.]+\../.test(k))) {
        throw new Error(`${STATE}: ${name} ${file} is not a non-empty list of "<module>.<name>"`);
      }
    }
  }
  return state;
}

export function formatState(state) {
  const sorted = (o) => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1));
  const rows = sorted(state).map(([name, programs]) => {
    const lines = sorted(programs).map(([file, keys]) => `    ${JSON.stringify(file)}: ${JSON.stringify(keys)}`);
    return `  ${JSON.stringify(name)}: ${lines.length ? `{\n${lines.join(',\n')}\n  }` : '{}'}`;
  });
  return `{\n${rows.join(',\n')}\n}\n`;
}

export function commandFiles(manifest) {
  const { abi, commands } = manifest?.slicc ?? {};
  const own = Object.values(commands ?? {}).filter((c) => c?.glue && c.wasm && (c.abi ?? abi ?? 'emscripten') === 'emscripten');
  const files = own.flatMap((c) => [c.wasm, ...(c.variants ?? []).map((v) => v.wasm)]);
  return new Set(files.map((f) => posix.normalize(f.replace('${package}/', ''))));
}

function runsByPath(file) {
  const glue = file.replace(/\.wasm$/, '');
  if (glue === file || !(existsSync(glue) || existsSync(`${glue}.js`))) return false;
  try {
    return WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(file))).some((e) => MAIN.has(e.name));
  } catch {
    return false;
  }
}

export function programsOf(pkg, manifest) {
  const commands = commandFiles(manifest);
  if (!commands.size) return { programs: [], problems: [] };
  const modules = scan(pkg);
  const there = new Set(modules.map((m) => m.file));
  const problems = [...commands].filter((f) => !there.has(f)).map((f) => `slicc.commands names ${f}, but the package has no such wasm module`);
  const programs = [];
  for (const m of modules) {
    if (m.imports && (commands.has(m.file) || runsByPath(join(pkg, m.file)))) programs.push({ file: m.file, imports: m.imports });
    else if (!m.imports && commands.has(m.file)) problems.push(`${m.file}: its imports can't be read (${m.error ?? 'not a core wasm module'})`);
  }
  return { programs, problems };
}

export function lacks(imports, list) {
  const missing = imports.filter((i) => i.kind !== 'memory' && (i.kind !== 'function' || !list.has(keyOf(i))));
  return [...new Set(missing.map(keyOf))].sort();
}

export function ownSource(key, recipe, dir = root) {
  if (!key.startsWith('env.')) return null;
  const name = key.slice(4).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const js = new RegExp(`(?:^|[{,\\s])['"]?${name}(?:__sig)?['"]?\\s*:|^\\s*(?:async\\s+)?${name}\\s*\\([^)]*\\)\\s*\\{`, 'm');
  const c = new RegExp(`\\bEM_(?:ASYNC_)?JS\\(\\s*[^,()]+,\\s*${name}\\s*,`);
  const folders = ['shims/slicc'];
  if (typeof recipe === 'string' && RECIPE.test(recipe)) folders.unshift(`packages/${recipe}`);
  for (const folder of folders.filter((f) => existsSync(join(dir, f)))) {
    for (const file of readdirSync(join(dir, folder)).sort()) {
      if (!/\.(js|c|cc|cpp|h)$/.test(file)) continue;
      const text = readFileSync(join(dir, folder, file), 'utf8');
      const defines = file.endsWith('.js') ? /\b(addToLibrary|mergeInto)\s*\(/.test(text) && js.test(text) : c.test(text);
      if (defines) return `${folder}/${file}`;
    }
  }
  return null;
}

export function check({ name, programs, list, state, table, own = () => null }) {
  const known = Object.hasOwn(state, name) ? state[name] : null;
  const first = new Map(table.map((e) => [keyOf(e), e.kernel]));
  const describe = (key) => {
    const notes = [];
    if (first.has(key)) notes.push(`first in slicc-kernel ${first.get(key)}`);
    const source = own(key);
    if (source) notes.push(`the package's own function from ${source}, which kernel mode doesn't run`);
    return notes.length ? `${key} (${notes.join('; ')})` : key;
  };
  const rows = programs.map(({ file, imports }) => {
    const missing = lacks(imports, list);
    const starts = known !== null && (known[file] ?? []).every((key) => list.has(key));
    return { file, missing, lost: starts && missing.length > 0, fails: [...new Set(imports.map(keyOf).filter(list.fails))].sort() };
  });
  const grouped = (pick) => {
    const groups = new Map();
    for (const row of rows) {
      const keys = pick(row);
      if (keys.length) groups.set(keys.join(), { keys, files: [...(groups.get(keys.join())?.files ?? []), row.file] });
    }
    return [...groups.values()];
  };
  const names = (keys) => keys.map(describe).join(', ');
  const problems = grouped((r) => (r.lost ? r.missing : [])).map(
    ({ keys, files }) => `${listed(files)}: starts in kernel mode today (${STATE}), but this build can't: slicc-kernel ${list.kernel} lacks ${names(keys)}`,
  );
  const warnings = grouped((r) => (r.lost ? [] : r.missing)).map(
    ({ keys, files }) => `${listed(files)}: can't start in slicc-kernel ${list.kernel}'s own Emscripten mode, which lacks ${names(keys)}`,
  );
  warnings.push(...grouped((r) => r.fails).map(({ keys, files }) => `${listed(files)}: imports ${names(keys)}, which slicc-kernel ${list.kernel}'s own Emscripten mode has, but which always fails there`));
  const better = rows.filter((r) => !r.missing.length && known?.[r.file]?.some((key) => !list.has(key))).map((r) => r.file);
  if (better.length) warnings.push(`${listed(better)}: has every import now, but ${STATE} still lists what it lacked, so losing one again would only warn: record it with ${RECORD} <package.tgz>`);
  if (known === null && rows.length) warnings.push(`not in ${STATE} yet, so a later build that can't start in kernel mode would only warn: record it with ${RECORD} <package.tgz>`);
  const used = [...new Set(programs.flatMap((p) => p.imports.map(keyOf)))].filter((key) => first.has(key) && list.has(key));
  const floor = used.sort((a, b) => compare(first.get(b), first.get(a)))[0] ?? null;
  return { problems, warnings, lost: problems.length > 0, floor: floor && { key: floor, kernel: first.get(floor) }, total: rows.length, complete: rows.filter((r) => !r.missing.length).length };
}

export function report(label, kernel, result, { actions = Boolean(process.env.GITHUB_ACTIONS) } = {}) {
  const { problems, warnings, lost, floor, total, complete } = result;
  const lines = warnings.map((w) => (actions ? `::warning title=kernel-mode-imports::${label}: ${w}` : `  warning: ${w}`));
  if (floor) lines.push(`  in kernel mode this build needs slicc-kernel ${floor.kernel} or later, for ${floor.key} (${TABLE})`);
  if (problems.length) {
    lines.push(...problems.map((p) => `  - ${p}`));
    if (lost) lines.push(`  If that is meant, or the program is new, record it with ${RECORD} <package.tgz> and say why in the pull request.`);
    return [...lines, `kernel-mode-imports: FAIL ${label} on slicc-kernel ${kernel}: ${count(problems.length, 'problem')}`];
  }
  const rest = total - complete;
  return [...lines, `kernel-mode-imports: PASS ${label} on slicc-kernel ${kernel}: ${count(total, 'Emscripten program')}, ${complete} with every import${rest ? `, ${rest} without (see the warnings)` : ''}`];
}

function checkPackage(target, dir) {
  let label = target;
  try {
    return withPackage(target, (pkg) => {
      const manifest = readManifest(pkg, target);
      label = `${manifest.name ?? target}@${manifest.version ?? '?'}`;
      const { programs, problems } = programsOf(pkg, manifest);
      if (!programs.length && !problems.length) return [`kernel-mode-imports: PASS ${label}: no Emscripten programs`];
      const list = loadList(dir);
      const own = (key) => ownSource(key, manifest.homescoop?.recipe, dir);
      const result = check({ name: manifest.name, programs, list, state: parseState(readFileSync(join(dir, STATE), 'utf8')), table: loadTable(dir), own });
      return report(label, list.kernel, { ...result, problems: [...problems, ...result.problems] });
    });
  } catch (err) {
    return [`kernel-mode-imports: FAIL ${label}: ${err.message}`];
  }
}

export function emscriptenPackages(dir = root) {
  const names = [];
  for (const recipe of readdirSync(join(dir, 'packages')).sort()) {
    const file = join(dir, 'packages', recipe, 'package', 'package.json');
    if (!existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    if (!manifest.private && commandFiles(manifest).size) names.push(manifest.name);
  }
  return names;
}

export function record(targets, { dir = root, pack = npmPack, list = loadList(dir), log = console.log } = {}) {
  const file = join(dir, STATE);
  const state = targets.length ? parseState(readFileSync(file, 'utf8')) : {};
  const add = (target) =>
    withPackage(target, (pkg) => {
      const manifest = readManifest(pkg, target);
      const { programs, problems } = programsOf(pkg, manifest);
      if (problems.length) throw new Error(`${manifest.name}@${manifest.version}: ${problems.join('; ')}`);
      const lacking = programs.map((p) => [p.file, lacks(p.imports, list)]).filter(([, keys]) => keys.length);
      if (programs.length) state[manifest.name] = Object.fromEntries(lacking);
      else delete state[manifest.name];
      log(`${manifest.name}@${manifest.version}: ${count(programs.length, 'Emscripten program')}, ${lacking.length} without every import`);
    });
  for (const target of targets.length ? targets : emscriptenPackages(dir)) {
    if (existsSync(target)) {
      add(target);
      continue;
    }
    try {
      withTemp((work) => add(pack(`${target}@latest`, work)));
    } catch (err) {
      if (targets.length || !/\bE404\b/.test(err.message)) throw err;
      log(`${target}: not on npm yet, left out`);
    }
  }
  writeFileSync(file, formatState(parseState(JSON.stringify(state))));
  log(`${STATE}: ${count(Object.keys(state).length, 'package')} on slicc-kernel ${list.kernel}`);
}

export function main(argv, dir = root) {
  if (argv[0] === '--record') {
    record(argv.slice(1), { dir });
    return 0;
  }
  if (argv.length !== 1 || argv[0].startsWith('-')) {
    console.error(`usage: kernel-mode-imports.mjs <package.tgz | package dir>\n       kernel-mode-imports.mjs --record [package.tgz | package dir | npm name]…`);
    return 2;
  }
  const lines = checkPackage(argv[0], dir);
  for (const line of lines) (line.startsWith('  - ') ? console.error : console.log)(line);
  return lines.at(-1).startsWith('kernel-mode-imports: PASS') ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exit(main(process.argv.slice(2)));
}
