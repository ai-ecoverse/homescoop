// wine64-fs's cert (host-node): the layer in the tarball, mounted the way
// slicc-windows mounts it, with slicc-box64's layer, in slicc-debian's image
// booted by unkernel's SDK, runs 64-bit Windows programs (PE32+) with box64.
// box64 comes from slicc-box64's pinned .debs, unpacked in the guest
// with glibc at the layer's paths, so this cert needs no unpublished tarball.
//
//   node packages/wine64-fs/cert/check.mjs --tarball <package.tgz | npm spec>
import assert from 'node:assert/strict';
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { boot, fetchPinned, json, mountLayer, pin, scratch, sdk, sha256, tarballArg, unpack } from '../../unkernel/cert/lib/unkernel.mjs';

const pkg = unpack(tarballArg(), 'wine64-fs-cert');
const manifest = json(join(pkg, 'package.json'));
const layer = manifest.slicc.layer;
console.log(`== ${manifest.name}@${manifest.version}`);
assert.deepEqual(Object.keys(layer).sort(), ['binds', 'format', 'id', 'image', 'requires', 'rootfs', 'sha256', 'size', 'unpacked']);
assert.equal(layer.id, 'wine64');
assert.equal(layer.format, 'erofs');
assert.equal(layer.rootfs, 'debian');
assert.deepEqual(layer.requires, ['box64']);
assert.deepEqual(layer.binds, {});
const image = join(pkg, layer.image);
const bytes = readFileSync(image);
assert.equal(bytes.length, layer.size, 'slicc.layer.size is the image size');
assert.equal(sha256(bytes), layer.sha256, 'slicc.layer.sha256 is the image sha256');
assert.equal(bytes.readUInt32LE(1024), 0xe0f5e1e2, 'the image is erofs (superblock magic at 1024)');
assert.equal(bytes[1024 + 12], 12, 'the image has 4 KiB blocks (blkszbits 12), which the guest kernel mounts');
console.log(`== layer ${layer.image}: ${layer.size} bytes, ${layer.unpacked} bytes of files`);

const debs = scratch('wine64-fs-debs');
copyFileSync(await fetchPinned(pin('slicc-box64')), join(debs, 'box64.deb'));
for (const key of ['libc6_amd64', 'libgcc_s1_amd64_cross', 'libstdcxx6_amd64_cross', 'gcc_14_cross_base']) {
  copyFileSync(await fetchPinned(pin('slicc-box64', key)), join(debs, `${key}.deb`));
}

const api = await sdk();
const debian = await fetchPinned(pin('slicc-debian'));
const { run, stop } = await boot(api, { distro: debian, disks: [image], mounts: { '/mnt/debs': api.nodeFs(debs) } });
const W = '/opt/slicc/layers/wine64';
const env = `WINEDEBUG=-all WINEDLLOVERRIDES='mscoree,mshtml=;winemenubuilder.exe=d' BOX64_LOG=0 BOX64_NOBANNER=1 WINEPREFIX=/var/lib/wine64/prefix-user`;

let r = await run('set -e; L=/usr/x86_64-linux-gnu; mkdir -p /tmp/libc6 $L/lib $L/lib64; dpkg-deb -x /mnt/debs/libc6_amd64.deb /tmp/libc6; cp /tmp/libc6/usr/lib/x86_64-linux-gnu/*.so* $L/lib/; ln -s ../lib/ld-linux-x86-64.so.2 $L/lib64/; for d in box64 libgcc_s1_amd64_cross libstdcxx6_amd64_cross gcc_14_cross_base; do dpkg-deb -x /mnt/debs/$d.deb /tmp/$d; cp -a /tmp/$d/. /; done; mkdir -p /var/lib/wine64/prefix-user && chown user: /var/lib/wine64/prefix-user && mount -t tmpfs -o mode=1777 tmpfs /tmp');
assert.equal(r.exitCode, 0, `box64 from slicc-box64's debs, the user's prefix directory (Wine refuses one its user doesn't own), and a tmpfs /tmp for wineserver's socket: ${r.stderr}`);
await mountLayer(run, layer, '/dev/wdb', W);
r = await run(`ls -l ${W}/bin/wine ${W}/lib/wine/x86_64-windows/cmd.exe; ls ${W}/lib/wine`, 'user');
assert.equal(r.exitCode, 0, r.stderr);
assert.equal(r.stdout.split('\n').filter((l) => l && !l.startsWith('-')).join(' '), 'x86_64-unix x86_64-windows', 'no i386 parts in the layer');

r = await run(`${env} box64 ${W}/bin/wine --version`, 'user');
assert.equal(r.exitCode, 0, r.stderr);
assert.equal(r.stdout.trim(), 'wine-10.0', 'wine --version under box64');

r = await run(`${env} box64 ${W}/bin/wine wineboot -i; echo "wineboot $?"`, 'user', { timeout: 900000 });
assert.match(r.stdout, /wineboot 0$/m, `wineboot -i makes the prefix: ${r.stdout}${r.stderr}`);
r = await run(`${env} box64 ${W}/bin/wine cmd /c 'echo hello from cmd.exe & ver & exit /b 7'; echo "exit $?"`, 'user', { timeout: 600000 });
assert.match(r.stdout, /hello from cmd\.exe/, `Wine's cmd.exe (a PE32+ program) runs: ${r.stdout}${r.stderr}`);
assert.match(r.stdout, /Microsoft Windows 10\.0/, 'ver answers as Windows 10');
assert.match(r.stdout, /exit 7$/m, "the Windows program's exit code comes back");
r = await run(`echo piped | ${env} box64 ${W}/bin/wine cmd /c 'findstr pip'`, 'user', { timeout: 600000 });
assert.match(r.stdout, /piped/, `stdin reaches the Windows program: ${r.stdout}${r.stderr}`);

await stop();
console.log('wine64-fs cert: PASS');
process.exit(0);
