# py-pyopenssl: negative proof

## 26.5.1-2: py-cryptography 51 (2026-12-16)

26.5.1-1 takes `@ai-ecoverse/py-cryptography` `>=50.0.2-1 <50.0.3`, and
npm `latest` is 51.0.1-1, so installing it next to the newest py-cryptography
nests a second cryptography under py-pyopenssl.
`test/one-cryptography.mjs` (cert/meta.json `ci`) resolves the tarball next
to the py-cryptography that needsInstall pins (`npm install
--package-lock-only`). npm's 26.5.1-1 fails it:

```
$ node packages/py-pyopenssl/test/one-cryptography.mjs --tarball ai-ecoverse-py-pyopenssl-26.5.1-1.tgz
one-cryptography: @ai-ecoverse/py-pyopenssl@26.5.1-1 takes @ai-ecoverse/py-cryptography ">=50.0.2-1 <50.0.3"; cert/meta.json installs 51.0.1-1, npm latest is 51.0.1-1
one-cryptography: FAIL @ai-ecoverse/py-pyopenssl@26.5.1-1 next to @ai-ecoverse/py-cryptography@51.0.1-1:
  - cryptography node_modules/@ai-ecoverse/py-cryptography 51.0.1-1, node_modules/@ai-ecoverse/py-pyopenssl/node_modules/@ai-ecoverse/py-cryptography 50.0.2-2; want only node_modules/@ai-ecoverse/py-cryptography 51.0.1-1
rc 1
```

The 26.5.1-2 repack (`scripts/repack-published.mjs py-pyopenssl`, sha256
2540c8b398fd39ee3b41c369cd31a5438eff9440636d4f2d07309e3ebc0a671b, only
`package.json` and `README.md` changed) passes:

```
one-cryptography: PASS @ai-ecoverse/py-pyopenssl@26.5.1-2 next to @ai-ecoverse/py-cryptography@51.0.1-1 resolves one cryptography, node_modules/@ai-ecoverse/py-cryptography 51.0.1-1
```

The check runs on the host, not in the kernel: `run.mjs` mounts each `needs`
from `HOMESCOOP_CERT_NODE_MODULES` and the tarball under test on its own, so
the kernel's `/node_modules` never has a nested copy, and a spec there would
pass on 26.5.1-1 too. The kernel specs run on py-cryptography 51.0.1-1
(needsInstall), the EC keys on P-384 as before.

## csr.mjs: RSA keys and CSRs, and X509Req removed upstream (homescoop#2476; 2026-12-09)

The AttributeError homescoop#2476 saw in an RSA key / CSR step is
`crypto.X509Req()` on pyOpenSSL 26.4.0 and 26.5.1: pyOpenSSL removed
`X509Req`, `load_certificate_request` and `dump_certificate_request` in
26.3.0, and `x509.CertificateSigningRequestBuilder` replaces them. The
traceback ends in cryptography's deprecated-module `__getattr__`, which is
why it read as a py-cryptography lookup (py-cryptography's NEGATIVE.md has
it in full). `PKey().generate_key(TYPE_RSA, 2048)` works.

Run with a throwaway ctx (`run`, `write`, `assert`) on slicc-kernel 1.204.0's
Node entry (users enforce), wasix-python 3.15.0-8, py-cffi 2.1.1-2 and
py-pycparser 3.12.0-1:

- npm 26.5.1-1 with py-cryptography 50.0.2-2, and npm 26.4.0-1 with
  py-cryptography 50.0.2-1 (this cert's needsInstall): PASS. Both are
  26.3.0 or later, so no published version fails it.
- A stand-in, this package's 26.5.1-1 tarball with PyPI's
  `pyopenssl-26.2.0-py3-none-any.whl` (sha256
  4f9d971bc5298b8bc1fab282803da04bf000c755d4ad9d99b52de2569ca19a70) in its
  site-packages: FAIL on the `removed` row, which reads the module and does
  not take an absent name on trust:

```
+ actual - expected
  {
+   X509Req: 'present',
+   dump_certificate_request: 'present',
+   load_certificate_request: 'present'
-   X509Req: "module 'OpenSSL.crypto' has no attribute 'X509Req'",
-   dump_certificate_request: "module 'OpenSSL.crypto' has no attribute 'dump_certificate_request'",
-   load_certificate_request: "module 'OpenSSL.crypto' has no attribute 'load_certificate_request'"
  }
```

Its other rows pass there. 26.2.0 wants cryptography `<49`, and on
py-cryptography 50.0.2-2 its `crypto.X509Req()` fails one step later with
`AttributeError: module 'lib' has no attribute 'X509_REQ_new'`:
cryptography 50.0.2's cffi binding has no `X509_REQ_*` functions, on any
platform.

The RSA (sha256) and EC P-384 (sha384) certificates pyOpenSSL signs are
checked by cryptography (`verify_directly_issued_by`, which raises on a bad
signature), and the CSR's public key must be the PKey's.

## 26.5.1-1: pyOpenSSL 26.5.1 (2026-12-09)

Run with `scripts/browser-cert/run.mjs` on slicc-kernel 1.204.0 (users
enforce), the cert's needsInstall (wasix-python 3.15.0-8, py-cffi 2.1.1-2,
py-pycparser 3.12.0-1, py-cryptography 50.0.2-1), against npm
`@ai-ecoverse/py-pyopenssl@26.4.0-1` and a local build of this recipe.

### 26.4.0-1 fails `fixes.mjs`

The spec stops on its first row; the same two scripts, run on their own
against 26.4.0-1, print every row:

```
serial: rc=0 {"negative": ["accepted", 0], "big": true}
tls:    rc=0 {"tls13": ["TLSv1.3", null, "Error", "[]"],
              "tls12": ["TLSv1.2", null, "ok", 48],
              "conn_verify": ["client", "Error", "[('SSL routines', '', 'certificate verify failed')]"],
              "isolation": {"A": ["client", "VerifyBoom", "A's verify callback"],
                            "B": ["client", "OcspBoom", "A's OCSP callback"],
                            "B_tls": ["TLSv1.3", null],
                            "A_again": ["SysCallError", "(-1, 'Unexpected EOF')"]}}
```

- **Negative serial:** 26.4.0 hands `hex(-5)[2:]`, `x5`, to `BN_hex2bn`,
  which parses nothing and leaves the BIGNUM NULL; its check compares the
  count with `NULL`, so `BN_to_ASN1_INTEGER(NULL)` runs. Native CPython
  segfaults there (rc 139, PyPI's 26.4.0 with cryptography 50.0.2); on
  wasix-python address 0 is readable, so the call returns and the
  certificate silently gets serial 0. 26.5.1 raises `ValueError: serial must
  be non-negative`.
- **master_key() on TLS 1.3:** 26.4.0 asserts a non-zero length and raises
  `OpenSSL.SSL.Error([])`; 26.5.1 returns `None`. The TLS 1.2 row (48 bytes)
  passes on both, so the None isn't a broken handshake.
- **Connection.set_verify:** 26.4.0 looks for callback exceptions only on
  the Context's helper, so the exception of a callback set on the Connection
  is dropped and the handshake ends in `SSL.Error` "certificate verify
  failed"; 26.5.1 raises `VerifyBoom`.
- **Isolation:** A's verify (VERIFY_NONE) and OCSP client callbacks both
  raise in one `do_handshake`. 26.4.0 keeps the two on the shared Context:
  A gets the first, and the second is raised from B's first `do_handshake`,
  B being another Connection on that Context that did nothing wrong. 26.5.1
  keeps them on A (A_again is `OcspBoom`), and B completes its handshake
  and carries `B is clean`.

26.4.0-1 also fails `import.mjs` and `pyopenssl.mjs`, which now want the
version recipe.yaml names (26.5.1) and get 26.4.0. `record.mjs` passes on
26.4.0-1 too: it checks the installed files against the package's own
RECORD, whatever the version.

The local 26.5.1-1 build passes all four specs on the same kernel and needs.

## 26.4.0-1: the first build (2026-11-17)

pyOpenSSL is pure Python; everything it does goes through
`cryptography.hazmat.bindings.openssl.binding.Binding`, py-cryptography's cffi
`_openssl` module. Without `@ai-ecoverse/py-cryptography` (the same tarball
installed with wasix-python 3.15.0-8 only), every spec fails at the import:

```
$ python3 -c 'import OpenSSL'
  File "/node_modules/@ai-ecoverse/py-pyopenssl/lib/python3/site-packages/OpenSSL/SSL.py", …
    from cryptography import x509
ModuleNotFoundError: No module named 'cryptography'
rc 1
```

## Specs non-vacuous

`pyopenssl.mjs` needs the thumbprint to equal an independently computed
SHA-1 of the certificate's DER, an empty store to refuse the leaf, the
handshake to reach TLS 1.3 with the server's CN as the verified peer, and the
bytes sent by the client to arrive at the server; `record.mjs` flips a byte
in a copy and must see the RECORD mismatch.
