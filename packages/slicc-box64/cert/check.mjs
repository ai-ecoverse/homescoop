// slicc-box64's cert (host-node): the layer in the tarball, mounted the way
// slicc-linux mounts it, in slicc-debian's image booted by unkernel's SDK
// (both at their recipes' pins), runs x86-64 Linux programs.
//
//   node packages/slicc-box64/cert/check.mjs --tarball <package.tgz | npm spec>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { boot, debData, fetchPinned, json, mountLayer, pin, root, sdk, sha256, tarballArg, unpack } from '../../unkernel/cert/lib/unkernel.mjs';

// x86-64 programs to run, from Debian 13's amd64 archive, dynamically
// linked against glibc (PT_INTERP /lib64/ld-linux-x86-64.so.2): GNU hello,
// and coreutils' true, false, tr and seq, which need nothing but libc.
export const HELLO = {
  url: 'https://deb.debian.org/debian/pool/main/h/hello/hello_2.10-5_amd64.deb',
  sha256: '4536aabbb75ec21ffe161099ee4b97274945770bdb0682e25ec322421211ca5e',
  mirrors: ['https://snapshot.debian.org/file/93e819b89d08e2b5d49473090f948d471bbdb062'],
};
export const COREUTILS = {
  url: 'https://deb.debian.org/debian/pool/main/c/coreutils/coreutils_9.7-3_amd64.deb',
  sha256: '1299ab6f9389a288eb2f5f3dd222c26cc777b9a2d5ecb6ee4cbd340cebcdada2',
  mirrors: ['https://snapshot.debian.org/file/b030cfa538f5265585eb5d8a08af1cc65d855dab'],
};

export const GROFF = {
  url: 'https://deb.debian.org/debian/pool/main/g/groff/groff-base_1.23.0-9_amd64.deb',
  sha256: 'cb13bd856be0837d683377d618f2c0cc9b56b4abb2a821aafe33baf2b8ac215c',
  mirrors: ['https://snapshot.debian.org/file/9a82002970d520964b316c33be2644f04b2039e9'],
};
export const WINE = {
  url: 'https://registry.npmjs.org/@ai-ecoverse/wine64-fs/-/wine64-fs-10.0.0-1.tgz',
  sha256: 'ac5344c25cfefd78b5b4387de1b4be9b490f8bf8f1dcf1173612ea3fb858b0bd',
};
const GLIBC = /^ {2}libc6_amd64:\n {4}version: "([^"]+)"$/m.exec(readFileSync(join(root, 'packages/slicc-box64/recipe.yaml'), 'utf8'))[1];
const LIBC6 = ['BrokenLocale.so.1', 'anl.so.1', 'c.so.6', 'c_malloc_debug.so.0', 'dl.so.2', 'm.so.6', 'memusage.so', 'mvec.so.1', 'nsl.so.1', 'nss_compat.so.2', 'nss_dns.so.2', 'nss_files.so.2', 'nss_hesiod.so.2', 'pcprofile.so', 'pthread.so.0', 'resolv.so.2', 'rt.so.1', 'thread_db.so.1', 'util.so.1'].map((n) => `lib${n}`);

const pkg = unpack(tarballArg(), 'slicc-box64-cert');
const manifest = json(join(pkg, 'package.json'));
const layer = manifest.slicc.layer;
console.log(`== ${manifest.name}@${manifest.version}`);
assert.deepEqual(Object.keys(layer).sort(), ['binds', 'format', 'id', 'image', 'rootfs', 'sha256', 'size', 'unpacked']);
assert.equal(layer.id, 'box64');
assert.equal(layer.format, 'erofs');
assert.equal(layer.rootfs, 'debian');
const image = join(pkg, layer.image);
const bytes = readFileSync(image);
assert.equal(bytes.length, layer.size, 'slicc.layer.size is the image size');
assert.equal(sha256(bytes), layer.sha256, 'slicc.layer.sha256 is the image sha256');
assert.equal(bytes.readUInt32LE(1024), 0xe0f5e1e2, 'the image is erofs (superblock magic at 1024)');
assert.equal(bytes[1024 + 12], 12, 'the image has 4 KiB blocks (blkszbits 12), which the guest kernel mounts');
console.log(`== layer ${layer.image}: ${layer.size} bytes, ${layer.unpacked} bytes of files, erofs with 4 KiB blocks`);

const x86 = debData(await fetchPinned(HELLO), 'x86-64-programs');
execFileSync('sh', ['-c', 'ar x "$1" && tar -xf data.tar.* ./usr/bin/true ./usr/bin/false ./usr/bin/tr ./usr/bin/seq && rm -f data.tar.* control.tar.* debian-binary', 'sh', await fetchPinned(COREUTILS)], { cwd: x86 });
execFileSync('sh', ['-c', 'ar x "$1" && tar -xf data.tar.* ./usr/bin/troff && rm -f data.tar.* control.tar.* debian-binary', 'sh', await fetchPinned(GROFF)], { cwd: x86 });
for (const b of ['hello', 'true', 'false', 'tr', 'seq', 'troff']) assert.ok(statSync(join(x86, 'usr/bin', b)).size > 0, b);

const wine = unpack(await fetchPinned(WINE), 'slicc-box64-wine');
const wineLayer = json(join(wine, 'package.json')).slicc.layer;
const wineImage = join(wine, wineLayer.image);

const api = await sdk();
const debian = await fetchPinned(pin('slicc-debian'));
const { run, stop } = await boot(api, { distro: debian, disks: [image, wineImage], mounts: { '/mnt/x86': api.nodeFs(join(x86, 'usr/bin')) } });

let r = await run('/mnt/x86/hello; echo "exit $?"', 'user');
assert.match(r.stdout + r.stderr, /Exec format error|exit 126|cannot execute/, 'without box64 the guest kernel cannot run an x86-64 ELF (in-spec negative)');
r = await run('command -v box64 || echo none', 'user');
assert.equal(r.stdout.trim(), 'none', 'slicc-debian has no box64 of its own');

await mountLayer(run, layer, '/dev/wdb', '/opt/slicc/layers/box64');
r = await run('ls -l /usr/bin/box64 && ls /usr/x86_64-linux-gnu/lib/libc.so.6 /usr/x86_64-linux-gnu/lib64/ld-linux-x86-64.so.2 /usr/x86_64-linux-gnu/lib/libstdc++.so.6 /usr/x86_64-linux-gnu/lib/libgcc_s.so.1 /etc/box64.box64rc', 'user');
assert.equal(r.exitCode, 0, `the binds are there: ${r.stderr}`);
assert.match(r.stdout, /^-rwxr-xr-x 1 root root /m, 'usr/bin/box64 is root-owned and 0755');

const LIB = '/usr/x86_64-linux-gnu/lib';
r = await run(`grep -a -o 'GNU C Library (Debian GLIBC [^)]*)' ${LIB}/libc.so.6; readlink ${LIB}64/ld-linux-x86-64.so.2; ls ${LIB}`, 'user');
const [glibc, loader, ...libs] = r.stdout.trim().split('\n');
assert.equal(glibc, `GNU C Library (Debian GLIBC ${GLIBC})`, "the layer's x86-64 glibc is the recipe's");
assert.equal(loader, '../lib/ld-linux-x86-64.so.2');
assert.deepEqual(libs.sort(), [...LIBC6, 'ld-linux-x86-64.so.2', 'libgcc_s.so.1', 'libstdc++.so.6', 'libstdc++.so.6.0.33'].sort(), 'the x86-64 libraries of the layer');

const env = 'BOX64_LOG=0 BOX64_NOBANNER=1';
r = await run(`${env} box64 --version`, 'user');
assert.equal(r.exitCode, 0, r.stderr);
assert.match(r.stdout + r.stderr, /Box64 with Dynarec v0\.3\.4/, 'box64 --version: 0.3.4');

r = await run(`${env} box64 /mnt/x86/hello; echo "exit $?"`, 'user');
assert.match(r.stdout, /^Hello, world!\nexit 0$/m, `box64 runs x86-64 hello: ${r.stdout}${r.stderr}`);
r = await run(`${env} box64 /mnt/x86/hello -g 'hi from x86-64'`, 'user');
assert.equal(r.stdout, 'hi from x86-64\n', 'argv reaches the x86-64 program');
r = await run(`${env} box64 /mnt/x86/true; echo "true $?"; ${env} box64 /mnt/x86/false; echo "false $?"`, 'user');
assert.equal(r.stdout, 'true 0\nfalse 1\n', `the x86-64 program's exit status comes back: ${r.stdout}${r.stderr}`);
r = await run(`echo piped | ${env} box64 /mnt/x86/tr a-z A-Z && ${env} box64 /mnt/x86/seq 3 | ${env} box64 /mnt/x86/tr '\\n' +`, 'user');
assert.equal(r.stdout, 'PIPED\n1+2+3+', `stdin and stdout are pipes between x86-64 programs: ${r.stdout}${r.stderr}`);

r = await run(`BOX64_LOG=1 BOX64_NOBANNER=1 box64 /mnt/x86/troff --version`, 'user');
assert.equal(r.exitCode, 0, r.stderr);
assert.match(r.stdout, /^GNU troff \(groff\) version 1\.23\.0$/m, `an x86-64 C++ program runs: ${r.stdout}${r.stderr}`);
for (const lib of ['libstdc++.so.6', 'libgcc_s.so.1']) assert.ok((r.stdout + r.stderr).includes(`Using emulated ${LIB}/${lib}`), `it runs on the layer's ${lib}`);

const W = '/opt/slicc/layers/wine64';
await mountLayer(run, wineLayer, '/dev/wdc', W);
r = await run('mkdir -p /var/lib/wine64/prefix-user && chown user: /var/lib/wine64/prefix-user && mount -t tmpfs -o mode=1777 tmpfs /tmp');
assert.equal(r.exitCode, 0, r.stderr);
const wineEnv = `WINEDEBUG=-all WINEDLLOVERRIDES='mscoree,mshtml=;winemenubuilder.exe=d' ${env} WINEPREFIX=/var/lib/wine64/prefix-user`;
r = await run(`${wineEnv} box64 ${W}/bin/wine wineboot -i; echo "wineboot $?"`, 'user', { timeout: 900000 });
assert.match(r.stdout, /wineboot 0$/m, `wineboot -i makes the prefix: ${r.stdout}${r.stderr}`);
r = await run(`echo piped | ${wineEnv} box64 ${W}/bin/wine cmd /c 'findstr pip & ver & exit /b 7'; echo "exit $?"`, 'user', { timeout: 600000 });
assert.match(r.stdout, /piped[\s\S]*Microsoft Windows 10\.0[\s\S]*exit 7$/m, `64-bit Wine runs on this layer: ${r.stdout}${r.stderr}`);

await stop();
console.log('slicc-box64 cert: PASS');
process.exit(0);
