import { readFileSync } from 'node:fs';

const PIN = /^export HOMESCOOP_WASIX_SYSROOT_VERSION=(2025\.9\.30-(\d+))$/m.exec(readFileSync(new URL('../build.sh', import.meta.url), 'utf8'));

const MARKERS = String.raw`
import json, os, sys

def leb(data, i):
    value = shift = 0
    while True:
        b = data[i]
        i += 1
        value |= (b & 0x7f) << shift
        shift += 7
        if b < 0x80:
            return value, i

def markers(path):
    with open(path, "rb") as f:
        data = f.read()
    if data[:8] != b"\0asm\x01\0\0\0":
        return None
    out, i = [], 8
    while i < len(data):
        sid = data[i]
        size, i = leb(data, i + 1)
        end = i + size
        if sid == 0:
            n, j = leb(data, i)
            if data[j:j + n] == b"slicc.libc":
                out.append(data[j + n:end].decode())
        i = end
    return out

print(json.dumps({b: markers(os.path.join(sys.base_prefix, "bin", b)) for b in ("python.wasm", "python-fork.wasm")}))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  assert.ok(PIN, 'packages/wasix-python/build.sh pins HOMESCOOP_WASIX_SYSROOT_VERSION');
  assert.ok(Number(PIN[2]) >= 47, `build.sh pins wasix-sysroot ${PIN[1]}; -47 is the first whose getaddrinfo gives EAI_AGAIN for a SERVFAIL or a resolver timeout (homescoop#2606)`);
  await write('/tmp/libc_markers.py', MARKERS);
  const r = await run(['python3', '/tmp/libc_markers.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status}\n${r.stdout}\n${r.stderr}`);
  const got = JSON.parse(r.stdout.trim());
  const want = `wasix-sysroot ${PIN[1]}`;
  assert.deepEqual(got, { 'python.wasm': [want], 'python-fork.wasm': [want] }, `both binaries link build.sh's wasix-sysroot, the libc that maps resolver errors itself: ${r.stdout}`);
  console.log(`sysroot: bin/python.wasm and bin/python-fork.wasm each carry one slicc.libc section, '${want}'`);
}
