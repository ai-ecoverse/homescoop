#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { versionPattern } from './refresh-cert-version.mjs';
import { ownerOf } from './refresh-source-meta.mjs';
import { parseRecipe } from './repack-inputs.mjs';
import { buildPins, expandUrl, sourceJobs } from './source-tree.mjs';

const GATE = 'sources-md';
const FILE = /^(.+?)[-_]v?(\d[\w.+-]*?)\.(?:tar\.\w+|tgz|zip|pem|crate)$/;
const VERSION = /(?<![\w.])v?(\d+(?:\.\w+)+(?:-\d+)?|\d{4}-\d\d-\d\d|\d{7})(?![\w-])/g;
const ARCHIVE = /\.(?:tar(?:\.\w+)?|tgz|zip|pem|crate)$/;
const URLS = /https?:\/\/[^\s)>|`]+/g;
const SHORT = /\b[0-9a-f]{7,39}\b/g;
const NOT_LISTED = { 'wasix-openssl-cli': { mpl: 'a licence text' } };

export function sourcesOf(name, recipe, build = '') {
  const top = String(recipe.version ?? '');
  const own = name.replace(/^(?:wasix?|wasm|js|py)-/, '').toLowerCase();
  const list = sourceJobs(recipe).map(({ key, src }) => ({ key: key ?? 'source', url: expandUrl(src, top), sha: String(src.sha256 ?? ''), commit: src.commit, version: String(src.version ?? src.commit ?? top), names: [key ? key.toLowerCase() : own] }));
  for (const { url, sha } of buildPins(build)) if (!list.some((s) => s.sha === sha)) list.push({ key: `build.sh ${url.split('/').at(-1)}`, url, sha, version: '', names: [] });
  const sysroot = /^export HOMESCOOP_WASIX_SYSROOT_VERSION=(\S+)$/m.exec(build)?.[1];
  return [
    ...list.map((s) => {
      const file = s.url.split('/').at(-1);
      const [, stem, version] = FILE.exec(file) ?? [];
      return { ...s, file, version: version ?? s.version, names: [...new Set([...s.names, ...(stem ? [stem.toLowerCase()] : [])])], listed: !NOT_LISTED[name]?.[s.key] };
    }),
    ...(sysroot ? [{ key: 'wasix-sysroot', version: sysroot, names: ['wasix-sysroot'], listed: false }] : []),
  ];
}

const isNamed = (text, s) => [s.sha, s.commit].some((id) => id && text.includes(id)) || (s.url.startsWith('https://registry.npmjs.org/@') && text.includes(`${s.url.slice(27).split('/-/')[0]} ${s.version} `));

function paragraphs(text) {
  const out = [];
  let line = 1;
  for (const part of text.split(/\n(?=\||\n)/)) {
    out.push({ line: line + (part.startsWith('\n') ? 1 : 0), text: part });
    line += part.split('\n').length;
  }
  return out;
}

function wrongVersions(text, sources, top) {
  const out = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(URLS, (url) => ' '.repeat(url.length));
    for (const m of line.matchAll(VERSION)) {
      const version = m[1].replace(ARCHIVE, '');
      const mine = sources.filter((s) => ownerOf(line.slice(0, m.index), s.names, sources.filter((o) => o !== s).flatMap((o) => o.names).filter((n) => !s.names.includes(n))) === 'mine');
      if (mine.length && !mine.some((s) => version === s.version || (s.key === 'source' && version === top))) out.push(`${i + 1}: names ${mine[0].names.at(-1)} ${version}, but the recipe has ${mine[0].version}`);
    }
  });
  return out;
}

export function problems(name, recipe, build, text) {
  const sources = sourcesOf(name, recipe, build);
  const top = String(recipe.version ?? '');
  const out = sources.filter((s) => s.listed && !isNamed(text, s)).map((s) => `names neither the sha256 nor the version of ${s.key} (${s.file})`);
  for (const part of paragraphs(text)) {
    for (const [sha] of part.text.matchAll(/\b[0-9a-f]{64}\b/g)) {
      const s = sources.find((x) => x.sha === sha);
      if (!s) out.push(`${part.line}: sha256 ${sha} is no source's in the recipe`);
      else if (![s.url, s.file].some((id) => part.text.includes(id))) out.push(`${part.line}: has the sha256 of ${s.file}, but doesn't name that file`);
      else if (part.text.startsWith('|')) for (const [url] of part.text.matchAll(URLS)) if (url !== s.url) out.push(`${part.line}: links ${url}, but the recipe fetches ${s.url}`);
    }
  }
  const commits = [...sources.map((s) => s.commit ?? ''), ...(text.match(/\b[0-9a-f]{40}\b/g) ?? [])];
  text.split('\n').forEach((line, i) => {
    for (const [id] of line.matchAll(SHORT)) if (/[a-f]/.test(id) && !commits.some((c) => c.startsWith(id))) out.push(`${i + 1}: names commit ${id}, which is no source's in the recipe`);
  });
  out.push(...wrongVersions(text, sources, top));
  const block = /echo "# Sources"\n([\s\S]*?)\n\} ?> ?"[^"]*SOURCES\.md"/.exec(build)?.[1];
  if (block) out.push(...wrongVersions(block, sources, top).map((p) => `build.sh writes line ${p}`));
  return out;
}

export function rewrite(text, before, after) {
  const unsure = [];
  let out = text;
  for (const now of after) {
    const was = before.find((s) => s.key === now.key) ?? before.find((s) => s.key.startsWith('build.sh ') && now.key.startsWith('build.sh ') && s.names[0] === now.names[0]);
    if (!was || (was.url === now.url && was.sha === now.sha && was.version === now.version)) continue;
    for (const field of ['url', 'file', 'sha', 'commit']) if (was[field] && now[field]) out = out.replaceAll(was[field], now[field]);
    if (was.commit && now.commit) out = out.replace(SHORT, (id) => (was.commit.startsWith(id) ? now.commit.slice(0, id.length) : id));
    if (!was.version || was.version === now.version) continue;
    const others = after.filter((s) => s !== now).flatMap((s) => s.names).filter((n) => !now.names.includes(n));
    out = out.split('\n').map((line, i) => line.replace(versionPattern(was.version), (m, at) => {
      const owner = ownerOf(line.slice(0, at), now.names, others);
      if (!owner) unsure.push(`${i + 1}: can't tell whether ${m} is ${now.key}'s old version`);
      return owner === 'mine' ? now.version : m;
    })).join('\n');
  }
  return { text: out, unsure };
}

function main(names) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const base = process.env.RECIPE_SHA_BASE || 'origin/main';
  const read = (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null);
  const atBase = (path) => {
    const r = spawnSync('git', ['show', `${base}:${path}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 24 });
    return r.status === 0 ? r.stdout : null;
  };
  try {
    if (!names.length) throw new Error('usage: refresh-sources-md.mjs <package>...');
    const writes = [];
    for (const name of names) {
      const dir = `packages/${name}`;
      const file = `${dir}/package/SOURCES.md`;
      const text = read(file);
      if (text === null) continue;
      const [recipe, build] = [parseRecipe(name, read(`${dir}/recipe.yaml`)), read(`${dir}/build.sh`) ?? ''];
      const was = atBase(`${dir}/recipe.yaml`);
      const next = was ? rewrite(text, sourcesOf(name, parseRecipe(name, was), atBase(`${dir}/build.sh`) ?? ''), sourcesOf(name, recipe, build)) : { text, unsure: [] };
      const wrong = [...next.unsure, ...problems(name, recipe, build, next.text)];
      if (wrong.length) throw new Error(wrong.map((w) => `${file}${/^\d/.test(w) ? ':' : ' '}${w}`).join('; '));
      if (next.text !== text) writes.push([file, next.text]);
    }
    for (const [file, text] of writes) {
      writeFileSync(join(root, file), text);
      console.log(`${GATE}: moved ${file}`);
    }
    console.log(`${GATE}: PASS ${writes.length ? `${writes.length} rewritten from recipe.yaml` : 'nothing to rewrite'}`);
  } catch (e) {
    console.log(`${GATE}: FAIL ${e.message}. Nothing was written.`);
    process.exit(1);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
