import { readFileSync } from 'node:fs';

export const MAP = JSON.parse(readFileSync(new URL('../../../../scripts/homescoop-pydata-map.json', import.meta.url), 'utf8'));
export const PATCH = '0007-wasi-refuse-homescoop-natives.patch';
export const PATCH_URL = new URL(`../../${PATCH}`, import.meta.url);
export const TABLE = 'crates/uv-distribution/src/source/homescoop.rs';

export function message (name, map = MAP) {
  const entry = map.packages[name];
  if (!entry) throw new Error(`wasi-uv: ${name} is not in scripts/homescoop-pydata-map.json`);
  const text = map.messageTemplate.replace(/^error: /, '').replaceAll('{pypi}', name).replaceAll('{npm}', entry.npm);
  const out = entry.catalog === map.catalog.id
    ? text.replaceAll('{catalogHint}', map.catalog.installHint)
    : text.replace(' {catalogHint}, or', '');
  if (/\{\w+\}/.test(out)) throw new Error(`wasi-uv: the map's messageTemplate leaves a placeholder for ${name}: ${out}`);
  return out;
}

export function fileAdded (patch, path) {
  const start = patch.indexOf(`diff --git a/${path} b/${path}\n`);
  if (start < 0) return null;
  const next = patch.indexOf('\ndiff --git ', start + 1);
  const body = patch.slice(start, next < 0 ? undefined : next + 1);
  if (!/^new file mode /m.test(body)) return null;
  return body.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n');
}

export function baked (patch) {
  const rust = fileAdded(patch, TABLE);
  if (rust === null) return null;
  const table = /^const NATIVE: &\[\(&str, &str\)\] = &\[\n([\s\S]*?)\n\];$/m.exec(rust);
  if (!table) return null;
  return [...table[1].matchAll(/\(\s*("(?:[^"\\]|\\.)*"),\s*("(?:[^"\\]|\\.)*"),?\s*\)/g)].map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]);
}

export function driftErrors (patch, map = MAP) {
  const rows = baked(patch ?? '');
  if (rows === null) return [`${PATCH} adds no ${TABLE} with a NATIVE table`];
  const errors = [];
  const want = Object.keys(map.packages);
  const have = rows.map(([name]) => name);
  for (const name of want) if (!have.includes(name)) errors.push(`${PATCH} does not refuse ${name}, which the map lists`);
  for (const name of have) if (!want.includes(name)) errors.push(`${PATCH} refuses ${name}, which the map does not list`);
  for (const [name, text] of rows) {
    if (!want.includes(name)) continue;
    const expected = message(name, map);
    if (text !== expected) errors.push(`${PATCH}'s message for ${name} is not the map's: ${JSON.stringify(text)} != ${JSON.stringify(expected)}`);
  }
  if (new Set(have).size !== have.length) errors.push(`${PATCH} lists a name twice: ${have.join(', ')}`);
  return errors;
}
