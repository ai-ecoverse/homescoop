import { compareUpstream, series } from './advisories.mjs';

const NUMBER = /CVE-\d{4}-\d{4,}|GHSA(?:-[0-9a-z]{4}){3}/gi;
const spell = (id) => (/^cve/i.test(id) ? id.toUpperCase() : `GHSA${id.slice(4).toLowerCase()}`);

export function numbers(raw) {
  const text = raw.replace(/<[^>]*>/g, '');
  const of = (line) => [...new Set((line.match(NUMBER) ?? []).map(spell))];
  const same = new Map(text.split('\n').map((line) => of(line).sort().reverse()).filter(([a, b, more]) => /^GHSA/.test(a) && /^CVE/.test(b) && !more));
  return [...new Set(of(text).map((id) => same.get(id) ?? id))];
}

const RELEASE_SAYS = [
  /(?<!\bnot a )\bsecurity (?:and bug-?fix |bug-?fix )?release\b/i,
  /\bfix(?:es|ed)?(?: to| for| of)?(?: (?!and\b)\w+)? security (?:vulnerabilit(?:y|ies)|issues?|problems?|bugs?|flaws?|holes?)\b/i,
  /(?:^\s*(?:[*-]\s*)?|\b(?:carries|contains|includes|has|brings) (?:\w+ )?)security fix(?:es)?\b/im,
  /\[CPANSec\]/,
];
export const saysSecurity = (text) => RELEASE_SAYS.some((r) => r.test(text));

const around = (text, id) => text.split(/\n\s*\n/).filter((part) => part.toUpperCase().includes(id.toUpperCase())).join('\n') || text;

export function sections(text, heading) {
  const heads = [...text.matchAll(new RegExp(heading, 'gm'))];
  const out = new Map();
  heads.forEach((h, i) => out.set(h[1], (out.get(h[1]) ?? '') + text.slice(h.index, heads[i + 1]?.index)));
  return out;
}

export const repoOf = (url) => /^https:\/\/github\.com\/([^/]+\/[^/#?]+?)(?:\.git)?(?:[/#?]|$)/.exec(url ?? '')?.[1];

const spelling = (v) => v.toLowerCase().replace(/^\D+/, '').replaceAll('_', '.');
export const tagged = (tag, version) => {
  const at = tag.toLowerCase().replaceAll('_', '.');
  const v = spelling(version);
  return at.endsWith(v) && !/[\d.]$/.test(at.slice(0, -v.length));
};

export async function ask(url, { fetcher = fetch, headers = {}, tries = 4, wait = 15000 } = {}) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetcher(url, { headers: { 'user-agent': 'homescoop-renovate-audit', ...headers }, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${res.status}`), { status: res.status });
      return { text: await res.text(), headers: res.headers };
    } catch (err) {
      if (i === tries || err.status === 404) throw err;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

const read = async (url, how) => (await ask(url, how)).text;

export function noteReader({ sources = {}, repos = new Map(), token = process.env.GITHUB_TOKEN, ...how } = {}) {
  const pages = new Map();
  const once = (url, headers) => {
    if (!pages.has(url)) pages.set(url, read(url, { ...how, headers }));
    return pages.get(url);
  };
  const github = async (path) => JSON.parse(await once(`https://api.github.com/repos/${path}`, { accept: 'application/vnd.github+json', ...(token && { authorization: `Bearer ${token}` }) }));

  const released = async (repo, version, later) => {
    const out = new Map();
    for (let page = 1; page <= 10; page++) {
      const list = await github(`${repo}/releases?per_page=100&page=${page}`);
      for (const { tag_name: tag, body } of list) {
        const known = later.find((v) => tagged(tag, v));
        const own = /\d+(?:[._]\d+)*/.exec(tag)?.[0].replaceAll('_', '.');
        out.set(known ?? own ?? tag, body ?? '');
      }
      if (list.length < 100 || (later.every((v) => out.has(v)) && out.has(version))) break;
    }
    return out;
  };

  const committed = async ({ commits: repo, tag }, version, newest) => {
    const at = (v) => encodeURIComponent(tag.replace('{version}', v));
    const all = [];
    for (let page = 1; ; page++) {
      const { commits, total_commits: total } = await github(`${repo}/compare/${at(version)}...${at(newest)}?per_page=100&page=${page}`);
      all.push(...commits.map((c) => c.commit.message));
      if (all.length >= total) return all.join('\n\n\n');
      if (!commits.length) throw new Error(`GitHub gave only ${all.length} of ${total} commits`);
    }
  };

  return async function notes({ dep, version }, newer) {
    const source = sources[dep] ?? {};
    const later = source.only ? newer.filter((v) => new RegExp(source.only).test(v)) : newer;
    if (!later.length || source.none) return { found: [] };
    if (source.unread) return { found: [], problem: 'its release notes are not read' };
    const newest = later.at(-1);
    let by;
    if (source.commits) by = new Map([[newest, await committed(source, version, newest)]]);
    else if (source.affected) by = new Map([[newest, await once(source.affected.replaceAll('{version}', version))]]);
    else if (source.heading) by = sections(await once(source.url.replaceAll('{version}', newest)), source.heading);
    else if (source.url) by = new Map(await Promise.all(later.map(async (v) => [v, await once(source.url.replaceAll('{version}', v))])));
    else if (repos.get(dep)) by = await released(repos.get(dep), version, later);
    else return { found: [], problem: 'nothing names a page with its release notes' };
    const textOf = (v) => [...by].find(([name]) => compareUpstream(name, v) === 0)?.[1].trim();
    const ours = series(version);
    const had = new Set([...by].filter(([v]) => series(v) === ours && compareUpstream(v, version) <= 0).flatMap(([, text]) => numbers(text)));
    const found = new Map();
    const silent = [];
    const parts = (v) => (source.commits ? (textOf(v) ?? '').split('\n\n\n') : [textOf(v) ?? '']);
    for (const v of later) {
      const named = parts(v).flatMap((text) => numbers(text).map((id) => ({ id, text })));
      for (const { id, text } of named) if (!had.has(id) && !found.has(id)) found.set(id, { fix: v, text: around(text, id) });
      if (!named.length && !source.commits && saysSecurity(textOf(v) ?? '')) silent.push(v);
    }
    const missing = source.commits || source.affected ? [] : later.filter((v) => !textOf(v));
    return { found: [...found].map(([id, more]) => ({ id, ...more })), silent, ...(missing.length && { problem: `no release notes for ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}` }) };
  };
}
