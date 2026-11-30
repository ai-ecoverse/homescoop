// slicc-debian's cert (host-node): the image boots in unkernel and runs
// dynamically linked glibc programs (lib/rootfs cert in ../../unkernel/cert/lib).
//
//   node packages/slicc-debian/cert/check.mjs --tarball <package.tgz | npm spec>
import assert from 'node:assert/strict';
import { rootfsCert } from '../../unkernel/cert/lib/unkernel.mjs';

await rootfsCert('debian', async (run) => {
  let r = await run('cat /etc/debian_version; /lib/ld-linux-aarch64.so.1 --version | head -1', 'user');
  assert.match(r.stdout, /^13\.7\nld\.so \(Debian GLIBC 2\.41-[^)]+\) stable release version 2\.41\.$/m, `Debian 13.7 with glibc 2.41's dynamic loader: ${r.stdout}`);
  r = await run("dpkg-query -W -f='${Package} ${Status}\\n' libc6 apt dpkg && dpkg-query -W no-such-package; echo \"exit $?\"", 'user');
  assert.match(r.stdout, /^apt install ok installed\ndpkg install ok installed\nlibc6 install ok installed\nexit 1$/m, `dpkg, a glibc program, reads the image's database: ${r.stdout}${r.stderr}`);
  r = await run('ls --version | head -1 && printf "b\\na\\n" | sort | tr a-z A-Z && sudo -n id -u', 'user');
  assert.equal(r.stdout, 'ls (GNU coreutils) 9.7\nA\nB\n0\n', 'coreutils on pipes, and sudo without a password');
});
process.exit(0);
