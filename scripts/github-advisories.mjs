import { compareUpstream, series } from './advisories.mjs';
import { ask, repoOf } from './release-notes.mjs';

const VERSION = String.raw`(?<![\w.])v?\d+(?:\.\d+)*(?:-\d+(?![.\d]))?(?:-?(?:alpha|beta|rc|pre|dev)[.\d]*)?(?![\w])`;
const BOUND = new RegExp(String.raw`(>=|=>|≥|<=|=<|≤|<|>|=)?\s*(${VERSION})(\s*(?:and|or) (?:older|prior|earlier|below|lower))?`, 'gi');
const LOWER = new Set(['>=', '=>', '≥', '>']);
const UPPER = new Set(['<=', '=<', '≤', '<']);

const bounds = (text) => [...text.replaceAll('`', '').matchAll(BOUND)].map((m) => ({
  op: m[3] ? '<=' : m[1],
  version: m[2].replace(/^v/i, ''),
  at: m.index,
  end: m.index + m[0].length,
}));
const from = ({ op, version }) => (op === '>' ? { after: version } : { from: version });
const to = ({ op, version }) => (op === '<' ? { before: version } : { to: version });

export function ranges(text = '') {
  const list = bounds(text);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const [a, b] = [list[i], list[i + 1]];
    const gap = b && text.replaceAll('`', '').slice(a.end, b.at);
    if (b && LOWER.has(a.op) && UPPER.has(b.op) && !/\|\||;|\bor\b/i.test(gap)) out.push({ ...from(a), ...to(list[++i]) });
    else if (b && UPPER.has(a.op) && LOWER.has(b.op) && /&&|\band\b/i.test(gap)) out.push({ ...to(a), ...from(list[++i]) });
    else if (b && !a.op && !b.op && (/^\s*(?:[-–—]|to|through)\s*$/i.test(gap) || (/^\s*and\s*$/i.test(gap) && /\bbetween\s*$/i.test(text.slice(0, a.at))))) out.push({ from: a.version, to: list[++i].version });
    else if (LOWER.has(a.op)) out.push(from(a));
    else if (UPPER.has(a.op)) out.push(to(a));
    else out.push({ from: a.version, to: a.version });
  }
  return out;
}

const inside = (version, r) => (!r.from || compareUpstream(version, r.from) >= 0) && (!r.after || compareUpstream(version, r.after) > 0) && (!r.before || compareUpstream(version, r.before) < 0) && (!r.to || compareUpstream(version, r.to) <= 0);
const patchedIn = (text) => bounds(text ?? '').filter((b) => !UPPER.has(b.op)).map((b) => b.version).sort(compareUpstream);

export function says({ vulnerable_version_range: range, patched_versions: patched }, version) {
  const fixed = patchedIn(patched);
  if (fixed.length && (compareUpstream(version, fixed.at(-1)) >= 0 || fixed.some((v) => series(v) === series(version) && compareUpstream(version, v) >= 0))) return { affected: false };
  if (/^\s*none\s*$/i.test(range ?? '')) return { affected: false };
  const list = ranges(range ?? '');
  if (!list.length) {
    const fix = fixed.find((v) => compareUpstream(v, version) > 0);
    return fix ? { affected: true, fix } : { unknown: range?.trim() || 'no version' };
  }
  const hit = list.find((r) => inside(version, r));
  return hit ? { affected: true, fix: fixed.find((v) => compareUpstream(v, version) > 0) ?? hit.before ?? null } : { affected: false };
}

const SOURCE = /source|repo|code|github/i;
const REGISTRIES = {
  PyPI: {
    url: (name) => `https://pypi.org/pypi/${name}/json`,
    links({ info }) {
      const urls = Object.entries(info.project_urls ?? {});
      return [...urls.filter(([label]) => SOURCE.test(label)), ...urls].map(([, url]) => url).concat(info.home_page ?? []);
    },
  },
  npm: {
    url: (name) => `https://registry.npmjs.org/${name.replace('/', '%2f')}`,
    links: ({ repository }) => [(repository?.url ?? repository ?? '').replace(/^git\+/, '').replace(/^(?:git|ssh):\/\/(?:git@)?/, 'https://')],
  },
};

const inRegistry = ({ dep, ecosystem }) => `${ecosystem}:${dep}`;

export async function packageRepos(list, known = new Map(), { width = 8, ...how } = {}) {
  const wanted = [...new Map(list.filter((c) => REGISTRIES[c.ecosystem] && !known.has(c.dep)).map((c) => [inRegistry(c), c])).values()];
  const repos = new Map();
  const unchecked = [];
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < wanted.length) {
      const c = wanted[next++];
      const { owner, dep, package: name = dep, ecosystem } = c;
      try {
        const { url, links } = REGISTRIES[ecosystem];
        const repo = links(JSON.parse((await ask(url(name), how)).text)).map((link) => repoOf(link.replace(/^http:/, 'https:'))).find((r) => r && !/^(?:sponsors|orgs)\//.test(r));
        if (repo) repos.set(inRegistry(c), repo);
      } catch (err) {
        if (err.status !== 404) unchecked.push({ name: `${owner} (${dep})`, problem: `not checked: its repository's own advisories: ${err.message}` });
      }
    }
  }));
  return { repos, unchecked };
}

const bare = (name) => name.toLowerCase().replace(/[-_.]+/g, '-');

export function readGithub({ repos = new Map(), named = new Map(), sources, token = process.env.GITHUB_TOKEN, ...how }) {
  const { known: [probe, number], others = {} } = sources.github;
  const lists = new Map();
  const headers = { accept: 'application/vnd.github+json', ...(token && { authorization: `Bearer ${token}` }) };
  const all = async (repo) => {
    const out = [];
    for (let url = `https://api.github.com/repos/${repo}/security-advisories?per_page=100&state=published`; url;) {
      const page = await ask(url, { ...how, headers });
      out.push(...JSON.parse(page.text));
      url = /<([^>]+)>; rel="next"/.exec(page.headers.get('link') ?? '')?.[1];
    }
    return out.filter((a) => a.state === 'published' && !a.withdrawn_at);
  };
  const list = (repo) => {
    const name = repo.toLowerCase();
    if (!lists.has(name)) lists.set(name, all(repo));
    return lists.get(name);
  };
  return {
    of({ dep, ecosystem }) {
      if (others[dep]) return [];
      const all = [repos.get(dep), named.get(inRegistry({ dep, ecosystem })), ...Object.keys(sources.components[dep]?.osv ?? {}).map(repoOf)].filter(Boolean);
      return [...new Map(all.map((repo) => [repo.toLowerCase(), repo])).values()];
    },
    async read(repo, { dep, package: name = dep, ecosystem }) {
      if (!(await list(probe)).some((a) => a.ghsa_id === number)) throw Object.assign(new Error(`it no longer lists ${number} of ${probe}, so it may be blind`), { everything: true });
      const ours = new Set([name, dep.split('/').at(-1), repo.split('/').at(-1)].map(bare));
      return (await list(repo)).flatMap((a) => {
        const named = (v) => !v.package?.name || ours.has(bare(v.package.name));
        const parts = (a.vulnerabilities ?? []).filter((v) => !ecosystem || named(v));
        return parts.length ? [{
          ids: [a.cve_id, a.ghsa_id].filter(Boolean),
          text: `${a.summary ?? ''} ${a.description ?? ''}`,
          ours: parts.every(named),
          says(version) {
            const answers = parts.map((v) => says(v, version));
            return answers.find((s) => s.affected) ?? answers.find((s) => s.unknown) ?? { affected: false };
          },
        }] : [];
      });
    },
  };
}
