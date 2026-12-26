import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { compareUpstream } from './advisories.mjs';
import { registry } from './crate-libraries.mjs';

export function gemsIn(paths) {
  const names = paths.map((f) => /\/specifications\/(?:default\/)?([^/]+)-(\d[^/-]*(?:-[^/]+)?)\.gemspec$/.exec(f)).filter(Boolean);
  return [...new Map(names.map(([, name, version]) => [`${name} ${version}`, { name, version }])).values()];
}

export function pinnedIn(text) {
  return [...text.matchAll(/^\s*([A-Za-z0-9][\w.-]*)==(\S+)/gm)].map(([, name, version]) => ({ name: name.toLowerCase().replace(/[-_.]+/g, '-'), version }));
}

export function perlVersion(text) {
  return /\$(?:[\w:]+::)?VERSION\s*=[^;\n]*?\$Revision:\s*([\d.]+)/.exec(text)?.[1]
    ?? /(?:\$(?:[\w:]+::)?VERSION\s*=\s*(?:version->(?:declare|new|parse)\()?\s*["']?v?|^\s*package\s+[\w:]+\s+v?)(\d[\d._]*)/m.exec(text)?.[1];
}

const parts = (version) => {
  const list = version.replace(/^v/, '').replaceAll('_', '').split('.');
  if (list.length > 2) return list.map(Number);
  const rest = list[1] ?? '';
  return [Number(list[0]), ...(rest.padEnd(Math.ceil(rest.length / 3) * 3, '0').match(/.{3}/g) ?? []).map(Number)];
};

export function comparePerl(a, b) {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

export function inRange(version, range) {
  return range.split(',').every((part) => {
    const [, sign, bound] = /^\s*(>=|<=|<|>|==?|)\s*(v?\d[\d._]*)\s*$/.exec(part) ?? [];
    if (!bound) throw new Error(`the CPAN feed has a range nobody can read: ${range}`);
    const c = comparePerl(version, bound);
    return { '>=': c >= 0, '<=': c <= 0, '<': c < 0, '>': c > 0 }[sign] ?? c === 0;
  });
}

export function cpanSays(advisories, version) {
  return advisories.filter((a) => (a.affected_versions?.length ? a.affected_versions.some((r) => inRange(version, r)) : true)).flatMap((a) => {
    const range = a.affected_versions?.find((r) => inRange(version, r)) ?? '';
    const fix = /<\s*(v?\d[\d._]*)/.exec(range)?.[1] ?? null;
    return (a.cves?.length ? a.cves : [a.cpansa_id]).map((id) => ({ id, fix }));
  });
}

const PYTHON_VERSION = /^(?:__version__|VERSION|version)\s*[:=]\s*["']?(\d[\w.]*)|^Version:\s*(\S+)/m;
const VERSION_FILES = ['__init__.py', '_version.py', 'version.py', '__version__.py', '__about__.py', 'package_data.py', 'METADATA'];

export function pythonIn(folder, files, read, names = {}) {
  const inside = files.map((f) => [f.split(`/${folder}/`)[1], f]).filter(([rest]) => rest);
  const found = new Map();
  const silent = [];
  for (const [module, list] of Map.groupBy(inside.filter(([rest]) => rest.includes('/')), ([rest]) => rest.split('/')[0])) {
    const own = new Map(list);
    const info = /^(.+)-(\d[^-]*)\.dist-info$/.exec(module);
    const name = (names[module] ?? info?.[1] ?? module).toLowerCase().replace(/[-_.]+/g, '-');
    const stated = info?.[2] ?? VERSION_FILES.map((f) => own.get(`${module}/${f}`)).filter(Boolean).map((f) => PYTHON_VERSION.exec(read(f))).find(Boolean)?.slice(1).find(Boolean);
    if (stated) found.set(name, stated);
    else silent.push(name);
  }
  return { found: [...found].map(([name, version]) => ({ name, version })), silent: silent.filter((n) => ![...found.keys()].some((k) => k === n || k.startsWith(`${n}-`))) };
}

const upstream = (version) => version.replace(/-(?:stable\.)?\d+$/, '');
const unzip = (file, member) => execFileSync('unzip', ['-p', file, member], { encoding: 'utf8', maxBuffer: 2 ** 26 });

export async function languageParts(dir, languages, net = registry, zip = unzip) {
  const out = { components: [], later: new Map(), repos: new Map(), unchecked: [], unread: new Set() };
  const newer = new Map();
  for (const [owner, about] of Object.entries(languages)) {
    const add = (dep, version, more) => out.components.push({ owner, dep, version, crate: dep, ...more });
    const missing = (what, why) => out.unchecked.push({ name: what ? `${owner} (${what})` : owner, problem: `not checked: ${why}` });
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'packages', owner, 'package/package.json'), 'utf8'));
      const found = await net.open(pkg, (at, files) => {
        const paths = files.map((f) => `/${relative(at, f)}`);
        const { version } = JSON.parse(readFileSync(files.find((f) => relative(at, f) === 'package/package.json'), 'utf8'));
        const wheel = about.wheels && files.find((f) => /\/ensurepip\/_bundled\/pip-[^/]+\.whl$/.test(f));
        const read = (part) => new RegExp(part.version).exec(files.filter((f) => /\.wasm$/.test(f)).map((f) => readFileSync(f, 'latin1')).join('\0'))?.[1];
        return {
          version,
          gems: about.gems && gemsIn(paths),
          wheels: wheel && [{ name: 'pip', version: /pip-([^-/]+)-/.exec(wheel)[1] }, ...pinnedIn(zip(wheel, 'pip/_vendor/vendor.txt'))],
          texts: files.filter((f) => /(?:LICENSE|NOTICES?)[^/]*$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n'),
          folders: Object.entries(about.python ?? {}).map(([folder, p]) => ({ ...p, folder, ...pythonIn(folder, files, (f) => readFileSync(f, 'utf8'), about.names) })),
          inFiles: new Map(Object.entries(about.parts ?? {}).filter(([, p]) => p.file).map(([dep, p]) => [dep, files.filter((f) => f.endsWith(p.file)).map((f) => readFileSync(f, 'utf8'))[0]])),
          inWasm: new Map(Object.entries(about.parts ?? {}).filter(([, p]) => p.version).map(([dep, p]) => [dep, read(p)])),
          module: about.cpan && new Map(files.map((f) => [/\/lib\/perl5\/(?:[^/]*wasm[^/]*\/)?(.+)\.pm$/.exec(f)?.[1].replaceAll('/', '::'), f]).filter(([name]) => name).map(([name, f]) => [name, perlVersion(readFileSync(f, 'utf8'))])),
        };
      });
      if (about.gems && !found.gems.length) missing('', 'nothing in the package lists its gems');
      for (const g of found.gems ?? []) add(`gem ${g.name}`, g.version, { ecosystem: 'RubyGems', package: g.name });
      if (about.wheels && !found.wheels) missing('pip', 'the package has no wheel of it');
      for (const w of found.wheels ?? []) add(w.name, w.version, { ecosystem: 'PyPI' });
      for (const [dep, part] of Object.entries(about.parts ?? {})) {
        try {
          const at = (url) => url.replaceAll('{version}', upstream(found.version)).replaceAll('{commit}', () => /^ +url:.*\/archive\/([0-9a-f]{40})\./m.exec(readFileSync(join(dir, 'packages', owner, 'recipe.yaml'), 'utf8'))?.[1] ?? '{commit}');
          const source = part.archive ? await net.member(at(part.archive), part.member) : part.source ? await net.text(at(part.source)) : part.file ? found.inFiles.get(dep) : part.notice && found.texts;
          const stated = source && new RegExp(part.pattern ?? part.notice, 's').exec(source)?.slice(1).join('.');
          const version = part.version ? found.inWasm.get(dep) : stated;
          if (!version) throw new Error('nothing says which version it has');
          const real = part.packed ? `${version[0]}.${version.slice(1)}` : version;
          add(dep, real);
          if (!newer.has(dep)) newer.set(dep, (await net.tags(part.tags)).map((t) => new RegExp(part.tag ?? '^v?(\\d+(?:\\.\\d+)+)$').exec(t)?.slice(1).join('.')).filter(Boolean));
          out.later.set(JSON.stringify([dep, real]), newer.get(dep).filter((v) => compareUpstream(v, real) > 0).sort(compareUpstream));
          out.repos.set(dep, part.tags);
        } catch (err) {
          missing(dep, err.message);
        }
      }
      for (const { folder, label, found: modules, silent, group } of found.folders) {
        if (!modules.length) missing(label, `nothing in ${folder} says its version`);
        for (const m of modules) add(m.name, m.version, { ecosystem: 'PyPI', ...(group && { group: { name: `${owner} (${label})`, says: group } }) });
        if (silent.length && modules.length) missing(label, `${silent.length} modules in ${folder} don't say their version`);
      }
      for (const [what, why] of Object.entries(about.none ?? {})) missing(what, why);
      if (about.cpan) {
        const feed = JSON.parse(await net.text(about.cpan));
        let known = 0;
        for (const [dist, advisories] of Object.entries(feed)) {
          const name = about.modules?.[dist] ?? dist.replaceAll('-', '::');
          if (about.skip?.includes(dist) || !found.module.has(name)) continue;
          known++;
          const version = found.module.get(name);
          try {
            if (!version) throw new Error('nothing says which version it has');
            add(dist, version, { known: cpanSays(advisories, version) });
          } catch (err) {
            missing(dist, err.message);
          }
        }
        if (known < (about.least ?? 1)) missing('', `the CPAN feed knows only ${known} of its modules, so we may no longer read it right`);
      }
    } catch (err) {
      out.unread.add(owner);
      missing('', `what its source brings: ${err.message}`);
    }
  }
  return out;
}
