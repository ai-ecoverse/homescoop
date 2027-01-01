import { existsSync, globSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OSV = 'https://api.osv.dev/v1';
const NVD = 'https://services.nvd.nist.gov/rest/json/cves/2.0';
const DEBIAN = 'https://security-tracker.debian.org/tracker/data/json';
const COMMIT = /^[0-9a-f]{40}$/;
const PRE = /^(?:alpha|beta|rc|pre|dev|a|b)$/;

const parts = (v) => String(v).toLowerCase().match(/\d+|[a-z]+/g) ?? [];

function rank(part) {
  if (part === undefined) return 1;
  if (PRE.test(part)) return 0;
  return /^\d/.test(part) ? 3 : 2;
}

export function compareUpstream(a, b) {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const [p, q] = [x[i], y[i]];
    if (p === q) continue;
    if ([p, q].every((v) => v === undefined || /^\d+$/.test(v))) {
      const d = Number(p ?? 0) - Number(q ?? 0);
      if (d) return Math.sign(d);
    } else if (rank(p) !== rank(q)) return rank(p) < rank(q) ? -1 : 1;
    else return p < q ? -1 : 1;
  }
  return 0;
}

export function debianVersion(full) {
  const bare = full.replace(/^\d+:/, '');
  const at = bare.lastIndexOf('-');
  const upstream = (at < 0 ? bare : bare.slice(0, at)).replace(/^.*\+really/, '').replace(/[+~.](?:dfsg|ds|repack|debian)\d*(?:\.\d+)*/g, '');
  return { upstream, revision: at < 0 ? 0 : Number.parseFloat(bare.slice(at + 1)) };
}

export function debianAffects({ releases }, version) {
  const sid = releases.sid;
  if (!sid || sid.urgency === 'unimportant') return null;
  if (sid.status === 'open') {
    const has = debianVersion(Object.values(sid.repositories)[0]).upstream;
    return compareUpstream(version, has) <= 0 ? {} : null;
  }
  if (sid.status !== 'resolved' || sid.fixed_version === '0') return null;
  const fixed = debianVersion(sid.fixed_version);
  const order = compareUpstream(fixed.upstream, version);
  return order > 0 || (order === 0 && fixed.revision > 1) ? {} : null;
}

const canonical = (vuln) => [vuln.id, ...(vuln.aliases ?? [])].find((id) => /^CVE-/.test(id)) ?? vuln.id;

const inside = (version, { from = '0', after, before, to }) => compareUpstream(version, from) >= 0 && (!after || compareUpstream(version, after) > 0) && (!before || compareUpstream(version, before) < 0) && (!to || compareUpstream(version, to) <= 0);

export const series = (version) => {
  const p = String(version).match(/\d+/g) ?? [];
  return p.slice(0, p.length > 2 ? 2 : 1).join('.');
};

export function clears(ranges, version) {
  const bounded = ranges.filter((r) => r.from || r.after || r.before || r.to);
  if (!bounded.length || bounded.length < ranges.length || bounded.some((r) => inside(version, r))) return false;
  const patch = (v) => (v.match(/\d+/g) ?? []).length > 2;
  return bounded.every((r) => compareUpstream(version, r.from ?? r.after ?? '0') < 0)
    || bounded.some((r) => (r.before && compareUpstream(version, r.before) >= 0) || (r.to && patch(r.to) && series(r.to) === series(version) && compareUpstream(version, r.to) > 0));
}

export function osvRanges(vuln, repos) {
  return (vuln.affected ?? []).flatMap((a) => a.ranges ?? []).filter((r) => r.type === 'GIT' && (!repos || repos.includes(r.repo)))
    .flatMap((r) => r.database_specific?.extracted_events ?? [])
    .map((e) => Object.fromEntries((e.range ?? []).flatMap(Object.entries).map(([k, v]) => [k, v.replace(/^=\s*/, '')])))
    .filter((r) => /^v?\d+(?:\.\d+)*(?:-?[a-z]+\d*)?$/i.test(r.fixed ?? r.last_affected ?? '') && !COMMIT.test(r.fixed ?? ''))
    .map((r) => ({ from: r.introduced ?? '0', before: r.fixed, to: r.fixed ? undefined : r.last_affected }));
}

export function osvAffects(vuln, version) {
  if (vuln.withdrawn || /^OSV-/.test(vuln.id)) return false;
  if (vuln.affected?.length && vuln.affected.every((a) => /^(?:unmaintained|notice)$/.test(a.database_specific?.informational ?? ''))) return false;
  const ranges = osvRanges(vuln);
  return !ranges.length || ranges.some((r) => inside(version, r));
}

export function fixIn(vuln, name, version) {
  const fixes = (vuln.affected ?? []).filter((a) => a.package?.name === name).flatMap((a) => a.ranges ?? []).filter((r) => r.type !== 'GIT').flatMap((r) => r.events).map((e) => e.fixed).filter((v) => v && compareUpstream(v, version) > 0);
  return fixes.sort(compareUpstream)[0] ?? null;
}

const endOf = (ranges, version) => ranges.filter((r) => r.before && inside(version, r)).map((r) => (/^v/.test(version) ? r.before : r.before.replace(/^v/, '')));

export function firstFix(ends, version, target, affected = () => false) {
  const first = [...ends].sort(compareUpstream).at(-1);
  return first && compareUpstream(first, version) > 0 && compareUpstream(first, target) < 0 && !affected(first) ? first : target;
}

const split = (cpe) => cpe.match(/(?:\\.|[^:\\])+/g).map((p) => p.replace(/\\(.)/g, '$1'));

const boundsOf = (m) => ({ from: m.versionStartIncluding, after: m.versionStartExcluding, to: m.versionEndIncluding, before: m.versionEndExcluding });

export function cpeMatches(match, product, version) {
  const [, , , vendor, name, exact, update, , , , system] = split(match.criteria);
  if (!match.vulnerable || `${vendor}:${name}` !== product || exact === '-') return false;
  if (/^(?:windows|macos|mac_os_x|android|iphone_os)$/.test(system)) return false;
  if (exact !== '*') return compareUpstream(/^[*-]$/.test(update) ? exact : `${exact}${update}`, version) === 0;
  return inside(version, boundsOf(match));
}

export const nvdRanges = (cve, product) => (cve.configurations ?? []).flatMap((c) => c.nodes).flatMap((n) => n.cpeMatch).filter((m) => m.vulnerable && split(m.criteria).slice(3, 6).join(':') === `${product}:*`).map(boundsOf);

export const namesNoVersion = (cve, product, version) => (cve.configurations ?? []).flatMap((c) => c.nodes).flatMap((n) => n.cpeMatch).filter((m) => cpeMatches(m, product, version)).every((m) => split(m.criteria)[5] === '*' && !Object.values(boundsOf(m)).some(Boolean));

const ELSEWHERE = /^cpe:2\.3:o:(?:microsoft|apple|google):/;

export function nvdAffects(cve, product, version) {
  if (cve.vulnStatus === 'Rejected' || (cve.cveTags ?? []).some((t) => t.tags.includes('disputed'))) return false;
  return (cve.configurations ?? []).some(({ operator, nodes }) => {
    const hit = nodes.some((n) => n.cpeMatch.some((m) => cpeMatches(m, product, version)));
    const platforms = nodes.filter((n) => !n.cpeMatch.some((m) => m.vulnerable)).flatMap((n) => n.cpeMatch);
    return hit && !(operator === 'AND' && platforms.length && platforms.every((m) => ELSEWHERE.test(m.criteria)));
  });
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function json(url, body, { tries = 4, wait = 15000, timeout = 180000 } = {}) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeout), ...(body && { method: 'POST', body: JSON.stringify(body) }) });
      if (!res.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${res.status}`), { status: res.status });
      return await res.json();
    } catch (err) {
      if (i === tries || err.status === 404) throw err;
      await pause(wait);
    }
  }
}

function limited(width) {
  let free = width;
  const waiting = [];
  return async (work) => {
    if (free) free--;
    else await new Promise((go) => waiting.push(go));
    try {
      return await work();
    } finally {
      if (waiting.length) waiting.shift()();
      else free++;
    }
  };
}

export function network({ get = json, gap = 6500, budget = 35 * 60000, now = Date.now } = {}) {
  let debian;
  const slot = limited(24);
  const vulns = {};
  let turn = Promise.resolve();
  let since;
  const slowly = (url) => {
    const mine = turn.then(() => {
      since ??= now();
      if (now() - since > budget) throw new Error(`services.nvd.nist.gov was too slow, and its ${budget / 60000} minutes were used up`);
      return get(url, undefined, { timeout: 60000 });
    });
    const free = turn.then(() => pause(now() - (since ?? now()) > budget ? 0 : gap));
    turn = Promise.all([mine.catch(() => {}), free]);
    return mine;
  };
  return {
    async batch(queries) {
      const out = queries.map(() => []);
      let open = queries.map((query, i) => ({ query, i }));
      while (open.length) {
        const some = open.splice(0, 500);
        const { results } = await get(`${OSV}/querybatch`, { queries: some.map((o) => o.query) });
        if (results?.length !== some.length) throw new Error('api.osv.dev answered only a part of the queries');
        results.forEach(({ vulns = [], next_page_token: page }, k) => {
          out[some[k].i].push(...vulns.map((v) => v.id));
          if (page) open.push({ i: some[k].i, query: { ...some[k].query, page_token: page } });
        });
      }
      return out;
    },
    vuln: (id) => (vulns[id] ??= slot(() => get(`${OSV}/vulns/${id}`)).catch((err) => {
      if (err.status === 404) return null;
      throw err;
    })),
    async nvd(product) {
      const out = [];
      for (let total = 1; out.length < total;) {
        const page = await slowly(`${NVD}?virtualMatchString=${encodeURIComponent(`cpe:2.3:a:${product}`)}&startIndex=${out.length}`);
        total = page.totalResults;
        if (total && !page.vulnerabilities.length) throw new Error('services.nvd.nist.gov answered only a part of the CVEs');
        out.push(...page.vulnerabilities.map((v) => v.cve));
      }
      return out;
    },
    debian: () => (debian ??= get(DEBIAN)),
  };
}

const ECOSYSTEM = { pypi: 'PyPI', npm: 'npm', crate: 'crates.io', 'golang-version': 'Go' };
const PINNED_FILE = [
  [/^https:\/\/files\.pythonhosted\.org\/.*\/([\w.]+?)-(\d[\w.]*)(?:-[\w.]+)?-(?:py|cp)[^/]*\.whl$/, 'PyPI'],
  [/^https:\/\/files\.pythonhosted\.org\/.*\/([\w.-]+?)-(\d[\w.]*)\.(?:tar\.gz|zip)$/, 'PyPI'],
  [/^https:\/\/registry\.npmjs\.org\/((?!@ai-ecoverse\/)(?:@[^/]+\/)?[^/]+)\/-\/[^/]*?-(\d[^/]*)\.tgz$/, 'npm'],
  [/^https:\/\/static\.crates\.io\/crates\/[^/]+\/(.+)-(\d[^/]*)\.crate$/, 'crates.io'],
];
const pypi = (name) => name.toLowerCase().replace(/[-_.]+/g, '-');

export function spelled(dep, version) {
  return dep === 'sqlite-amalgamation' ? [version.slice(0, 1), version.slice(1, 3), version.slice(3, 5)].map(Number).join('.') : version;
}

function files(dir) {
  return readdirSync(join(dir, 'packages')).sort().filter((name) => existsSync(join(dir, 'packages', name, 'recipe.yaml'))).map((name) => {
    const read = (f) => (existsSync(join(dir, 'packages', name, f)) ? readFileSync(join(dir, 'packages', name, f), 'utf8') : '');
    return { name, recipe: read('recipe.yaml'), wheels: read('wheels.lock'), read };
  }).filter(({ recipe }) => !/^builder:\s*["']?retired\b/m.test(recipe));
}

export function bundled(dir = root, untracked = JSON.parse(readFileSync(join(root, 'scripts/advisory-sources.json'), 'utf8')).untracked) {
  const out = [];
  for (const { name: owner, recipe, wheels, read } of files(dir)) {
    for (const [, block] of recipe.matchAll(/^ {2}[\w-]+:\s*\n((?: {4,}.*\n|\s*\n)+)/gm)) {
      const version = /^ {4}version: "?([^"\s]+)/m.exec(block)?.[1];
      const url = /^ {4}url: "?([^"\s]+)/m.exec(block)?.[1]?.replaceAll('{{version}}', version ?? '{{version}}') ?? '';
      const [pattern, ecosystem] = PINNED_FILE.find(([p]) => p.test(url)) ?? [];
      if (!pattern) continue;
      const [, name, v] = pattern.exec(url);
      out.push({ owner, dep: ecosystem === 'PyPI' ? pypi(name) : name, version: v, ecosystem });
    }
    for (const [, name, version] of wheels.matchAll(/^([\w.-]+) (\S+) (?:pin|dep) /gm)) out.push({ owner, dep: pypi(name), version, ecosystem: 'PyPI' });
    for (const u of untracked.filter((u) => u.owner === owner)) {
      const version = new RegExp(u.version, 'm').exec(read(u.file))?.[1];
      if (!version) throw new Error(`${owner}/${u.file} doesn't match ${u.version}, so nobody knows its ${u.dep}`);
      out.push({ owner, dep: u.dep, version });
    }
  }
  return out;
}

export const pinKey = ({ packageFile, depName, currentValue }) => JSON.stringify([packageFile, depName, currentValue]);

export function components(pins, extra = bundled()) {
  const tracked = pins.map(({ packageFile, depName, packageName, datasource, currentValue }) => ({
    owner: packageFile.startsWith('packages/') ? packageFile.split('/')[1] : packageFile,
    dep: datasource === 'pypi' ? pypi(depName) : depName,
    version: spelled(depName, currentValue),
    key: pinKey({ packageFile, depName, currentValue }),
    ...(ECOSYSTEM[datasource] && { ecosystem: ECOSYSTEM[datasource], ...(datasource === 'npm' && { package: packageName }), ...(datasource === 'golang-version' && { package: 'stdlib' }) }),
  }));
  const seen = new Set();
  return [...tracked, ...extra].filter((c) => !seen.has(JSON.stringify([c.owner, c.dep, c.version])) && seen.add(JSON.stringify([c.owner, c.dep, c.version])));
}

const keyOf = (a) => [a.package, a.component, a.version].join(' ');
const strip = ({ name, problem }) => ({ name, problem });

const acceptedBefore = (found, before) => {
  const ids = found.map((f) => f.id).filter((id) => before.has(id));
  return ids.length ? `; accepted for ${[...new Set(ids.map((id) => before.get(id)))].join(', ')}: ${ids.join(', ')}. If the reason still holds, change the version in scripts/accepted-advisories.json` : '';
};

export function candidates(version, later = []) {
  const same = later.filter((v) => series(v) === series(version));
  return [...new Set([same.at(-1), later.at(-1)].filter(Boolean))];
}

export function describe(version, found, known = true) {
  const open = (f) => (f.module ? `fixed in ${f.module}, but in no release that bundles it` : f.commit ? 'fixed upstream, but in none of its releases' : 'no release fixes it yet');
  const silent = found.filter((f) => f.silent).map((f) => f.fix);
  const numbered = found.filter((f) => !f.silent);
  const says = silent.length ? `${silent.join(', ')} ${silent.length > 1 ? 'say that they fix' : 'says that it fixes'} security problems, without a number` : '';
  if (!numbered.length) return `${version} is behind: ${says}`;
  const by = Map.groupBy(numbered, (f) => (f.disputed ? 'the sources disagree whether we have the fix' : f.fix ? `fixed in ${f.fix}${f.move && f.move !== f.fix ? `, we would move to ${f.move}` : ''}` : known ? open(f) : 'the audit knows no release that fixes it'));
  return `${version} has ${[...by].map(([what, list]) => `${list.map((f) => f.id).join(', ')} (${what})`).join('; ')}${says && `; ${says}`}`;
}

export function moduleFix(vuln, repos) {
  const name = /^(\w+(?:::\w+)+) versions /.exec(vuln.summary ?? '')?.[1];
  const other = (vuln.affected ?? []).flatMap((a) => a.ranges ?? []).map((r) => r.repo).filter((r) => r && !repos.includes(r));
  const fix = name && osvRanges(vuln, other).map((r) => r.before).filter(Boolean).sort(compareUpstream).at(-1);
  return fix ? `${name} ${fix}` : null;
}

const PATIENCE = 2 * 365 * 86400000;

export function osvSays(vuln, repo, version, { listed = false, dates = [], now = Date.now() } = {}) {
  const ranges = osvRanges(vuln, [repo]);
  if (!ranges.length) return listed && osvAffects(vuln, version) ? {} : null;
  if (vuln.withdrawn || /^OSV-/.test(vuln.id)) return null;
  const here = vuln.affected.filter((a) => (a.ranges ?? []).some((r) => r.repo === repo));
  const commit = here.some((a) => a.ranges.some((r) => r.repo === repo && r.events?.some((e) => COMMIT.test(e.fixed ?? ''))));
  const counts = (v) => here.some((a) => (a.versions ?? []).some((tag) => compareUpstream(tag.replace(/^[^\d]+/, ''), v) === 0));
  const hits = ranges.filter((r) => inside(version, r));
  if (hits.length) return { disputed: !listed && commit && !counts(version) && hits.every((r) => !r.before) };
  if (ranges.some((r) => r.before) || now - Date.parse(vuln.published) > PATIENCE) return null;
  const last = ranges.map((r) => r.to).filter(Boolean).sort(compareUpstream).at(-1);
  if (!last || compareUpstream(version, last) <= 0) return null;
  if (commit) return counts(last) ? null : { disputed: true, guess: true };
  const plain = /^v?\d+(?:[._]\d+)*(?:p\d+|[a-z])?$/i;
  const newerThen = dates.some(([v, at]) => at && Date.parse(at) < Date.parse(vuln.published) && plain.test(v) && compareUpstream(v, last) > 0);
  return newerThen ? null : { guess: true };
}

const debianHasFix = (entry, version) => {
  const sid = entry?.releases.sid;
  return sid?.status === 'resolved' && (sid.fixed_version === '0' || compareUpstream(debianVersion(sid.fixed_version).upstream, version) <= 0);
};

const cameWithRelease = (entry) => /^0$|-1$/.test(entry?.releases.sid?.fixed_version ?? '');

const fixedByCommit = (vuln) => (vuln.affected ?? []).flatMap((a) => a.ranges ?? []).some((r) => r.type === 'GIT' && (r.events ?? []).some((e) => COMMIT.test(e.fixed ?? '')));

export function inputGlobs(recipe) {
  const list = /^inputs:\n((?: +(?:- |#).*\n)+)/m.exec(recipe)?.[1] ?? '';
  return [...list.matchAll(/^ +- *["']?([^"'\s]+)/gm)].map(([, glob]) => glob);
}

function inputFiles(owner, dir) {
  const recipe = join(dir, 'packages', owner, 'recipe.yaml');
  return existsSync(recipe) ? inputGlobs(readFileSync(recipe, 'utf8')).flatMap((glob) => globSync(glob, { cwd: dir })) : [];
}

export function patchedIn(owner, dir = root) {
  const at = join('packages', owner);
  if (!existsSync(join(dir, at))) return new Set();
  const own = readdirSync(join(dir, at), { recursive: true }).map((f) => join(at, f));
  const patches = [...own, ...inputFiles(owner, dir)].filter((f) => /\.(?:patch|diff)$/.test(f));
  return new Set(patches.flatMap((f) => `${f}\n${readFileSync(join(dir, f), 'utf8')}`.match(/CVE-\d{4}-\d{4,}/gi) ?? []).map((id) => id.toUpperCase()));
}

const queryOf = (name, version) => {
  const [, ecosystem, pkg] = /^(PyPI|npm|Go|RubyGems|crates\.io):(.+)$/.exec(name) ?? [];
  return { ...(version && { version }), package: ecosystem ? { ecosystem, name: pkg } : { ecosystem: 'GIT', name } };
};

const isRepo = (name) => /^https:/.test(name);
const ecosystemOf = (name) => `${name.split(':')[0]}:`;

export async function auditAdvisories(list, { config, net = network(), later = () => undefined, dates = () => [], notes = async () => ({ found: [] }), github = { of: () => [] }, now = Date.now(), accepted = [], patched = patchedIn, notChecked = [], gaps = [], unread = new Set() }) {
  const unchecked = [...notChecked];
  const wide = new Map();
  const lost = new Set();
  const blind = (source, why, what, name = '') => {
    wide.set(`${source}\0${why}`, [...(wide.get(`${source}\0${why}`) ?? []), what]);
    lost.add(`${source}\0${name}`);
  };
  const jobs = [];
  const withNext = (j) => ({ ...j, next: candidates(j.version, j.later ?? []) });
  for (const c of list) {
    const named = c.crate && (c.ecosystem || c.known);
    const spec = (!named && config.components[c.dep]) || {};
    if (!named && config.none[c.dep]) {
      if (later(c)?.length || github.of(c).length) jobs.push(withNext({ ...c, spec: {}, osv: {}, later: later(c), dates: [], hits: new Map() }));
      continue;
    }
    const osv = { ...spec.osv, ...(c.ecosystem && { [`${c.ecosystem}:${c.package ?? c.dep}`]: null }) };
    if (!c.known && !Object.keys({ ...osv, ...spec.nvd, ...spec.debian }).length && !github.of(c).length) unchecked.push({ name: `${c.owner} (${c.dep})`, problem: 'not checked: scripts/advisory-sources.json names no source for it' });
    else jobs.push(withNext({ ...c, spec, osv, later: later(c), dates: dates(c), hits: new Map() }));
  }

  const asks = new Map();
  const ask = (name, version) => asks.set(JSON.stringify([name, version]), queryOf(name, version));
  for (const j of jobs) for (const name of Object.keys(j.osv)) for (const v of [j.version, ...j.next, ...(isRepo(name) ? [undefined] : [])]) ask(name, v);
  const canaries = Object.entries({ ...config.ecosystems, ...Object.assign({}, ...jobs.map((j) => j.spec.osv ?? {})) });
  for (const [name, [version]] of canaries) ask(name, version);
  const answers = new Map();
  try {
    const all = await net.batch([...asks.values()]);
    [...asks.keys()].forEach((k, i) => answers.set(k, all[i]));
  } catch (err) {
    blind('OSV', err.message, 'everything it covers');
  }
  const answered = (name, version) => (answers.get(JSON.stringify([name, version])) ?? []).filter((id) => !/^OSV-/.test(id));
  const osvOf = async (name, version, released) => {
    const listed = new Set(answered(name, version));
    const vulns = (await Promise.all([...new Set([...listed, ...answered(name)])].map((id) => net.vuln(id)))).filter(Boolean);
    if (!isRepo(name)) return vulns.filter((v) => osvAffects(v, version)).map((vuln) => ({ vuln }));
    return vulns.flatMap((vuln) => {
      const says = osvSays(vuln, name, version, { listed: listed.has(vuln.id), dates: released, now });
      return says ? [{ vuln, ...says }] : [];
    });
  };

  const products = new Map();
  for (const p of new Set(jobs.flatMap((j) => Object.keys(j.spec.nvd ?? {})))) {
    try {
      products.set(p, await net.nvd(p));
    } catch (err) {
      blind('NVD', err.message, p, p);
    }
  }
  let debian = null;
  try {
    debian = await net.debian();
  } catch (err) {
    blind('Debian', err.message, 'everything it covers');
  }

  const known = {
    OSV: (name, [version, id]) => !answers.size || answers.get(JSON.stringify([name, version])).includes(id),
    NVD: (name, [version, id]) => !products.has(name) || products.get(name).some((c) => c.id === id && nvdAffects(c, name, version)),
    Debian: (name, [version, id]) => !debian || Boolean(debian[name]?.[id] && debianAffects(debian[name][id], version)),
  };
  const lists = {
    OSV: async (name, [, id]) => {
      const bare = name.replace(/^(?:PyPI|npm|Go|crates\.io):/, '');
      return ((await net.vuln(id))?.affected ?? []).some((a) => a.package?.name === bare || (a.ranges ?? []).some((r) => r.repo === bare));
    },
    NVD: (name, [, id]) => products.get(name).some((c) => c.id === id),
    Debian: (name, [, id]) => Boolean(debian[name]?.[id]),
  };
  const canary = async (source, entries) => {
    const probes = [...new Map(entries)];
    const failed = probes.filter(([name, probe]) => !known[source](name, probe));
    for (const [name, probe] of failed) {
      const corrected = failed.length < probes.length && await Promise.resolve(lists[source](name, probe)).catch(() => false);
      if (!corrected) blind(source, 'it no longer lists a vulnerability we know, so it may be blind', `${name} (${probe[1]} in ${probe[0]})`, isRepo(name) || source !== 'OSV' ? name : ecosystemOf(name));
    }
  };
  await canary('OSV', canaries);
  await canary('NVD', jobs.flatMap((j) => Object.entries(j.spec.nvd ?? {})));
  await canary('Debian', jobs.flatMap((j) => Object.entries(j.spec.debian ?? {})));

  const libraryHasFix = ({ dep, version }, id, vuln) => {
    const spec = config.components[dep] ?? {};
    const nvd = Object.keys(spec.nvd ?? {}).flatMap((p) => (products.get(p) ?? []).filter((c) => c.id === id).flatMap((c) => nvdRanges(c, p)));
    return clears(nvd, version) || Boolean(vuln && clears(osvRanges(vuln, Object.keys(spec.osv ?? {})), version));
  };

  const advisories = [];
  const groups = new Map();
  const used = new Set();
  const moved = new Set();
  const taken = new Set();
  let checked = 0;
  for (const j of jobs) {
    j.unsure = [['OSV', j.osv], ['NVD', j.spec.nvd], ['Debian', j.spec.debian]].some(([source, names]) => Object.keys(names ?? {}).some((name) => lost.has(`${source}\0`) || lost.has(`${source}\0${name}`) || lost.has(`${source}\0${ecosystemOf(name)}`)));
    try {
      const add = (id, text, at, ends = [], disputed = false) => {
        const hit = j.hits.get(id) ?? { id, text: '', at: [], ends: [], disputed };
        hit.ends.push(...ends);
        hit.text += ` ${text}`;
        hit.at.push(at);
        hit.disputed &&= disputed;
        j.hits.set(id, hit);
      };
      const fallback = new Map();
      const inDebian = (id, counts = () => true) => Object.keys(j.spec.debian ?? {}).some((name) => debianHasFix(debian?.[name]?.[id], j.spec.snapshots?.[j.version] ?? j.version) && counts(debian[name][id]));
      const elsewhere = (id) => inDebian(id)
        || Object.keys(j.spec.nvd ?? {}).some((p) => (products.get(p) ?? []).some((c) => c.id === id && nvdRanges(c, p).some((r) => r.before && compareUpstream(j.version, r.before) >= 0)));
      for (const name of Object.keys(j.osv)) {
        const then = new Map();
        for (const v of j.next) then.set(v, new Set((await osvOf(name, v, j.dates)).map(({ vuln }) => canonical(vuln))));
        const known = await osvOf(name, j.version, j.dates);
        for (const { vuln, disputed, guess } of known) {
          if (j.concerns && !j.concerns(vuln, known.map((k) => k.vuln))) continue;
          const id = canonical(vuln);
          if (j.library && /^CVE-/.test(id) && libraryHasFix(j.library, id, await net.vuln(id))) continue;
          if (guess && elsewhere(id)) continue;
          const fix = fixIn(vuln, name.replace(/^[\w.]+:/, ''), j.version);
          add(id, `${vuln.summary ?? ''} ${vuln.details ?? ''}`, (v) => Boolean(then.get(v)?.has(id)), [...endOf(osvRanges(vuln, [name]), j.version), ...(fix ? [fix] : [])], disputed);
          if (fix) fallback.set(id, fix);
        }
      }
      for (const name of Object.keys(j.spec.nvd ?? {})) {
        for (const cve of products.get(name) ?? []) if (nvdAffects(cve, name, j.version) && !(namesNoVersion(cve, name, j.version) && inDebian(cve.id, cameWithRelease))) add(cve.id, cve.descriptions?.[0]?.value ?? '', (v) => nvdAffects(cve, name, v), endOf(nvdRanges(cve, name), j.version));
      }
      for (const name of Object.keys(j.spec.debian ?? {})) {
        for (const [id, entry] of Object.entries(debian?.[name] ?? {})) {
          const as = (v) => j.spec.snapshots?.[v] ?? v;
          if (!debianAffects(entry, as(j.version))) continue;
          let cleared = () => false;
          if (/^CVE-/.test(id)) {
            const nvd = Object.keys(j.spec.nvd ?? {}).flatMap((p) => (products.get(p) ?? []).filter((c) => c.id === id).flatMap((c) => nvdRanges(c, p)));
            const vuln = await net.vuln(id);
            const osv = vuln ? osvRanges(vuln, Object.keys(j.spec.osv ?? {})) : [];
            cleared = (v) => clears(nvd, v) || clears(osv, v);
            if (!j.hits.has(id) && cleared(j.version)) continue;
          }
          add(id, entry.description ?? '', (v) => Boolean(debianAffects(entry, as(v))) && !cleared(v));
        }
      }
      const also = new Map();
      const cleared = new Set();
      const namesOf = (id) => [id, ...(also.get(id) ?? [])];
      for (const repo of github.of(j)) {
        let list = [];
        try {
          list = await github.read(repo, j);
        } catch (err) {
          j.unsure = true;
          blind('GitHub', err.message, err.everything ? 'everything it covers' : repo);
        }
        for (const { ids, text, ours, says } of list) {
          const now = says(j.version);
          const id = ids.find((name) => j.hits.has(name)) ?? ids[0];
          also.set(id, ids);
          if (!now.affected && !now.unknown) {
            if (ours) for (const name of ids) cleared.add(name);
            continue;
          }
          if (now.unknown) {
            if (j.hits.has(id)) continue;
            const vuln = /^CVE-/.test(id) ? await net.vuln(id) : null;
            const nvd = Object.keys(j.spec.nvd ?? {}).flatMap((p) => (products.get(p) ?? []).filter((c) => c.id === id).flatMap((c) => nvdRanges(c, p)));
            if (clears(nvd, j.version) || (vuln && clears(osvRanges(vuln, Object.keys(j.osv)), j.version))) continue;
          }
          add(id, text, (v) => Boolean(says(v).affected), now.fix ? [now.fix] : []);
          if (now.unknown) j.hits.get(id).vague = `${repo} says "${now.unknown}"`;
          else if (now.fix) fallback.set(id, now.fix);
        }
      }
      if (j.later?.length && !j.pinned) {
        try {
          const { found = [], silent = [], problem } = await notes(j, j.later);
          if (problem) {
            j.unsure = true;
            unchecked.push({ name: `${j.owner} (${j.dep})`, problem: `not checked: ${problem}` });
          }
          for (const { id: said, fix, text } of found) {
            const vuln = await net.vuln(said);
            const id = vuln ? canonical(vuln) : said;
            if ([...j.hits.keys()].some((hit) => namesOf(hit).includes(id)) || cleared.has(id)) continue;
            const nvd = Object.keys(j.spec.nvd ?? {}).flatMap((p) => (products.get(p) ?? []).filter((c) => c.id === id).flatMap((c) => nvdRanges(c, p)));
            if (clears(nvd, j.version) || (vuln && clears(osvRanges(vuln, Object.keys(j.osv)), j.version))) continue;
            j.hits.set(id, { id, text, at: [], noted: fix });
          }
          for (const fix of silent) j.hits.set(`${fix} without a number`, { id: `${fix} without a number`, text: '', at: [], noted: fix, silent: true });
        } catch (err) {
          j.unsure = true;
          unchecked.push({ name: `${j.owner} (${j.dep})`, problem: `not checked: its release notes: ${err.message}` });
        }
      }
      for (const { id, fix } of j.known ?? []) if (!j.hits.has(id)) j.hits.set(id, { id, text: '', at: [], ends: [], noted: fix });
      const fixed = j.patched ?? patched(j.owner);
      const before = new Map();
      const kept = [...j.hits.values()].filter(({ id, text }) => {
        if (fixed.has(id) || (j.spec.only && !new RegExp(j.spec.only, 'i').test(text))) return false;
        const entries = accepted.filter((a) => a.package === j.owner && a.component === j.dep && a.advisories.some((name) => namesOf(id).includes(name)));
        const note = (seen, a) => {
          for (const name of namesOf(id)) seen.add(JSON.stringify([keyOf(a), name]));
        };
        const entry = entries.find((a) => a.version === j.version);
        if (entry) {
          note(used, entry);
          taken.add(JSON.stringify([keyOf(entry), id]));
        } else if (entries.length && !j.group) {
          before.set(id, entries.at(-1).version);
          for (const a of entries) note(moved, a);
        }
        return !entry;
      }).filter(({ id, vague }) => {
        if (vague) unchecked.push({ name: `${j.owner} (${j.dep})`, problem: `not checked: whether ${id} is in ${j.version}: ${vague}` });
        return !vague;
      });
      checked++;
      if (!kept.length) continue;
      const found = await Promise.all(kept.map(async ({ id, at, ends, disputed, noted, silent }) => {
        if (noted) return { id, fix: noted, silent, move: j.next.find((v) => compareUpstream(v, noted) >= 0) };
        const ours = j.ours?.patched.has(id) && j.ours.release;
        const move = ours ? undefined : j.next.find((v) => !at.some((still) => still(v)));
        const fix = ours || (move ? firstFix(ends, j.version, move, (v) => at.some((still) => still(v))) : j.later ? null : fallback.get(id) ?? null);
        const vuln = (!fix && /^CVE-/.test(id) && (await net.vuln(id))) || {};
        return { id, fix, move, disputed: disputed && !fix, module: moduleFix(vuln, Object.keys(j.osv)), commit: fixedByCommit(vuln) };
      }));
      found.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
      if (j.group) {
        groups.set(j.group.name, { says: j.group.says, list: [...(groups.get(j.group.name)?.list ?? []), `${j.dep} ${j.version} has ${found.length}`] });
        continue;
      }
      for (const [fixable, part] of Map.groupBy(j.pinned ? found.filter((f) => f.fix && !f.silent) : found, (f) => Boolean(f.fix))) advisories.push({ name: `${j.owner} (${j.dep})`, fixable, problem: `${describe(j.version, part, Boolean(j.later))}${j.perhaps ? ', by its dependency tree; the build may not have it' : j.pinned ? `, in the ${j.via} it installs` : j.via ? `, linked from ${j.via}` : j.sharedBy ? `, and so do the packages that link it: ${j.sharedBy.join(', ')}` : ''}${acceptedBefore(part, before)}` });
    } catch (err) {
      j.unsure = true;
      unchecked.push({ name: `${j.owner} (${j.dep})`, problem: `not checked: ${err.message}` });
    }
  }
  for (const [key, what] of wide) {
    const [source, why] = key.split('\0');
    unchecked.push({ name: source, problem: `not checked: ${why}: ${[...new Set(what)].join(', ')}` });
  }
  for (const [name, { says, list }] of groups) advisories.push({ name, fixable: false, problem: `${says}: known vulnerabilities by version: ${list.sort().join(', ')}` });
  const holes = [...notChecked, ...gaps].map((g) => g.name);
  const looked = (a) => {
    const own = jobs.filter((j) => j.owner === a.package && j.dep === a.component && j.version === a.version);
    if (own.length) return !own.some((j) => j.unsure);
    return !unread.has(a.package) && !holes.some((name) => name === a.package || name === `${a.package} (${a.component})` || (name.startsWith(`${a.package} (`) && /@[^@]+\)$/.test(name)));
  };
  const stale = accepted.filter(looked).flatMap((a) => {
    const gone = a.advisories.filter((id) => ![used, moved].some((seen) => seen.has(JSON.stringify([keyOf(a), id]))));
    return gone.length ? [{ name: `${a.package} (${a.component} ${a.version})`, problem: `${gone.join(', ')} no longer applies; remove it from scripts/accepted-advisories.json` }] : [];
  });
  return { checked, accepted: taken.size, security: advisories.filter((a) => a.fixable).map(strip), unfixed: advisories.filter((a) => !a.fixable).map(strip), stale, unchecked };
}
