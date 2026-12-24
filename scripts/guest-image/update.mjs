import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
const [sdk, distro, image, input, out, epoch] = process.argv.slice(2);
const api = await import(resolve(sdk, 'dist/node.mjs'));
mkdirSync(out, { recursive: true });
const disk = `${out}/disk.img`;
rmSync(disk, { force: true });
await api.createImageFromKwsparse(disk, api.bundledBoot(await WebAssembly.compile(readFileSync(resolve(sdk, 'dist/unkernel.wasm')))).datadisk);
async function boot() {
  const vm = await api.createKernel({ distro: image, disks: [await api.openDisk(disk)], mounts: { '/mnt/in': api.nodeFs(input), '/mnt/out': api.nodeFs(out) }, log: () => {} });
  const run = async (label, script) => {
    const r = await vm.exec('sh', ['-ec', script], { user: 'root', timeout: 3600000 });
    if (r.exitCode !== 0) { console.error(`update: ${label} exited ${r.exitCode}\n${(r.stdout + r.stderr).slice(-3000)}`); process.exit(1); }
    console.error(`== ${distro}: ${label}`);
    return r.stdout + r.stderr;
  };
  return { vm, run };
}
const INSTALL = {
  debian: 'export DEBIAN_FRONTEND=noninteractive; dpkg --force-confdef --force-confold -i /mnt/in/*.deb; test -z "$(dpkg --audit)"',
  alpine: 'A=/run/repo/aarch64; mkdir -p $A; cp /mnt/in/*.apk $A/; cd $A; apk verify *.apk; apk index -q --allow-untrusted --rewrite-arch aarch64 -o APKINDEX.tar.gz *.apk; echo /run/repo > /run/repos; apk upgrade --allow-untrusted --repositories-file /run/repos --no-scripts --no-cache --no-network',
};
const LOCAL = ['etc/resolv.conf', 'etc/machine-id', 'var/lib/dbus/machine-id', 'etc/apk/cache', 'var/log', 'var/cache/ldconfig', 'var/cache/apt', 'root', 'home', 'tmp', 'run', 'etc/hostname', 'etc/hosts', 'etc/sudoers.d', 'etc/doas.d', 'etc/network', 'etc/mtab', 'etc/securetty.apk-new', 'usr/share/info/dir', 'mnt'];
let { vm, run } = await boot();
console.error((await run('install', `date -u -s @${epoch} >/dev/null; ${INSTALL[distro]}`)).split('\n').slice(-8).join('\n'));
await run('sync', 'sync');
await vm.stop();
({ vm, run } = await boot());
await run('stage', `mkdir -p /run/low /run/m /data/stage; mount -o ro /dev/wda /run/low; cp -a /data/distros/${distro}/upper/. /data/stage/; cd /data/stage; rm -rf ${LOCAL.join(' ')}; mount -t overlay overlay -o ro,lowerdir=/data/stage:/run/low /run/m`);
for (const [dir, name] of [['/run/low', 'base'], ['/run/m', 'root']]) await run(`tar ${name}`, `cd ${dir}; find . | LC_ALL=C sort > /data/list; tar ${distro === 'debian' ? '--no-recursion --numeric-owner --format=posix --xattrs --acls' : '--no-recursion'} -T /data/list -cf /mnt/out/${name}.tar`);
await run('sync', 'sync');
await vm.stop();
rmSync(disk);
process.exit(0);
