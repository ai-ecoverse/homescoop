import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareUpstream, inputGlobs, patchedIn } from './advisories.mjs';

export const NOT_LINKED = {
  'libpng/wasm-zlib': 'libpng.a has none of zlib\'s code',
  'libtiff/wasm-zlib': 'libtiff.a has none of zlib\'s code',
  'libtiff/wasm-libjpeg-turbo': 'libtiff.a has none of libjpeg-turbo\'s code',
  'libxml2/wasm-libiconv': 'libxml2.a has none of libiconv\'s code',
  '*/wasix-python': 'its headers and build settings; the package runs on the python that is installed',
  '*/py-numpy': 'its headers and declarations; the package runs on the numpy that is installed',
  'wasi-rustc-names/wasi-llvm': 'only the names of rustc\'s functions ship',
  'wasi-rustc-names/wasi-rustc': 'only the names of rustc\'s functions ship',
  'wasm-clang/llvm-emscripten': 'a commit between two LLVM releases, which no advisory names',
};

const BUILD_TOOLS = new Set(['meson', 'cython']);
const LINK = /^ +(?:- |url: ).*?@ai-ecoverse\/([\w.-]+)(?:@|\/-\/\1-)(\d[\w.-]*?)(?=\.tgz|["'\s]|$)/;
const LINKING = /^ +(?:- |url: )["']?(?:@ai-ecoverse\/|https:\/\/registry\.npmjs\.org\/@ai-ecoverse\/).*$/gm;

export function releases(dir) {
  const out = new Map();
  for (const recipe of readdirSync(join(dir, 'packages'))) {
    const file = join(dir, 'packages', recipe, 'package/package.json');
    if (!existsSync(file)) continue;
    const { name = '', version } = JSON.parse(readFileSync(file, 'utf8'));
    out.set(name.replace('@ai-ecoverse/', ''), { recipe, version });
  }
  return out;
}

export function links(dir, reasons = NOT_LINKED) {
  const out = [];
  const used = new Set();
  for (const owner of readdirSync(join(dir, 'packages')).sort()) {
    const file = join(dir, 'packages', owner, 'recipe.yaml');
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (/^builder:\s*["']?retired\b/m.test(text)) continue;
    for (const [line] of text.matchAll(LINKING)) {
      const [, name, version] = LINK.exec(line) ?? [];
      if (!name) throw new Error(`packages/${owner}/recipe.yaml: no version in ${line.trim()}`);
      const reason = [`${owner}/${name}`, `*/${name}`].find((k) => k in reasons);
      if (reason) used.add(reason);
      else if (!out.some((l) => l.owner === owner && l.name === name && l.version === version)) out.push({ owner, name, version });
    }
  }
  return { links: out, stale: Object.keys(reasons).filter((k) => !used.has(k)) };
}

const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 2 ** 28, stdio: ['ignore', 'pipe', 'pipe'] });

export function released(dir, recipe, version) {
  const file = `packages/${recipe}/package/package.json`;
  let commit;
  for (const at of git(dir, 'log', '--first-parent', '--format=%H', '--', file).split('\n').filter(Boolean)) {
    let has = '';
    try {
      has = JSON.parse(git(dir, 'show', `${at}:${file}`)).version;
    } catch {
      break;
    }
    if (has === version) commit = at;
    else if (commit) break;
  }
  if (!commit) throw new Error(`no commit on this branch has ${recipe} ${version}`);
  return commit;
}

export function unpack(dir, recipe, commit, to) {
  const globs = inputGlobs(git(dir, 'show', `${commit}:packages/${recipe}/recipe.yaml`)).filter((g) => /\.(?:patch|diff)$|\*$/.test(g));
  const files = git(dir, 'ls-tree', '-r', '--name-only', commit, '--', `packages/${recipe}`, ...new Set(globs.map((g) => g.replace(/[^/]*\*.*$/, '')))).split('\n').filter((f) => f.startsWith(`packages/${recipe}/`) || /\.(?:patch|diff)$/.test(f));
  const tar = execFileSync('git', ['archive', commit, '--', ...files], { cwd: dir, maxBuffer: 2 ** 28 });
  execFileSync('tar', ['-xf', '-', '-C', to], { input: tar });
}

function open(dir, recipe, version) {
  const to = mkdtempSync(join(tmpdir(), 'homescoop-release-'));
  try {
    unpack(dir, recipe, released(dir, recipe, version), to);
    return to;
  } catch (err) {
    rmSync(to, { recursive: true, force: true });
    throw new Error(String(err.stderr || err.message).trim().split('\n')[0]);
  }
}

const upstream = (version) => version.replace(/-(?:stable\.)?\d+$/, '');
const recipeOf = (dir, recipe) => readFileSync(join(dir, 'packages', recipe, 'recipe.yaml'), 'utf8');
const topVersion = (text) => /^version:\s*"?([^"\s]+)/m.exec(text)?.[1];

function sourceBlocks(text) {
  const all = /^sources:\n((?:[ #].*\n|\n)*)/m.exec(text)?.[1] ?? '';
  return new Map([...all.matchAll(/^ {2}([\w-]+):\s*\n((?: {4}.*\n|\n)*)/gm)].map(([, key, block]) => [key, block]));
}

export function versionThen(today, now, then) {
  if (compareUpstream(topVersion(now) ?? '', today) === 0) return topVersion(then);
  const key = [...sourceBlocks(now)].find(([, block]) => block.includes(today))?.[0];
  const block = sourceBlocks(then).get(key) ?? '';
  const url = /^ {4}url: "?([^"\s]+)/m.exec(block)?.[1] ?? '';
  return /^ {4}version: "?([^"\s]+)/m.exec(block)?.[1] ?? /\d+(?:\.\d+)+/.exec(url.split('/').at(-1))?.[0];
}

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

export function linkedLibraries({ dir, componentsIn, at = open, reasons = NOT_LINKED }) {
  const own = releases(dir);
  const { links: list, stale } = links(dir, reasons);
  const found = { components: [], sharedBy: new Map(), old: [], unchecked: [], findings: stale.map((name) => ({ name, problem: 'is in NOT_LINKED, but no recipe links it any more' })) };
  const cache = new Map();
  const partsOf = (from, recipe) => ({ parts: componentsIn(from, recipe).filter((c) => c.owner === recipe && !BUILD_TOOLS.has(c.dep)), patched: patchedIn(recipe, from), text: recipeOf(from, recipe) });
  const read = (recipe, version, current) => {
    const key = `${recipe} ${version}`;
    if (!cache.has(key)) {
      const from = version === current ? dir : at(dir, recipe, version);
      try {
        cache.set(key, partsOf(from, recipe));
      } finally {
        if (from !== dir) rmSync(from, { recursive: true, force: true });
      }
    }
    return cache.get(key);
  };
  for (const { owner, name, version } of list) {
    const library = own.get(name);
    try {
      if (!library) throw new Error('no recipe here builds it');
      const now = read(library.recipe, library.version, library.version);
      const then = read(library.recipe, version, library.version);
      if (!now.parts.length) throw new Error(`nothing names what ${library.recipe} is made of`);
      const untold = now.parts.filter(({ dep }) => !then.parts.some((c) => c.dep === dep)).map((part) => ({ ...part, version: versionThen(part.version, now.text, then.text) }));
      const lost = untold.find((part) => !part.version);
      if (lost) throw new Error(`its recipe doesn't say which ${lost.dep} it has`);
      for (const part of [...then.parts, ...untold]) {
        const today = now.parts.find((c) => c.dep === part.dep);
        if (today && compareUpstream(today.version, part.version) === 0 && sameSet(now.patched, then.patched)) {
          const key = JSON.stringify([library.recipe, part.dep]);
          found.sharedBy.set(key, [...new Set([...(found.sharedBy.get(key) ?? []), owner])]);
          continue;
        }
        const { key: _, ...rest } = part;
        found.components.push({ ...rest, owner, via: `${name}@${version}`, library: library.recipe, patched: then.patched, ours: today && { version: today.version, release: `${name}@${library.version}`, patched: now.patched } });
      }
      if (compareUpstream(upstream(version), upstream(library.version)) < 0) {
        found.old.push({ owner, library: `${name} ${upstream(version)}, now ${upstream(library.version)}`, names: [...then.parts, ...untold].map((c) => `${owner} (${c.dep})`) });
      }
    } catch (err) {
      found.unchecked.push({ name: `${owner} (${name}@${version})`, problem: `not checked: ${err.message}` });
    }
  }
  return found;
}

export async function pinnedPackages({ dir, componentsIn, at = open, deprecated = async () => false }) {
  const own = releases(dir);
  const retired = (recipe) => /^builder:\s*["']?retired\b/m.test(recipeOf(dir, recipe));
  const found = { components: [], old: [], unchecked: [] };
  const cache = new Map();
  const read = (recipe, version) => {
    const key = `${recipe} ${version}`;
    if (!cache.has(key)) {
      const current = [...own.values()].some((o) => o.recipe === recipe && o.version === version);
      const from = current ? dir : at(dir, recipe, version);
      try {
        cache.set(key, { parts: componentsIn(from, recipe).filter((c) => c.owner === recipe && !BUILD_TOOLS.has(c.dep)), patched: patchedIn(recipe, from), links: links(from).links.filter((l) => l.owner === recipe) });
      } finally {
        if (from !== dir) rmSync(from, { recursive: true, force: true });
      }
    }
    return cache.get(key);
  };
  const compare = (then, now, more) => then.parts.flatMap(({ key: _, ...part }) => {
    const today = now.parts.find((c) => c.dep === part.dep);
    if (!today || (compareUpstream(today.version, part.version) === 0 && sameSet(now.patched, then.patched))) return [];
    return [{ ...part, ...more, pinned: true, patched: then.patched, ours: { version: today.version, release: more.release, patched: now.patched } }];
  });
  for (const { recipe: owner, version: ours } of own.values()) {
    if (retired(owner)) continue;
    const { name: full, dependencies = {}, optionalDependencies = {} } = JSON.parse(readFileSync(join(dir, 'packages', owner, 'package/package.json'), 'utf8'));
    const pins = Object.entries({ ...dependencies, ...optionalDependencies }).map(([k, version]) => ({ name: k.replace('@ai-ecoverse/', ''), scoped: k.startsWith('@ai-ecoverse/'), version }));
    const behind = pins.filter((p) => p.scoped && /^\d/.test(p.version) && own.get(p.name) && own.get(p.name).version !== p.version && !retired(own.get(p.name).recipe));
    if (!behind.length || await deprecated({ name: full, version: ours }).catch(() => false)) continue;
    for (const { name, version } of behind) {
      const latest = own.get(name);
      try {
        const [then, now] = [read(latest.recipe, version), read(latest.recipe, latest.version)];
        const more = { owner, via: `${name}@${version}`, release: `${name}@${latest.version}` };
        const list = compare(then, now, more);
        for (const l of then.links) {
          const today = now.links.find((x) => x.name === l.name);
          const library = own.get(l.name);
          if (today && library && today.version !== l.version) list.push(...compare(read(library.recipe, l.version), read(library.recipe, today.version), more));
        }
        found.components.push(...list);
        found.old.push({ owner, library: `${name} ${version}, now ${latest.version}`, names: list.map((c) => `${owner} (${c.dep})`) });
      } catch (err) {
        found.unchecked.push({ name: `${owner} (${name}@${version})`, problem: `not checked: ${err.message}` });
      }
    }
  }
  return found;
}

export function onlyOld(old, security) {
  const named = new Set(security.map((f) => f.name));
  return [...Map.groupBy(old.filter((o) => !o.names.some((n) => named.has(n))), (o) => o.library)].map(([library, list]) => `${library} (${list.map((o) => o.owner).join(', ')})`);
}
