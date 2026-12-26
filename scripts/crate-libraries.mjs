import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareUpstream } from './advisories.mjs';

const RUST = /\b(?<!wasi-|check-)cargo\b|rust-pyext|\bx\.py\b/;
const GO = /build-wasip1-go-command|\bgo build\b/;

function packagesOf(dir, kind) {
  const read = (name, file) => (existsSync(join(dir, 'packages', name, file)) ? readFileSync(join(dir, 'packages', name, file), 'utf8') : '');
  return readdirSync(join(dir, 'packages')).sort()
    .filter((name) => kind.test(read(name, 'build.sh')) && !/^builder:\s*["']?retired\b/m.test(read(name, 'recipe.yaml')) && read(name, 'package/package.json'))
    .map((owner) => ({ owner, ...JSON.parse(read(owner, 'package/package.json')) }))
    .map(({ owner, name, version }) => ({ owner, name, version, ...(existsSync(join(dir, 'packages', owner, 'Cargo.lock')) && { locked: true }) }));
}

export const rustPackages = (dir) => packagesOf(dir, RUST);
export const goPackages = (dir) => packagesOf(dir, GO);

const unique = (list) => [...new Map(list.map((c) => [`${c.name} ${c.version}`, c])).values()];

export function cratesNamed({ texts, binaries }) {
  const release = '(\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.]+)?)(?:\\+[\\w.-]+)?';
  const inPath = new RegExp(`-${release}/`, 'g');
  const paths = binaries.flatMap((b) => [...b.matchAll(inPath)].map((m) => ({ name: /\/([A-Za-z][\w-]*)$/.exec(b.slice(Math.max(0, m.index - 70), m.index))?.[1], version: m[1] }))).filter((c) => c.name);
  const all = texts.join('\n');
  const read = (before, between) => [...all.matchAll(new RegExp(`${before}([A-Za-z][\\w-]*)${between}${release}(?![\\w.])`, 'gm'))].map(([, name, version]) => ({ name, version }));
  const written = [read('crates\\.io/crates/', '/'), read('^#+ ', ' ')].find((list) => list.length) ?? read('(?<![\\w./@-])', ' ').filter((c) => c.name === c.name.toLowerCase());
  return unique([...paths, ...written]);
}

export function goModules(texts) {
  return unique([...texts.join('\n').matchAll(/^#+ ((?:[\w-]+\.)+[a-z]+\/[\w./~-]+) v(\d+\.\d+\.\d+[\w.+-]*)/gm)].map(([, name, version]) => ({ name, version })));
}

export function cratesBelow(lock, top) {
  const all = lock.split('[[package]]').slice(1).map((block) => ({
    name: /^name = "(.+)"/m.exec(block)?.[1], version: /^version = "(.+)"/m.exec(block)?.[1], source: /^source = /m.test(block),
    needs: [...(/^dependencies = \[([^\]]*)\]/m.exec(block)?.[1] ?? '').matchAll(/"([^" ]+)(?: ([^" ]+))?[^"]*"/g)].map(([, name, version]) => ({ name, version })),
  }));
  const seen = new Set();
  const open = all.filter((p) => p.name === top);
  if (!open.length) throw new Error(`its lock file has no ${top}`);
  while (open.length) {
    const p = open.pop();
    if (seen.has(p)) continue;
    seen.add(p);
    for (const { name, version } of p.needs) open.push(...all.filter((x) => x.name === name && (!version || x.version === version)));
  }
  return [...seen].filter((p) => p.source).map(({ name, version }) => ({ name, version: version.split('+')[0] }));
}

export function onWasm(vuln) {
  return (vuln.affected ?? []).every((a) => {
    const arch = a.ecosystem_specific?.affects?.arch ?? [];
    return !arch.length || arch.some((name) => /^wasm/.test(name));
  });
}

export function hasNames(wasm) {
  if (!wasm.startsWith('\0asm')) return false;
  let at = 8;
  const leb = () => {
    for (let value = 0, shift = 0; at < wasm.length; shift += 7) {
      const byte = wasm.charCodeAt(at++);
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
    return 0;
  };
  while (at < wasm.length) {
    const id = wasm.charCodeAt(at++);
    const end = leb() + at;
    if (id === 0 && wasm.startsWith('\x04name', at)) return true;
    at = end;
  }
  return false;
}

export function rustConcerns(binaries) {
  const biggest = binaries.toSorted((a, b) => b.length - a.length)[0] ?? '';
  const named = hasNames(biggest);
  return (vuln) => {
    if (!onWasm(vuln)) return false;
    const roots = (vuln.affected ?? []).map((a) => (a.ecosystem_specific?.affects?.functions ?? []).map((f) => f.split('::')[0]));
    return !named || !roots.length || roots.some((list) => !list.length || list.some((root) => binaries.some((b) => b.includes(`${root}::`))));
  };
}

export function goConcerns(binaries, module) {
  const memo = new Map();
  const has = (text) => {
    if (!memo.has(text)) {
      memo.set(text, binaries.some((b) => {
        for (let at = b.indexOf(text); at >= 0; at = b.indexOf(text, at + 1)) if (!b.startsWith('vendor/', at - 7)) return true;
        return false;
      }));
    }
    return memo.get(text);
  };
  const spelled = (path) => path.replace(/[^/]*$/, (last) => last.replaceAll('.', '%2e'));
  return (vuln, others = []) => {
    const ids = new Set([vuln.id, ...(vuln.aliases ?? [])]);
    if (!/^GO-/.test(vuln.id) && others.some((o) => /^GO-/.test(o.id) && [o.id, ...(o.aliases ?? [])].some((id) => ids.has(id)))) return false;
    const imports = (vuln.affected ?? []).filter((a) => !module || a.package?.name === module).flatMap((a) => a.ecosystem_specific?.imports ?? []);
    return !imports.length || imports.some(({ path, symbols }) => (symbols?.length
      ? symbols.some((s) => { const [type, method] = s.split('.'); return has(`${spelled(path)}.${s}`) || (method && has(`${spelled(path)}.(*${type}).${method}`)); })
      : has(`${spelled(path)}.`)));
  };
}

const VERSION = '[ -]v?(\\d+\\.\\d+\\.\\d+(?:\\+[\\w.+-]*\\w)?)';
const C_CRATE = new RegExp(`[-_](?:sys|src)${VERSION}`, 'g');

export function mentions(text, names = []) {
  const out = new Map();
  const add = (name, version) => {
    const key = `${name} ${version.split('+')[0]}`;
    if (!out.has(key) || out.get(key).version.length < version.length) out.set(key, { name, version });
  };
  for (const m of text.matchAll(C_CRATE)) {
    const name = /[a-z][a-z0-9_-]*$/.exec(text.slice(Math.max(0, m.index - 60), m.index + 4))?.[0];
    if (name) add(name, m[1]);
  }
  for (const name of names) for (const [, version] of text.matchAll(new RegExp(`(?<![\\w-])${name}${VERSION}`, 'g'))) add(name, version);
  return [...out.values()];
}

export function cratesIn({ texts, binaries }, crates) {
  const names = Object.keys(crates).filter((n) => crates[n].unversioned);
  const inside = binaries.flatMap((b) => mentions(b, names));
  const named = [...inside, ...mentions(texts.join('\n'), names).filter((m) => !inside.some((i) => i.name === m.name))];
  const found = [];
  const unknown = named.filter((m) => !crates[m.name]).map((m) => `${m.name} ${m.version}`);
  for (const [name, about] of Object.entries(crates)) {
    if (about.none || about.unversioned) continue;
    const seen = named.filter((m) => m.name === name);
    const read = about.version && binaries.map((b) => new RegExp(about.version).exec(b)?.[1]).find(Boolean);
    const marked = binaries.some((b) => new RegExp(about.mark).test(b));
    if (!marked && !seen.length) continue;
    if (!seen.length) found.push({ name, library: read });
    for (const { version } of seen) {
      const stated = /\+(?:[a-z]+[.-])?v?(\d+(?:\.\d+)+)$/.exec(version)?.[1];
      const differ = read && stated && read !== stated;
      found.push({ name, crate: version, library: differ ? undefined : read ?? stated, ...(differ && { differ: `${read} or ${stated}` }) });
    }
  }
  return { found, unknown, unversioned: named.filter((m) => crates[m.name]?.unversioned).map((m) => `${m.name} ${m.version}`) };
}

async function get(url, { tries = 4, wait = 15000, fetcher = fetch } = {}) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetcher(url, { signal: AbortSignal.timeout(300000), headers: { 'user-agent': 'homescoop-renovate-audit' } });
      if (!res.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${res.status}`), { status: res.status });
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (i === tries || err.status === 404) throw err;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

function unpacked(archive, work) {
  const to = mkdtempSync(join(tmpdir(), 'homescoop-crates-'));
  try {
    execFileSync('tar', ['-xzf', '-', '-C', to], { input: archive, stdio: ['pipe', 'ignore', 'pipe'] });
    return work(to, readdirSync(to, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)));
  } finally {
    rmSync(to, { recursive: true, force: true });
  }
}

export const registry = {
  async open({ name, version }, work) {
    const base = `https://registry.npmjs.org/${name}`;
    const file = (v) => `${base}/-/${name.split('/').at(-1)}-${v}.tgz`;
    const archive = await get(file(version)).catch(async (err) => {
      if (err.status !== 404) throw err;
      return get(file(JSON.parse(await get(base))['dist-tags'].latest));
    });
    return unpacked(archive, work);
  },
  pack(pkg) {
    return registry.open(pkg, (_, files) => ({
      texts: files.filter((f) => /(?:LICENSE|NOTICE|NOTICES)[^/]*$/.test(f)).map((f) => readFileSync(f, 'utf8')),
      binaries: files.filter((f) => /\.(?:wasm|so)$/.test(f)).map((f) => readFileSync(f, 'latin1')),
    }));
  },
  async header(name, version, { file, pattern }) {
    return unpacked(await get(`https://static.crates.io/crates/${name}/${name}-${encodeURIComponent(version)}.crate`), (dir, files) => new RegExp(pattern, 'm').exec(readFileSync(files.find((f) => f.endsWith(file)) ?? join(dir, file), 'utf8'))?.slice(1).join('.'));
  },
  async member(url, name) {
    return unpacked(await get(url), (_, files) => readFileSync(files.find((f) => f.endsWith(name)) ?? name, 'utf8'));
  },
  deprecated: async ({ name, version }) => Boolean(JSON.parse((await get(`https://registry.npmjs.org/${name}/${version}`)).toString('utf8')).deprecated),
  text: async (url) => (await get(url)).toString('utf8'),
  async tags(repo) {
    return execFileSync('git', ['ls-remote', '--tags', '--refs', repo], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] }).split('\n').map((l) => l.split('refs/tags/')[1]).filter(Boolean);
  },
};

export async function crateLibraries(packages, { crates, unseen = {}, trees = {} }, net = registry, modules = []) {
  const out = { components: [], later: new Map(), unchecked: [], unread: new Set() };
  const versions = new Map();
  const newer = new Map();
  for (const [name, reason] of Object.entries(unseen)) out.unchecked.push({ name, problem: `not checked: ${reason}` });
  for (const pkg of packages) {
    try {
      const pack = await net.pack(pkg);
      const tree = trees[pkg.owner];
      const below = tree ? cratesBelow(await net.text(tree.lock.replace('{version}', pkg.version.replace(/-[\d.]+$/, ''))), tree.root).map((c) => ({ ...c, perhaps: true })) : [];
      const concerns = rustConcerns(pack.binaries);
      const named = pkg.locked ? [] : [...below, ...cratesNamed(pack)];
      if (!pkg.locked && !named.length) out.unchecked.push({ name: pkg.owner, problem: 'not checked: nothing in the package names its crates' });
      out.components.push(...named.map(({ name, version, perhaps }) => ({ owner: pkg.owner, dep: name, version, ecosystem: 'crates.io', crate: name, perhaps, concerns: perhaps ? onWasm : concerns })));
      const { found, unknown, unversioned } = cratesIn(pack, crates);
      if (unversioned.length) out.unchecked.push({ name: pkg.owner, problem: `not checked: the C code in ${[...new Set(unversioned)].join(', ')} has no version of its own` });
      if (unknown.length) out.unchecked.push({ name: pkg.owner, problem: `not checked: ${unknown.join(', ')}: scripts/advisory-sources.json doesn't say under "crates" whether it brings C code` });
      for (const { name, crate, library, differ } of found) {
        const about = crates[name];
        const key = `${name} ${crate}`;
        if (differ) {
          out.unchecked.push({ name: `${pkg.owner} (${about.library})`, problem: `not checked: the wasm and its crate name different versions: ${differ}` });
          continue;
        }
        if (!library && crate && about.header && !versions.has(key)) versions.set(key, await net.header(name, crate, about.header));
        const version = library ?? versions.get(key);
        if (!version) {
          out.unchecked.push({ name: `${pkg.owner} (${about.library})`, problem: 'not checked: it is in the wasm, but nothing says which version' });
          continue;
        }
        out.components.push({ owner: pkg.owner, dep: about.library, version, crate: name });
        if (crate) out.components.push({ owner: pkg.owner, dep: name, version: crate.split('+')[0], ecosystem: 'crates.io', crate: name, concerns, library: { dep: about.library, version } });
        if (!newer.has(about.library)) newer.set(about.library, (await net.tags(about.tags)).map((t) => new RegExp(about.tag ?? '^v?(\\d+(?:\\.\\d+)+)$').exec(t)?.[1]).filter(Boolean));
        out.later.set(JSON.stringify([about.library, version]), newer.get(about.library).filter((v) => compareUpstream(v, version) > 0).sort(compareUpstream));
      }
    } catch (err) {
      out.unread.add(pkg.owner);
      out.unchecked.push({ name: pkg.owner, problem: `not checked: the C code in its crates: ${err.message}` });
    }
  }
  for (const pkg of modules) {
    try {
      const { texts, binaries } = await net.pack(pkg);
      out.components.push(...goModules(texts).map(({ name, version }) => ({ owner: pkg.owner, dep: name, version, ecosystem: 'Go', crate: name, concerns: goConcerns(binaries, name) })));
    } catch (err) {
      out.unread.add(pkg.owner);
      out.unchecked.push({ name: pkg.owner, problem: `not checked: its Go modules: ${err.message}` });
    }
  }
  const seen = new Set();
  out.components.sort((a, b) => Boolean(b.library) - Boolean(a.library));
  out.components = out.components.filter((c) => !seen.has(JSON.stringify([c.owner, c.dep, c.version])) && seen.add(JSON.stringify([c.owner, c.dep, c.version])));
  return out;
}
