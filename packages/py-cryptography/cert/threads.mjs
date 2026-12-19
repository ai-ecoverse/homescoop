// pyo3 keeps per-thread state (thread_local!) in the side module's TLS,
// which slicc-kernel sets up for each new thread (__wasix_init_tls). Python
// threads hash, sign and verify at once; and python's own OpenSSL (ssl,
// hashlib) works next to _rust's copy in the same process.
import { readFileSync } from 'node:fs';
import { seriesRange } from '../../../scripts/check-exact-pins.mjs';

const OPENSSL = readFileSync(new URL('../recipe.yaml', import.meta.url), 'utf8').match(/\/wasix-openssl-(\d+\.\d+\.\d+)-\d+\.tgz"$/m)[1];

const SCRIPT = String.raw`
import hashlib, json, ssl, threading
from cryptography.hazmat.backends.openssl import backend
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ed25519
results, errors = [], []
def work(i):
    try:
        for n in range(50):
            d = hashes.Hash(hashes.SHA256()); d.update(b"%d-%d" % (i, n)); h = d.finalize()
            assert h == hashlib.sha256(b"%d-%d" % (i, n)).digest()
            k = ed25519.Ed25519PrivateKey.generate(); k.public_key().verify(k.sign(h), h)
        results.append(i)
    except Exception as e:
        errors.append(repr(e))
ts = [threading.Thread(target=work, args=(i,)) for i in range(4)]
[t.start() for t in ts]
[t.join() for t in ts]
ctx = ssl.create_default_context()
pkg = lambda n: json.load(open("/node_modules/@ai-ecoverse/%s/package.json" % n))
print(json.dumps({"python": pkg("wasix-python")["version"], "range": pkg("py-cryptography")["dependencies"]["@ai-ecoverse/wasix-python"], "threads": sorted(results), "errors": errors, "python_ssl": ssl.OPENSSL_VERSION, "cryptography": backend.openssl_version_text(), "ssl_ctx": ctx.verify_mode == ssl.CERT_REQUIRED}))
`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  await write('/tmp/crypto_threads.py', SCRIPT);
  const r = await run(['python3', '/tmp/crypto_threads.py'], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  const o = JSON.stringify(out);
  assert.deepEqual(out.threads, [0, 1, 2, 3], o);
  assert.deepEqual(out.errors, [], o);
  const floor = seriesRange(out.range)?.floor;
  assert.ok(floor, `py-cryptography takes wasix-python as a series range: ${o}`);
  assert.ok(out.cryptography.startsWith(`OpenSSL ${OPENSSL} `), `_rust links wasix-openssl ${OPENSSL}: ${o}`);
  assert.equal(out.ssl_ctx, true, o);
  const both = `python's ssl (${out.python_ssl}) makes a default context next to _rust's own copy (${out.cryptography})`;
  if (out.python === floor) {
    assert.match(out.python_ssl, /^OpenSSL 3\.\d+\.\d+ /, o);
    console.log(`threads: 4 Python threads each hash 50 times (equal to hashlib's) and sign and verify with Ed25519 at once; ${both}; on wasix-python ${floor}, the tarball's series floor, python's and _rust's OpenSSL are not compared: the equality is skipped only there`);
    return;
  }
  assert.equal(out.python_ssl, out.cryptography, `python.wasm's ssl and _rust link the same OpenSSL ${OPENSSL} on wasix-python ${out.python} (skipped only on the series floor ${floor}): ${o}`);
  console.log(`threads: 4 Python threads each hash 50 times (equal to hashlib's) and sign and verify with Ed25519 at once; on wasix-python ${out.python} ${both}, the same release`);
}
