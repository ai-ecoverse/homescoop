#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOCK = 'packages/wasix-websocat/Cargo.lock';
export const README = 'packages/wasix-websocat/package/README.md';
const ENTRY = /(?<=\nname = "webpki-roots"\nversion = "([^"]+)"\nsource = "[^"]+"\nchecksum = ")[0-9a-f]{64}(?=")/g;
const DATED = /(?<=Mozilla's as of )\d{1,2} [A-Z][a-z]+ \d{4}/g;

const fail = (m) => {
  throw new Error(m);
};

function release(version) {
  const r = spawnSync('curl', ['-fsSL', '--retry', '5', '--retry-all-errors', '--retry-delay', '2', '-A', 'homescoop-renovate-refresh', `https://crates.io/api/v1/crates/webpki-roots/${version}`], { encoding: 'utf8' });
  if (r.status !== 0) fail(`crates.io doesn't answer for webpki-roots ${version}: ${(r.stderr || '').trim()}`);
  return JSON.parse(r.stdout).version;
}

export function planWebpkiRoots(root, look = release) {
  const only = (path, pattern, what) => {
    const text = readFileSync(join(root, path), 'utf8');
    const found = [...text.matchAll(pattern)];
    if (found.length !== 1) fail(`${path} has ${found.length} ${what}, not 1`);
    return { path, text, now: found[0] };
  };
  const lock = only(LOCK, ENTRY, 'webpki-roots with a checksum');
  const readme = only(README, DATED, 'dates of Mozilla\'s list');
  const version = lock.now[1];
  const { num, checksum, created_at: created, yanked } = look(version);
  if (num !== version || !/^[0-9a-f]{64}$/.test(checksum) || !Date.parse(created)) fail(`crates.io answers ${num} (${checksum}, ${created}) for webpki-roots ${version}`);
  if (yanked) fail(`webpki-roots ${version} is yanked`);
  const date = new Date(created).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const changes = new Map();
  for (const [{ path, text, now }, value] of [[lock, checksum], [readme, date]]) if (now[0] !== value) changes.set(path, text.replace(now[0], value));
  return { version, date, changes };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const { version, date, changes } = planWebpkiRoots(root);
    for (const [path, text] of changes) writeFileSync(join(root, path), text);
    console.log(`webpki-roots: PASS ${version} of ${date}: ${changes.size ? `wrote ${[...changes.keys()].join(' and ')}` : 'nothing to change'}`);
  } catch (e) {
    console.log(`webpki-roots: FAIL ${e.message}. Nothing was written.`);
    process.exit(1);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
