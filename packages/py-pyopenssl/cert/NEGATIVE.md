# py-pyopenssl: negative proof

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
