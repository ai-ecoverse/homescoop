# py-cryptography: negative proof

## csr.mjs: RSA keys and CSRs work on 50.0.2-2; the AttributeError was pyOpenSSL's X509Req (homescoop#2476; 2026-12-09)

homescoop#2476 reported an attribute lookup in py-cryptography while making an
RSA key and a CSR. The issue's steps, run on slicc-kernel 1.204.0's Node entry
(users enforce) with npm py-cryptography 50.0.2-2, py-pyopenssl 26.5.1-1,
wasix-python 3.15.0-8, py-cffi 2.1.1-2 and py-pycparser 3.12.0-1, all work
except one:

`crypto_rsa_csr` is `rsa.generate_private_key(65537, 2048)`, a
`CertificateSigningRequestBuilder` CSR signed with SHA-256, its PEM loaded
back (key size, signature valid, subject, hash, PEM header);
`crypto_backend_arg` the key with `backend=default_backend()`; `ossl_pkey`
`crypto.PKey().generate_key(crypto.TYPE_RSA, 2048)` (bits, type RSA,
`check()`); `other_keys` EC P-384 (SHA-384) and Ed25519 CSRs (signature valid):

```
crypto_rsa_csr: [2048, true, "CN=csr.example.test", "sha256", "-----BEGIN CERTIFICATE REQUEST-----"]
crypto_backend_arg: 2048
ossl_pkey: [2048, true, true]
other_keys: {"p384": true, "ed25519": true}
ossl_x509req:
Traceback (most recent call last):
  File "/tmp/repro.py", line 6, in step
    out[name] = fn()
                ~~^^
  File "/tmp/repro.py", line 32, in ossl_x509req
    req = crypto.X509Req()
          ^^^^^^^^^^^^^^
  File "/node_modules/@ai-ecoverse/py-cryptography/lib/python3.15/site-packages/cryptography/utils.py", line 79, in __getattr__
    obj = getattr(self._module, name)
AttributeError: module 'OpenSSL.crypto' has no attribute 'X509Req'
```

pyOpenSSL removed `X509Req`, `load_certificate_request` and
`dump_certificate_request` in 26.3.0 (its changelog). `OpenSSL.crypto` is
wrapped by cryptography's deprecated-module helper, so the last frame of the
traceback is `cryptography/utils.py`, which made it look like a py-cryptography
lookup. It isn't a gap in the wasm `_rust` build: cryptography 50.0.2's cffi
sources declare no `X509_REQ_*` function at all, so PyPI's pyOpenSSL 26.2.0
(the last with `X509Req`, which wants cryptography `<49`) on 50.0.2-2 stops
one step later, on any platform, with `AttributeError: module 'lib' has no
attribute 'X509_REQ_new'`. `x509.CertificateSigningRequestBuilder` replaces
them. py-pyopenssl's `cert/csr.mjs` pins the AttributeError.

50.0.2-1 and 50.0.2-2 both pass `csr.mjs`, so no published version fails it.
The spec carries its own negative: every CSR is also checked with one byte of
its signature flipped, and `is_signature_valid` must be `False` for it (RSA,
P-384 and Ed25519), so a build that accepted any signature fails the spec.

## python-range.mjs: 50.0.2-1 nests a second python under a later 3.15 patch release (50.0.2-2; homescoop#1939; 2026-11-18)

npm `@ai-ecoverse/py-cryptography@50.0.2-1` takes wasix-python as the patch-line range. `npm install --package-lock-only` of its tarball beside a stand-in `@ai-ecoverse/wasix-python` 3.15.2-1 (a package.json-only tarball, `python-range.mjs`'s `fakePython`) resolves a second python from the registry: `node_modules/@ai-ecoverse/py-cffi/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, `node_modules/@ai-ecoverse/py-cryptography/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10. `_slicc_site` refuses a py-\* whose python isn't the one running, so on wasix-python 3.15.2-1 its import would fail. 50.0.2-2's repack, with the series range, resolves one python, at the top level, with 3.15.1-1, 3.15.2-1 and 3.15.29-1 stand-ins and with the floor and newest from npm.

## 50.0.2-1: the first build (2026-11-17)

There is no earlier py-cryptography, so the negatives are the three things
this build depends on, each taken away once.

### Without py-cffi, `_rust` doesn't import

cryptography 50 compiles its cffi module `_openssl` into `_rust`, and
`_openssl`'s init imports `_cffi_backend`. The same tarball installed in
slicc-kernel 1.189.2's Node entry with wasix-python 3.15.0-8 and no
`@ai-ecoverse/py-cffi`:

```
$ python3 -c 'import cryptography.hazmat.bindings._rust'
ModuleNotFoundError: No module named '_cffi_backend'
rc 1
```

So `cert/import.mjs` (every side module of `cryptography` must import) and
every other spec fail without the `py-cffi` dependency; with it they pass
(`cert/meta.json` needs it).

### Without `scripts/rust-pyext/target-lexicon-dl.patch`, nothing builds

With crates.io's target-lexicon (the spike, before the patch), cargo for
`wasm32-wasmer-wasi-dl` stops in pyo3's build script:

```
error: failed to run custom build command for `pyo3-ffi v0.29.2`
  thread 'main' panicked at …/pyo3-build-config-0.29.2/src/impl_.rs:74:10:
  Unrecognized TARGET environment variable value: UnrecognizedEnvironment("dl")
```

### The side-module check fails on a module that would bind python.wasm's copy

`homescoop_rust_pyext_check` (`scripts/rust-pyext/check-side-module.mjs`)
refuses an import whose name matches `--own`. On this build's `_rust`, the
OpenSSL pattern build.sh passes finds no import (PASS: OpenSSL binds to the
module's own copy, `-Bsymbolic`); the same module checked with
`--own '^Py'`, a library it does not link, fails on all 253 of its C-API imports, e.g.

```
rust-pyext: FAIL env.PyObject_GetTypeData: imported, but the module links its own (--own ^Py)
rust-pyext: FAIL GOT.mem.PyExc_ValueError: imported, but the module links its own (--own ^Py)
```

## Specs non-vacuous

`primitives.mjs` checks known-answer digests (SHA-256, SHA-512, SHA3-256,
BLAKE2b, HMAC-SHA256, PBKDF2) and, for each error path, that the exact
exception class comes back (`InvalidSignature`, `InvalidTag`, `InvalidToken`,
`ValueError`): a build where those paths panicked would end python with a
trap (panic=abort) and fail the spec on its exit status. `keys.mjs` and
`x509.mjs` check each wrong signature is refused, the file mode of az's
private key, and exact subjects, issuers, serials and dates. `threads.mjs`
compares every thread's digests with hashlib's and fails on any exception in
a thread.
