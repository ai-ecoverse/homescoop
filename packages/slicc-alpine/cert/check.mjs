// slicc-alpine's cert (host-node): the image boots in unkernel and runs
// dynamically linked musl programs (lib/rootfs cert in ../../unkernel/cert/lib).
//
//   node packages/slicc-alpine/cert/check.mjs --tarball <package.tgz | npm spec>
import assert from 'node:assert/strict';
import { rootfsCert } from '../../unkernel/cert/lib/unkernel.mjs';

await rootfsCert('alpine', async (run) => {
  let r = await run('cat /etc/alpine-release; /lib/ld-musl-aarch64.so.1 2>&1 | head -2', 'user');
  assert.match(r.stdout, /^3\.24\.4\nmusl libc \(aarch64\)\nVersion 1\.2\.\d+$/m, `Alpine 3.24.4 with musl's dynamic loader: ${r.stdout}`);
  r = await run('apk --version && apk info -e musl busybox apk-tools && apk info -e no-such-package; echo "exit $?"', 'user');
  assert.match(r.stdout, /^apk-tools 3\.[\d.]+/m, 'apk, a dynamically linked musl program, runs');
  assert.match(r.stdout, /^musl\nbusybox\napk-tools\nexit 1$/m, 'its database lists the image packages, and not a missing one');
  r = await run('printf "b\\na\\n" | sort | tr a-z A-Z', 'user');
  assert.equal(r.stdout, 'A\nB\n', "busybox's applets on pipes");
});
process.exit(0);
