#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextRevision } from './npm-parity.mjs';

const TEXTS = ['recipe.yaml', 'package/README.md', 'cert/notices.mjs', 'cert/meta.json'];

const field = (text, name) => new RegExp(`^${name}: "([^"]+)"`, 'm').exec(text)?.[1];
const goOf = (text) => /^ {2}go: "([^"]+)"/m.exec(text)?.[1];

export function renameGo(text, was, now) {
  return text.replace(new RegExp(`(\\bgo ?)${was.replaceAll('.', '\\.')}(?![\\d]|\\.\\d)`, 'gi'), `$1${now}`);
}

export function nextManifest(name, recipe, before, read, atBase) {
  if (field(recipe, 'version') !== field(before, 'version')) return null;
  const manifest = `packages/${name}/package/package.json`;
  const text = read(manifest);
  const { version } = JSON.parse(text);
  if (version !== JSON.parse(atBase(manifest) ?? '{}').version) return null;
  const next = nextRevision(version);
  if (!next) throw new Error(`${manifest} is ${version}, not X.Y.Z-N`);
  return [manifest, text.replace(`"version": "${version}"`, `"version": "${next}"`)];
}

export function planGoMeta(root, names, base = process.env.RECIPE_SHA_BASE || 'origin/main') {
  const atBase = (path) => {
    const r = spawnSync('git', ['show', `${base}:${path}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 24 });
    return r.status === 0 ? r.stdout : null;
  };
  const changes = new Map();
  const moved = [];
  for (const name of names) {
    const dir = `packages/${name}`;
    const recipe = readFileSync(join(root, dir, 'recipe.yaml'), 'utf8');
    const before = atBase(`${dir}/recipe.yaml`);
    const [was, now] = [before && goOf(before), goOf(recipe)];
    if (!was || !now || was === now) continue;
    moved.push(`${name} ${was} → ${now}`);
    for (const file of TEXTS.map((f) => `${dir}/${f}`).filter((f) => existsSync(join(root, f)))) {
      const text = readFileSync(join(root, file), 'utf8');
      const next = renameGo(text, was, now);
      if (next !== text) changes.set(file, next);
    }
    const manifest = nextManifest(name, recipe, before, (path) => readFileSync(join(root, path), 'utf8'), atBase);
    if (manifest) changes.set(...manifest);
  }
  return { moved, changes };
}

function main(names) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    if (!names.length) throw new Error('usage: refresh-go-meta.mjs <package>...');
    const { moved, changes } = planGoMeta(root, names);
    for (const [file, text] of changes) {
      writeFileSync(join(root, file), text);
      console.log(`go-meta: moved ${file}`);
    }
    console.log(`go-meta: PASS ${moved.length ? moved.join(', ') : 'no Go version moved'}`);
  } catch (e) {
    console.log(`go-meta: FAIL ${e.message}. Nothing was written.`);
    process.exit(1);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
