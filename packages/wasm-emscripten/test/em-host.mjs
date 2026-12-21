import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { peerTarball } from '../../../scripts/peer-tarball.mjs';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export const sh = (cmd, argv, o = {}) => execFileSync(cmd, argv, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26, ...o }).toString();

export function pack(spec, into) {
  const p = resolve(spec);
  if (statSync(p, { throwIfNoEntry: false })) return p;
  mkdirSync(into, { recursive: true });
  return join(into, sh('npm', ['pack', '--silent', '--pack-destination', into, spec]).trim().split('\n').pop());
}

export function untar(tgz, into) {
  mkdirSync(into, { recursive: true });
  sh('tar', ['xzf', tgz, '-C', into]);
  return join(into, 'package');
}

export function emscriptenTree(dest) {
  const out = sh('bash', [join(root, 'scripts/emscripten-tree.sh'), dest], { stdio: ['ignore', 'pipe', 'inherit'] });
  return Object.fromEntries(out.trim().split('\n').map((l) => l.replace(/^export /, '').split('=')).map(([k, ...v]) => [k, v.join('=').replace(/^'(.*)'$/, '$1')]));
}

export function treeCache(work) {
  return process.env.HOMESCOOP_EM_TREE_CACHE || (existsSync(join(root, '.homescoop-out')) ? join(root, '.homescoop-out', 'em-tree') : join(work, 'tree'));
}

export function cacheSpecFor(pin) {
  const recipe = JSON.parse(readFileSync(join(root, 'packages/emscripten-cache/package/package.json'), 'utf8')).version;
  return pin === recipe ? peerTarball('emscripten-cache') : `@ai-ecoverse/emscripten-cache@${pin}`;
}

export function emHost(spec, work, { tree } = {}) {
  const em = untar(pack(spec, join(work, 'npm')), join(work, 'em'));
  const manifest = JSON.parse(readFileSync(join(em, 'package.json'), 'utf8'));
  const pin = manifest.dependencies?.['@ai-ecoverse/emscripten-cache'];
  assert.match(pin || '', /^\d+\.\d+\.\d+-\d+$/, `${manifest.name}@${manifest.version} does not pin @ai-ecoverse/emscripten-cache exactly`);
  const cacheSpec = cacheSpecFor(pin);
  const cachePkg = untar(pack(cacheSpec, join(work, 'npm')), join(work, 'cache-pkg'));
  sh('chmod', ['-R', 'a-w', cachePkg]);
  const t = tree ?? emscriptenTree(treeCache(work));
  const toolchain = dirname(t.EMSDK_RELEASE_LLVM);
  const treeRoot = dirname(t.EMSCRIPTEN_TREE);
  if (!existsSync(join(em, 'node_modules'))) symlinkSync(join(treeRoot, 'node_modules'), join(em, 'node_modules'));
  const home = join(work, 'home');
  mkdirSync(home, { recursive: true });
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_CACHE_HOME: join(home, '.cache'),
    EM_CACHE: join(home, '.cache/emscripten'),
    EM_PACKAGE_ROOT: em,
    EM_CONFIG: join(em, 'emscripten-config'),
    EM_CACHE_PACKAGE: cachePkg,
    EM_LLVM_PACKAGE: toolchain,
    EM_BINARYEN_PACKAGE: toolchain,
  };
  for (const k of ['SLICC_EMCC_PLAIN', 'SLICC_EM_LIBDIR', 'EMCC_CFLAGS', 'EMMAKEN_JUST_CONFIGURE']) delete env[k];
  const cache = sh('sh', [join(em, 'bin/em-ensure-cache')], { env }).trim();
  assert.equal(cache, env.EM_CACHE, 'em-ensure-cache prints EM_CACHE');
  const run = join(work, 'run');
  mkdirSync(run, { recursive: true });
  const emcc = (argv, o = {}) => spawnSync('python3', [join(em, o.tool ?? 'emcc.py'), ...argv], { cwd: o.cwd ?? run, env: { ...env, ...o.env }, encoding: 'utf8', maxBuffer: 1 << 26 });
  const node = (argv, o = {}) => spawnSync(process.execPath, argv, { cwd: o.cwd ?? run, env: { ...env, ...o.env }, encoding: 'utf8', maxBuffer: 1 << 26 });
  return { em, manifest, pin, cacheSpec, cachePkg, cache, tree: t, toolchain, env, run, emcc, node };
}

export function link(host, what, argv, o = {}) {
  const r = host.emcc(argv, o);
  if (r.status !== 0) {
    const err = new Error(`${what}: emcc ${argv.join(' ')} failed (rc ${r.status}): ${r.stderr.split('\n').filter((l) => /error|duplicate|undefined/i.test(l)).slice(0, 6).join(' | ') || r.stderr.slice(-800)}`);
    err.stderr = r.stderr;
    throw err;
  }
  return r;
}

export function nmGlobals(host, files, { weak = true } = {}) {
  const out = sh(join(host.tree.EMSDK_RELEASE_LLVM, 'llvm-nm'), ['--defined-only', '--extern-only', ...files]);
  const kind = weak ? (k) => /^[A-Z]$/.test(k) : (k) => /^[A-Z]$/.test(k) && k !== 'W' && k !== 'V';
  return [...new Set(out.split('\n').map((l) => l.trim().split(/\s+/)).filter((f) => f.length === 3 && kind(f[1])).map((f) => f[2]))].sort();
}
