// The kido packages a cert boots with: this run's host-<recipe>-prN tarball
// of a peer recipe (cert/meta.json "peers"), else the version
// packages/<recipe>/package/package.json names, from npm
// (scripts/peer-tarball.mjs). unpack() extracts a tarball or npm spec into a
// fresh directory and returns its package/.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { peerTarball } from '../../../../scripts/peer-tarball.mjs';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

export function arg(name) {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : null;
}

export function unpack(tgzOrSpec, label = 'pkg') {
  const dir = mkdtempSync(join(tmpdir(), `homescoop-${label}-`));
  let tgz = tgzOrSpec;
  if (!existsSync(tgz)) {
    execFileSync('npm', ['pack', tgzOrSpec, '--silent', '--pack-destination', dir], { stdio: ['ignore', 'ignore', 'inherit'] });
    tgz = join(dir, readdirSync(dir).find((f) => f.endsWith('.tgz')));
  }
  execFileSync('tar', ['-xzf', tgz, '-C', dir]);
  return join(dir, 'package');
}

export function manifestOf(dir) {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
}

export function wasmIn(dir) {
  return join(dir, manifestOf(dir).slicc.kido.wasm);
}

export function assetsIn(dir) {
  return join(dir, manifestOf(dir).slicc.kido.assets);
}

export function peer(recipe) {
  const spec = peerTarball(recipe);
  console.log(`peer ${recipe}: ${spec}`);
  return unpack(spec, recipe);
}
