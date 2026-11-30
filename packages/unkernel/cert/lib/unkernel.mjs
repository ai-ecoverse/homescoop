// Shared by the certs of wasm-unkernel, slicc-alpine, slicc-debian,
// slicc-box64 and wine64-fs (host-node): the recipes' pinned upstream bytes,
// fetched once by sha256 into node_modules/.cache/homescoop-unkernel; the
// package under test unpacked from its tarball; and an unkernel box booted
// under Node with unkernel's own SDK, in which the specs run programs as the
// distro's user (uid 1000) or root.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const cache = process.env.HOMESCOOP_UNKERNEL_CACHE || join(root, 'node_modules/.cache/homescoop-unkernel');

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The expanded url and sha256 of a recipe's source (or sources.<key>), as recipe-env.mjs gives them. */
export function pin(recipe, key) {
  const out = execFileSync(process.execPath, [join(root, 'scripts/recipe-env.mjs'), recipe, ...(key ? ['--source', key] : [])], { encoding: 'utf8' });
  const env = Object.fromEntries([...out.matchAll(/^export ([A-Z0-9_]+)='((?:[^']|'\\'')*)'$/gm)].map((m) => [m[1], m[2].replace(/'\\''/g, "'")]));
  const prefix = key ? `${key.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_` : '';
  return { url: env[`${prefix}SRC_URL`], sha256: env[`${prefix}SRC_SHA`] };
}

/**
 * A pinned file in the cache, downloaded when it is missing or has other
 * bytes: from url, else from each of mirrors in turn (bytes that match the pin only).
 */
export async function fetchPinned({ url, sha256: want, mirrors = [] }, name = url.split('/').pop()) {
  const file = join(cache, want.slice(0, 16), decodeURIComponent(name));
  if (existsSync(file) && sha256(readFileSync(file)) === want) return file;
  const urls = [url, ...mirrors];
  for (let attempt = 1; ; attempt++) {
    const from = urls[Math.min(attempt - 1, urls.length - 1)];
    try {
      const res = await fetch(from, { signal: AbortSignal.timeout(600000) });
      if (!res.ok) throw new Error(`${res.status} ${from}`);
      const body = Buffer.from(await res.arrayBuffer());
      assert.equal(sha256(body), want, `${from}: sha256`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.part`, body);
      renameSync(`${file}.part`, file);
      return file;
    } catch (err) {
      if (attempt >= urls.length + 2) throw err;
    }
  }
}

/** Unpack the members of a .deb's data.tar into a fresh scratch dir. */
export function debData(deb, label) {
  const dir = scratch(label);
  execFileSync('sh', ['-c', 'ar x "$1" && tar -xf data.tar.* && rm -f data.tar.* control.tar.* debian-binary', 'sh', deb], { cwd: dir });
  return dir;
}

export function scratch(label) {
  return mkdtempSync(join(tmpdir(), `homescoop-${label}-`));
}

/** Unpack an npm tarball into a fresh scratch dir; returns its package/ dir. */
export function unpack(tgz, label) {
  const dir = scratch(label);
  execFileSync('tar', ['-xzf', tgz, '-C', dir]);
  return join(dir, 'package');
}

/** --tarball <file | npm spec>: the package under test, packed as npm would ship it. */
export function tarballArg(argv = process.argv.slice(2)) {
  const at = argv.indexOf('--tarball');
  const arg = at >= 0 ? argv[at + 1] : undefined;
  if (!arg) {
    console.error('usage: check.mjs --tarball <package.tgz | npm spec>');
    process.exit(2);
  }
  const file = resolve(arg);
  if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
  const dir = scratch('npm-pack');
  const name = execFileSync('npm', ['pack', '--silent', '--pack-destination', dir, arg], { encoding: 'utf8' }).trim().split('\n').pop();
  return join(dir, name);
}

/** unkernel's SDK: a given wasm-unkernel package dir, or upstream's npm tarball at packages/unkernel's pin. */
export async function sdk(pkgDir) {
  const dir = pkgDir ?? unpack(await fetchPinned(pin('unkernel')), 'unkernel-sdk');
  return import(pathToFileURL(join(dir, 'dist/node.mjs')).href);
}

export const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

/**
 * Boot a box: createKernel({ distro, disks, mounts }) of the SDK. run(cmd,
 * user) runs `sh -c cmd` on pipes and resolves { stdout, stderr, exitCode }.
 */
export async function boot(api, { distro, disks = [], mounts = {}, log = console.log } = {}) {
  const t0 = Date.now();
  const opened = [];
  for (const d of disks) opened.push(await api.openDisk(d, { readOnly: true }));
  const vm = await api.createKernel({ ...(distro ? { distro } : {}), disks: opened, mounts });
  log(`== booted ${distro ?? 'the base shell'} in ${Date.now() - t0} ms`);
  const run = async (cmd, user = 'root', opts = {}) => {
    const t = Date.now();
    const r = await vm.exec('sh', ['-c', cmd], { user, ...opts });
    log(`$ ${cmd}  [${user}, exit ${r.exitCode}, ${Date.now() - t} ms]`);
    return r;
  };
  return { vm, run, stop: () => vm.stop() };
}

/** Mount a layer disk (/dev/wd<letter>) read-only at mnt and bind its slicc.layer binds over the root. */
export async function mountLayer(run, layer, dev, mnt) {
  const binds = Object.entries(layer.binds ?? {})
    .map(([to, from]) => `if [ -d "${mnt}/${from}" ]; then mkdir -p "${to}"; else mkdir -p "$(dirname "${to}")"; touch "${to}"; fi; mount --bind "${mnt}/${from}" "${to}"`)
    .join(' && ');
  const r = await run(`mkdir -p ${mnt} && mount -t ${layer.format} -o ro ${dev} ${mnt}${binds ? ` && ${binds}` : ''}`);
  assert.equal(r.exitCode, 0, `mount ${layer.image} at ${mnt}: ${r.stderr}`);
}

/**
 * The cert of a root image package (slicc-alpine, slicc-debian): its
 * slicc.rootfs against the image and against wasm-unkernel's slicc.unkernel
 * (packages/unkernel), then the image booted by unkernel's SDK at
 * packages/unkernel's pin, where the base bundle names itself and the
 * distro's own programs run as its user. probe(run) adds the distro's checks.
 */
export async function rootfsCert(distro, probe) {
  const pkg = unpack(tarballArg(), `slicc-${distro}-cert`);
  const manifest = json(join(pkg, 'package.json'));
  const rootfs = manifest.slicc.rootfs;
  console.log(`== ${manifest.name}@${manifest.version}`);
  assert.deepEqual(Object.keys(rootfs), ['distro', 'image', 'abi', 'base', 'id', 'size', 'sha256']);
  assert.equal(rootfs.distro, distro);
  assert.equal(rootfs.image, `rootfs/${distro}.erofs`);
  const engine = json(join(root, 'packages/unkernel/package/package.json')).slicc.unkernel;
  assert.deepEqual({ abi: rootfs.abi, base: rootfs.base }, { abi: engine.abi, base: engine.base }, "slicc.rootfs's abi and base are wasm-unkernel's slicc.unkernel");
  const image = join(pkg, rootfs.image);
  const bytes = readFileSync(image);
  assert.equal(bytes.length, rootfs.size, 'slicc.rootfs.size is the image size');
  assert.equal(sha256(bytes), rootfs.sha256, 'slicc.rootfs.sha256 is the image sha256');
  const index = json(await fetchPinned(pin(`slicc-${distro}`, 'distros')));
  const entry = index.distros.find((d) => d.name === distro);
  assert.deepEqual({ abi: index.abi, base: index.base, id: entry.image, size: entry.size, sha256: entry.sha256 }, { abi: rootfs.abi, base: rootfs.base, id: rootfs.id, size: rootfs.size, sha256: rootfs.sha256 }, "slicc.rootfs is the release's distros.json");
  assert.equal(sha256(bytes), pin(`slicc-${distro}`).sha256, "the image is the recipe's pinned release asset");
  console.log(`== ${rootfs.image}: ${rootfs.id}, abi ${rootfs.abi}, ${rootfs.base}`);

  const { run, stop } = await boot(await sdk(), { distro: image });
  let r = await run('cat /usr/lib/kw-distro /usr/lib/kw-image /usr/lib/kw-base; uname -m; id -u', 'user');
  assert.equal(r.stdout, `${distro}\n${rootfs.id}\n${rootfs.base}\naarch64\n1000\n`, 'the guest names the distro, the image and the base bundle it booted, on aarch64, as uid 1000');
  r = await run('echo written > ~/probe && cat ~/probe && touch /usr/lib/kw-probe 2>/dev/null; echo "usr write $?"', 'user');
  assert.equal(r.stdout, 'written\nusr write 1\n', 'the user writes its home (the overlay) but not /usr');
  await probe(run);
  await stop();
  console.log(`slicc-${distro} cert: PASS`);
}
