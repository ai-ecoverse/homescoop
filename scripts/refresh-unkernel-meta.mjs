#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENGINE = 'unkernel';
const IMAGES = { 'slicc-alpine': 'alpine', 'slicc-debian': 'debian' };
export const RECIPES = [ENGINE, ...Object.keys(IMAGES)];

const FILES = {
  [ENGINE]: ['package/package.json', 'package/README.md', 'cert/meta.json'],
  'slicc-alpine': ['package/package.json', 'package/README.md', 'package/LICENSE'],
  'slicc-debian': ['package/package.json', 'package/README.md', 'package/LICENSE'],
};

export const writes = (name) => FILES[name] || [];

const RETRY = /^\d+$/.test(process.env.HOMESCOOP_FETCH_RETRY || '') ? process.env.HOMESCOOP_FETCH_RETRY : '5';
const SRI = /^(sha256|sha384|sha512)-[A-Za-z0-9+/]+={0,2}$/;
const HEX64 = /^[0-9a-f]{64}$/;

const fail = (m) => {
  throw new Error(m);
};

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const sizeText = (n) => `${n.toLocaleString('en-US')} bytes (${Math.round(n / 1e6)} MB`;

export function replaceToken(text, from, to) {
  if (from === to) return text;
  return text.replace(new RegExp(`(?<![\\w.@/-])${esc(from)}(?![\\w-]|\\.\\w)`, 'g'), () => to);
}

export function inlineJson(value) {
  return `{ ${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;
}

export function replaceJsonBlock(text, value, label) {
  const blocks = [...text.matchAll(/```json\n([\s\S]*?)\n```/g)];
  if (blocks.length !== 1) fail(`${label} has ${blocks.length} json blocks, not the one that shows ${Object.keys(value).join(', ')}`);
  const [whole, body] = blocks[0];
  let old;
  try {
    old = JSON.parse(body);
  } catch {
    fail(`${label}'s json block is not JSON`);
  }
  if (!same(Object.keys(old ?? {}), Object.keys(value))) fail(`${label}'s json block has the keys ${Object.keys(old ?? {}).join(', ')}, not ${Object.keys(value).join(', ')}`);
  const render = body.includes('\n') ? (v) => JSON.stringify(v, null, 2) : inlineJson;
  if (render(old) !== body) fail(`${label}'s json block is not laid out as ${body.includes('\n') ? 'JSON.stringify(v, null, 2)' : '{ "k": v, … } on one line'}`);
  return text.replace(whole, () => `\`\`\`json\n${render(value)}\n\`\`\``);
}

export function replaceSizeLine(text, from, to, label) {
  const re = new RegExp(`The image, ${esc(from.toLocaleString('en-US'))} bytes \\((\\d+) MB`, 'g');
  const hits = [...text.matchAll(re)];
  if (hits.length !== 1) fail(`${label} has ${hits.length} "The image, ${from.toLocaleString('en-US')} bytes (N MB" lines for slicc.rootfs.size ${from}, not one`);
  if (Number(hits[0][1]) !== Math.round(from / 1e6)) fail(`${label} gives ${from.toLocaleString('en-US')} bytes as ${hits[0][1]} MB, not ${Math.round(from / 1e6)}`);
  return text.replace(re, () => `The image, ${sizeText(to)}`);
}

function mapStrings(value, fn) {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]));
  return value;
}

const stringify = (v) => `${JSON.stringify(v, null, 2)}\n`;

function readJson(text, label) {
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    fail(`${label} is not JSON`);
  }
  if (stringify(v) !== text) fail(`${label} is not laid out as JSON.stringify(v, null, 2), so a rewrite would move more than the metadata`);
  return v;
}

function recipeJson(root, name) {
  const r = spawnSync(process.execPath, [join(root, 'scripts/read-recipe.mjs'), name, '--json'], { encoding: 'utf8', cwd: root });
  if (r.status !== 0) fail(`read-recipe.mjs ${name}: ${(r.stderr || '').trim()}`);
  return JSON.parse(r.stdout);
}

function expand(url, version, label) {
  const out = String(url || '').replace(/\{\{\s*version\s*\}\}/g, version);
  if (!/^https:\/\//.test(out) || out.includes('{{')) fail(`${label} ${url} is not an https URL with only {{version}} in it`);
  return out;
}

function download(url, dir, name) {
  const file = join(dir, name);
  const r = spawnSync('curl', ['-fsSL', '--retry', RETRY, '--retry-all-errors', '--retry-delay', '2', '-o', file, url], { encoding: 'utf8' });
  if (r.status !== 0 || !existsSync(file)) fail(`download failed for ${url} (${String(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n').pop()})`);
  return { file, bytes: readFileSync(file) };
}

function upstreamManifest(file, url) {
  const r = spawnSync('tar', ['-xzOf', file, 'package/package.json'], { encoding: 'utf8', maxBuffer: 1 << 24 });
  if (r.status !== 0) fail(`${url} has no package/package.json (${String(r.stderr || '').trim().split('\n').pop()})`);
  try {
    return JSON.parse(r.stdout);
  } catch {
    fail(`${url}'s package/package.json is not JSON`);
  }
}

function checkUpstream(up, ours, version, url) {
  if (up.name !== 'unkernel' || up.version !== version) fail(`${url} is ${up.name}@${up.version}, not unkernel@${version}`);
  if (up.license !== ours.license) fail(`upstream's license is ${up.license}, packages/unkernel/package/package.json says ${ours.license}`);
  const { './distros.json': added, ...exports } = ours.exports || {};
  if (added !== './distros.json') fail('packages/unkernel/package/package.json does not export ./distros.json');
  if (!same(exports, up.exports)) fail(`upstream's exports moved to ${JSON.stringify(up.exports)}; packages/unkernel/package/package.json has ${JSON.stringify(exports)}`);
  if (ours.types !== up.types) fail(`upstream's types is ${up.types}, packages/unkernel/package/package.json says ${ours.types}`);
}

function checkIndex(index, abi) {
  if (!Number.isInteger(index?.abi)) fail(`distros.json's abi is ${JSON.stringify(index?.abi)}, not an integer`);
  if (typeof index.base !== 'string' || !/^base-[0-9a-f]+$/.test(index.base)) fail(`distros.json's base is ${JSON.stringify(index.base)}`);
  if (!Array.isArray(index.distros)) fail('distros.json has no distros list');
  for (const d of index.distros) {
    if (!/^[a-z0-9]+$/.test(d?.name) || d.file !== `${d.name}.erofs` || !HEX64.test(d.sha256)) fail(`distros.json entry ${JSON.stringify(d)}`);
  }
  if (index.abi !== abi) fail(`distros.json's abi moved from ${abi} to ${index.abi}: an ABI change needs slicc-linux's side too, so it is left to a person`);
}

const idVersion = (id, distro) => new RegExp(`^${esc(distro)}-(\\d[\\w.]*)-[0-9a-f]{8,}$`).exec(String(id))?.[1];

function planUnkernelMeta(root, log = console.log) {
  const recipes = Object.fromEntries(RECIPES.map((n) => [n, recipeJson(root, n)]));
  const engine = recipes[ENGINE];
  const version = String(engine.version || '');
  if (!version) fail('packages/unkernel/recipe.yaml has no version');
  for (const name of Object.keys(IMAGES)) {
    const r = recipes[name];
    if (String(r.version) !== version) fail(`${name} is at ${r.version}, unkernel at ${version}: the three recipes move to one release together`);
    if (r.sources?.distros?.url !== engine.sources?.distros?.url || r.sources?.distros?.sha256 !== engine.sources?.distros?.sha256) fail(`${name}'s sources.distros is not unkernel's (url and sha256)`);
  }
  const integrity = String(engine.source?.integrity || '');
  if (!SRI.test(integrity)) fail(`packages/unkernel/recipe.yaml source.integrity is ${integrity ? `"${integrity}"` : 'missing'}`);

  const path = (name, f) => join(root, 'packages', name, f);
  const before = new Map();
  const read = (name, f) => {
    const p = path(name, f);
    if (!existsSync(p)) fail(`packages/${name}/${f} is missing`);
    const text = readFileSync(p, 'utf8');
    before.set(`packages/${name}/${f}`, text);
    return text;
  };
  const ours = readJson(read(ENGINE, 'package/package.json'), 'packages/unkernel/package/package.json');
  const oldSource = /^unkernel@(.+)$/.exec(String(ours.homescoop?.source || ''))?.[1];
  if (!oldSource || !('integrity' in (ours.homescoop || {})) || !ours.slicc?.unkernel) fail('packages/unkernel/package/package.json has no homescoop.source "unkernel@<version>", homescoop.integrity and slicc.unkernel to refresh');
  const oldUnkernel = ours.slicc.unkernel;
  if (!same(Object.keys(oldUnkernel), ['abi', 'base', 'release'])) fail(`slicc.unkernel is ${JSON.stringify(oldUnkernel)}, not { abi, base, release }`);
  const oldRelease = /^v(.+)$/.exec(String(oldUnkernel.release))?.[1];
  if (!oldRelease) fail(`slicc.unkernel.release is ${JSON.stringify(oldUnkernel.release)}, not v<version>`);

  const dir = mkdtempSync(join(tmpdir(), 'unkernel-meta-'));
  const after = new Map();
  try {
    const tgzUrl = expand(engine.source?.url, version, 'unkernel source.url');
    const tgz = download(tgzUrl, dir, 'unkernel.tgz');
    const tgzSha = sha256(tgz.bytes);
    if (tgzSha !== engine.source.sha256) fail(`${tgzUrl} is sha256 ${tgzSha}, the recipe pins ${engine.source.sha256} (run refresh-recipe-sha.mjs unkernel first)`);
    const algo = integrity.split('-')[0];
    const got = `${algo}-${createHash(algo).update(tgz.bytes).digest('base64')}`;
    if (got !== integrity) fail(`${tgzUrl} is ${got}, the recipe's source.integrity is ${integrity} (run refresh-recipe-sha.mjs unkernel first)`);
    checkUpstream(upstreamManifest(tgz.file, tgzUrl), ours, version, tgzUrl);
    log(`   ${tgzUrl}: sha256 and ${algo} integrity are the recipe's pins`);

    const indexUrl = expand(engine.sources?.distros?.url, version, 'unkernel sources.distros.url');
    const json = download(indexUrl, dir, 'distros.json');
    const jsonSha = sha256(json.bytes);
    if (jsonSha !== engine.sources.distros.sha256) fail(`${indexUrl} is sha256 ${jsonSha}, the recipes pin ${engine.sources.distros.sha256} (run refresh-recipe-sha.mjs first)`);
    let index;
    try {
      index = JSON.parse(json.bytes.toString('utf8'));
    } catch {
      fail(`${indexUrl} is not JSON`);
    }
    checkIndex(index, oldUnkernel.abi);
    log(`   ${indexUrl}: abi ${index.abi}, ${index.base}`);

    const unkernel = { abi: index.abi, base: index.base, release: `v${version}` };
    const pkg = structuredClone(ours);
    pkg.homescoop.source = `unkernel@${version}`;
    pkg.homescoop.integrity = integrity;
    pkg.slicc.unkernel = unkernel;
    after.set('packages/unkernel/package/package.json', stringify(pkg));
    const readme = replaceToken(read(ENGINE, 'package/README.md'), `unkernel@${oldSource}`, `unkernel@${version}`);
    after.set('packages/unkernel/package/README.md', replaceJsonBlock(readme, unkernel, 'packages/unkernel/package/README.md'));
    const meta = readJson(read(ENGINE, 'cert/meta.json'), 'packages/unkernel/cert/meta.json');
    const swapMeta = (s) => replaceToken(replaceToken(replaceToken(s, `unkernel@${oldSource}`, `unkernel@${version}`), `v${oldRelease}`, `v${version}`), oldUnkernel.base, index.base);
    after.set('packages/unkernel/cert/meta.json', stringify(mapStrings(meta, swapMeta)));

    for (const [name, distro] of Object.entries(IMAGES)) {
      const label = `packages/${name}/package/package.json`;
      const m = readJson(read(name, 'package/package.json'), label);
      const old = m.slicc?.rootfs;
      const keys = ['distro', 'image', 'abi', 'base', 'id', 'size', 'sha256'];
      if (!old || !same(Object.keys(old), keys) || old.distro !== distro || old.image !== `rootfs/${distro}.erofs`) fail(`${label} slicc.rootfs is ${JSON.stringify(old)}, not { ${keys.join(', ')} } for rootfs/${distro}.erofs`);
      if (old.abi !== oldUnkernel.abi) fail(`${label} slicc.rootfs.abi is ${old.abi}, slicc.unkernel's is ${oldUnkernel.abi}`);
      const oldTag = new RegExp(`^pithings/unkernel@v(.+) ${esc(distro)}\\.erofs$`).exec(String(m.homescoop?.source || ''))?.[1];
      if (!oldTag) fail(`${label} homescoop.source is ${JSON.stringify(m.homescoop?.source)}, not "pithings/unkernel@v<version> ${distro}.erofs"`);
      const entry = index.distros.find((d) => d.name === distro);
      if (!entry || !Number.isInteger(entry.size) || typeof entry.image !== 'string') fail(`distros.json has no ${distro} entry with a size and an image id`);
      const url = expand(recipes[name].source?.url, version, `${name} source.url`);
      const img = download(url, dir, `${distro}.erofs`);
      const sha = sha256(img.bytes);
      rmSync(img.file, { force: true });
      if (sha !== recipes[name].source.sha256) fail(`${url} is sha256 ${sha}, the recipe pins ${recipes[name].source.sha256} (run refresh-recipe-sha.mjs ${name} first)`);
      if (sha !== entry.sha256 || img.bytes.length !== entry.size) fail(`distros.json says ${distro}.erofs is ${entry.size} bytes, sha256 ${entry.sha256}; ${url} is ${img.bytes.length} bytes, sha256 ${sha}`);
      const pinned = join(root, 'packages', name, 'updates.json');
      if (existsSync(pinned)) {
        const base = readJson(readFileSync(pinned, 'utf8'), `packages/${name}/updates.json`).base;
        if (base !== entry.image) fail(`packages/${name}/updates.json updates ${base}, and unkernel ${version} brings ${entry.image}: remove it if the new image has those updates, or pin the updates the new image needs. That is left to a person`);
        log(`   packages/${name}/updates.json updates ${base}, this release's image; ${label} stays`);
        continue;
      }
      const was = idVersion(old.id, distro);
      const now = idVersion(entry.image, distro);
      if (!now) fail(`distros.json's ${distro} image id ${JSON.stringify(entry.image)} is not ${distro}-<version>-<hex>`);
      if (was !== now) fail(`the ${distro} image moved from ${distro} ${was} to ${distro} ${now} (${entry.image}): the package's texts and cert name the distro version, so it is left to a person`);
      log(`   ${url}: ${img.bytes.length} bytes, sha256 ${sha}, ${entry.image}, as distros.json says`);

      const rootfs = { distro, image: `rootfs/${distro}.erofs`, abi: index.abi, base: index.base, id: entry.image, size: entry.size, sha256: sha };
      m.homescoop.source = `pithings/unkernel@v${version} ${distro}.erofs`;
      m.slicc.rootfs = rootfs;
      after.set(label, stringify(m));
      const rl = `packages/${name}/package/README.md`;
      after.set(rl, replaceSizeLine(replaceJsonBlock(read(name, 'package/README.md'), rootfs, rl), old.size, entry.size, rl));
      const ll = `packages/${name}/package/LICENSE`;
      const licence = read(name, 'package/LICENSE').split(`at tag v${oldTag}`).join(`at tag v${version}`);
      if (!licence.includes(`pithings/unkernel at tag v${version}`)) fail(`${ll} names no "pithings/unkernel at tag v<version>"`);
      after.set(ll, licence);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  return { version, changes: new Map([...after].filter(([p, t]) => before.get(p) !== t)) };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length) {
    console.error('usage: refresh-unkernel-meta.mjs');
    process.exit(2);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  let plan;
  try {
    plan = planUnkernelMeta(root);
  } catch (e) {
    console.log(`unkernel-meta: FAIL ${e instanceof Error ? e.message : e}. Nothing was written.`);
    process.exit(1);
  }
  for (const [p, text] of plan.changes) {
    writeFileSync(join(root, p), text);
    console.log(`   wrote ${p}`);
  }
  const n = plan.changes.size;
  console.log(`unkernel-meta: PASS unkernel ${plan.version}: ${n ? `${n} file${n === 1 ? '' : 's'} refreshed` : 'the metadata is current'}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
