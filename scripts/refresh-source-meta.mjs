#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadExceptions, planCertVersion, recipeVersion, versionPattern } from './refresh-cert-version.mjs';
import { nextManifest } from './refresh-go-meta.mjs';
import { pinsIn } from './renovate-audit.mjs';

const GATE = 'source-meta';
const PINNED = ['recipe.yaml', 'build.sh'];
const TEXTS = [...PINNED, 'README.md', 'package/README.md', 'package/package.json'];
const ELSEWHERE = new Set(['curl-cacert']);
const ALIASES = {
  freetype: ['freetype2'],
  libxml2: ['libxml'],
  libyaml: ['yaml'],
  'llvm-project': ['llvm', 'clang'],
  mbedtls: ['mbed tls'],
  ncurses: ['tinfo'],
  'sqlite-amalgamation': ['sqlite', 'sqlite3'],
  'userspace-rcu': ['urcu', 'liburcu'],
};
const GAP = /^(?:(?!\. |;)[^\d\n]){0,45}$/;
const HISTORY = /\b(?:native(?:ly)?|since|until|before|after|up to|as of|fixed in|(?:older|newer|earlier|later) than)\b[^'"`;:,()]*$/i;
const RELEASED = /^\s+\(?\d{4}-\d\d-\d\d/;

const aliasesOf = (depName) => {
  const last = depName.split('/').at(-1).replace(/\.git$/, '').toLowerCase();
  return [last, ...(ALIASES[last] ?? [])];
};

const amalgamation = (v) => /^(\d)(\d\d)(\d\d)00$/.exec(v)?.slice(1).map(Number).join('.');

const spellings = ({ depName, was, now }) => [[was, now], ...(depName === 'sqlite-amalgamation' && amalgamation(was) && amalgamation(now) ? [[amalgamation(was), amalgamation(now)]] : [])];

export function movedSources(config, name, before, after) {
  const group = (texts) => {
    const out = new Map();
    for (const [file, text] of Object.entries(texts)) {
      for (const { depName, depType, currentValue } of text ? pinsIn(config, `packages/${name}/${file}`, text) : []) {
        if (!['bundled-source', undefined].includes(depType) || ELSEWHERE.has(depName)) continue;
        const key = `${file} ${depName}`;
        out.set(key, [...(out.get(key) ?? []), { depName, currentValue }]);
      }
    }
    return out;
  };
  const [old, tops] = [group(before), [before, after].map((t) => recipeVersion(t['recipe.yaml'] ?? ''))];
  const moved = new Map();
  for (const [key, list] of group(after)) {
    const was = old.get(key);
    if (was?.length !== list.length) continue;
    list.forEach(({ depName, currentValue: now }, i) => {
      const from = was[i].currentValue;
      if (from !== now && !(from === tops[0] && now === tops[1])) moved.set(`${depName} ${from} ${now}`, { depName, was: from, now });
    });
  }
  return [...moved.values()];
}

export function ownerOf(before, mine, others) {
  const text = before.toLowerCase();
  let best = null;
  for (const [list, owner] of [[others, 'other'], [mine, 'mine']]) {
    for (const alias of list) {
      for (let at = text.lastIndexOf(alias); at >= 0; at = at ? text.lastIndexOf(alias, at - 1) : -1) {
        const end = at + alias.length;
        if (/[a-z0-9]/.test(text[at - 1] ?? '') || /[a-z]/.test(text[end] ?? '')) continue;
        if (!best || end > best.end || (end === best.end && at <= best.at)) best = { at, end, owner };
        break;
      }
    }
  }
  return best && GAP.test(before.slice(best.end)) ? best.owner : null;
}

function textReason(root, dir, file, line, at, version, before, names) {
  const after = line.slice(at + version.length);
  const token = /[\w.@+/-]*$/.exec(line.slice(0, at))[0] + version + /^[\w.@+/-]*/.exec(after)[0];
  if (PINNED.includes(file) && /(?:^|\s)#/.test(line.slice(0, at))) return 'comment';
  if (/\.patch$/.test(token) || (token !== version && existsSync(join(root, dir, token)))) return 'file name';
  const owner = ownerOf(before, names.mine, names.others);
  if (owner === 'other') return 'another source';
  return !owner || HISTORY.test(before) || after.startsWith("'s") || RELEASED.test(after) ? 'ambiguous' : null;
}

function planText(root, dir, file, source, [from, to], names, exceptions) {
  const rows = [];
  const lines = source.split('\n');
  const wraps = file.endsWith('.md') || file === 'recipe.yaml';
  const out = lines.map((line, i) => {
    if (file === 'recipe.yaml' && /^\s*version:/.test(line)) return line;
    return line.replace(versionPattern(from), (m, at) => {
      const before = `${wraps && i ? `${lines[i - 1].trim()} ` : ''}${line.slice(0, at)}`;
      const why = exceptions.some((e) => e.file === file && line.includes(e.text)) ? 'exception' : textReason(root, dir, file, line, at, m, before, names);
      rows.push({ file: `${dir}/${file}`, line: i + 1, source: line, at, why });
      return why ? m : to;
    });
  });
  return { rows, text: out.join('\n') };
}

const moveOf = (m) => (m.was ? `${m.depName} ${m.was} → ${m.now}` : `${m.depName} changed`);

export function planSourceMeta(root, name, base = process.env.RECIPE_SHA_BASE || 'origin/main') {
  const dir = `packages/${name}`;
  const atBase = (path) => {
    const r = spawnSync('git', ['show', `${base}:${path}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 24 });
    return r.status === 0 ? r.stdout : null;
  };
  const here = (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null);
  const config = JSON.parse(readFileSync(join(root, 'renovate.json'), 'utf8'));
  const [before, after] = [atBase, here].map((read) => Object.fromEntries(PINNED.map((f) => [f, read(`${dir}/${f}`)])));
  const moved = before['recipe.yaml'] ? movedSources(config, name, before, after) : [];
  const [rows, changes] = [[], new Map()];
  const lock = [atBase, here].map((read) => read(`${dir}/Cargo.lock`));
  if (lock[0] && lock[1] && lock[0] !== lock[1]) moved.push({ depName: 'Cargo.lock' });
  if (!moved.length) return { moved, rows, changes };
  const from = /^repack:\s*\n(?:\s.*\n)*?\s+from:\s*"?([^"\n]+)/m.exec(after['recipe.yaml'])?.[1];
  if (from) throw new Error(`${name}: ${moved.map(moveOf).join(', ')}, but repack: reuses the bytes of ${from}. Drop repack: so it rebuilds`);
  const read = (path) => changes.get(path) ?? here(path);
  const known = PINNED.flatMap((f) => (after[f] ? pinsIn(config, `${dir}/${f}`, after[f]) : [])).flatMap((p) => aliasesOf(p.depName));
  const exceptions = loadExceptions(root)[name] ?? [];
  for (const source of moved.filter((m) => m.was)) {
    const mine = aliasesOf(source.depName);
    const names = { mine, others: [...new Set([...known, name.replace(/^(?:wasix?|wasm|js|py)-/, '')])].filter((n) => !mine.includes(n)) };
    for (const pair of spellings(source)) {
      for (const file of TEXTS.filter((f) => read(`${dir}/${f}`) !== null)) {
        const text = read(`${dir}/${file}`);
        const plan = planText(root, dir, file, text, pair, names, exceptions);
        rows.push(...plan.rows);
        if (plan.text !== text) changes.set(`${dir}/${file}`, plan.text);
      }
      const own = (line, at, m) => {
        const owner = ownerOf(line.slice(0, at), names.mine, names.others);
        if (owner === 'other') return 'another source';
        return !owner || RELEASED.test(line.slice(at + m.length)) ? 'ambiguous' : null;
      };
      const plan = planCertVersion(root, name, ...pair, exceptions, { tool: mine[0], own, read });
      rows.push(...plan.rows);
      for (const [file, text] of plan.changes) changes.set(file, text);
    }
  }
  const manifest = nextManifest(name, after['recipe.yaml'], before['recipe.yaml'], read, atBase);
  if (manifest) changes.set(...manifest);
  return { moved, rows, changes };
}

const excerpt = ({ source, at }) => source.slice(Math.max(0, at - 60), at + 60).trim();

function main(names) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    if (!names.length) throw new Error('usage: refresh-source-meta.mjs <package>...');
    const plans = names.map((name) => ({ name, ...planSourceMeta(root, name) }));
    const unsure = plans.flatMap((p) => p.rows).filter((r) => r.why === 'ambiguous');
    for (const r of unsure) console.log(`${GATE}: AMBIGUOUS ${r.file}:${r.line}: ${excerpt(r)}`);
    if (unsure.length) throw new Error(`${unsure.map((r) => `${r.file}:${r.line}`).join(', ')}: can't tell whether this version is the moved source's, or whether it should move`);
    for (const { name, moved, rows, changes } of plans) {
      for (const [file, text] of changes) {
        writeFileSync(join(root, file), text);
        console.log(`${GATE}: moved ${file}`);
      }
      const left = rows.filter((r) => r.why && r.why !== 'another source');
      for (const r of left) console.log(`${GATE}: left ${r.file}:${r.line} (${r.why}): ${excerpt(r)}`);
      const what = moved.map(moveOf).join(', ');
      console.log(`${GATE}: PASS ${name}: ${moved.length ? `${what}${left.length ? `; left for a person to read: ${left.map((r) => `${r.file.slice(`packages/${name}/`.length)}:${r.line}`).join(', ')}` : ''}` : 'no bundled source moved'}`);
    }
  } catch (e) {
    console.log(`${GATE}: FAIL ${e.message}. Nothing was written.`);
    process.exit(1);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
