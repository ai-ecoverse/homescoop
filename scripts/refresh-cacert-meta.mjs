#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextRevision } from './npm-parity.mjs';

const TLS = 'tls-engine';
const CLI = 'wasix-openssl-cli';
export const RECIPES = [TLS, CLI];
const FILES = {
  [TLS]: ['package/package.json', 'package/README.md'],
  [CLI]: ['package/package.json', 'package/README.md', 'package/SOURCES.md', 'recipe.yaml'],
};

export const writes = (name) => (name === CLI ? ['package/SOURCES.md'] : []);

const fail = (m) => {
  throw new Error(m);
};

function run(root, cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: root, maxBuffer: 1 << 24 });
  if (r.status !== 0) fail(`${args.join(' ')}: ${(r.stderr || '').trim().split('\n')[0]}`);
  return r.stdout;
}

function recipeRoots(root) {
  const [a, b] = RECIPES.map((n) => JSON.parse(run(root, process.execPath, ['scripts/read-recipe.mjs', n, '--json'])).sources?.roots);
  if (a?.version !== b?.version || a?.sha256 !== b?.sha256 || a?.url !== b?.url) fail(`${TLS}'s sources.roots is ${a?.version} (${a?.sha256}), ${CLI}'s ${b?.version} (${b?.sha256}): the two move together`);
  if (!/^\d{4}-\d\d-\d\d$/.test(a?.version) || !/^[0-9a-f]{64}$/.test(a?.sha256)) fail(`sources.roots is ${a?.version} (${a?.sha256}), not a date with a sha256`);
  return { date: a.version, sha256: a.sha256, source: a.url.replaceAll('{{version}}', a.version) };
}

export function planCacertMeta(root, base = process.env.RECIPE_SHA_BASE || 'origin/main') {
  const now = recipeRoots(root);
  const text = new Map(RECIPES.flatMap((n) => FILES[n].map((f) => `packages/${n}/${f}`)).map((p) => [p, readFileSync(join(root, p), 'utf8')]));
  const manifest = (n, from = text) => JSON.parse(from.get(`packages/${n}/package/package.json`));
  const was = manifest(TLS).slicc.tls.roots;
  const cli = manifest(CLI).homescoop.roots;
  if (cli !== `curl cacert-${was.date}.pem`) fail(`${CLI}'s homescoop.roots is ${JSON.stringify(cli)}, ${TLS}'s slicc.tls.roots.date ${was.date}: the two move together`);
  const changes = new Map();
  if (was.date === now.date && was.sha256 === now.sha256) return { date: now.date, changes };
  for (const [p, t] of text) {
    if (!t.includes(`cacert-${was.date}.pem`)) fail(`${p} does not name cacert-${was.date}.pem`);
    changes.set(p, t.replaceAll(`cacert-${was.date}.pem`, `cacert-${now.date}.pem`).replace(`"date": "${was.date}"`, `"date": "${now.date}"`).replaceAll(was.sha256, now.sha256));
  }
  for (const n of RECIPES) {
    const p = `packages/${n}/package/package.json`;
    const { version } = manifest(n);
    if (version !== JSON.parse(run(root, 'git', ['show', `${base}:${p}`])).version) continue;
    const next = nextRevision(version) ?? fail(`${p} is ${version}, not X.Y.Z-N`);
    changes.set(p, changes.get(p).replace(`"version": "${version}"`, `"version": "${next}"`));
  }
  const got = manifest(TLS, changes).slicc.tls.roots;
  for (const k of Object.keys(now)) if (got[k] !== now[k]) fail(`${TLS}'s slicc.tls.roots.${k} would be ${got[k]}, the recipe's is ${now[k]}`);
  return { date: now.date, changes };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const { date, changes } = planCacertMeta(root);
    for (const [p, t] of changes) writeFileSync(join(root, p), t);
    console.log(`cacert-meta: PASS cacert-${date}.pem: ${changes.size ? `${changes.size} files refreshed` : 'the metadata is current'}`);
  } catch (e) {
    console.log(`cacert-meta: FAIL ${e.message}. Nothing was written.`);
    process.exit(1);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
