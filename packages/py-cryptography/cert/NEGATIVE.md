# py-cryptography: negative proof

## pip-check.mjs: 51.0.1-2 has the old wheel tag (51.0.1-3; homescoop#2605; 2026-12-23)

npm's 51.0.1-2 on wasix-python 3.15.3-9 fails it: `pip check` exits 1 with `cryptography 51.0.1 is not supported on this platform`. `negatives` in `cert/meta.json` runs it in the `cert` job.

## 51.0.1-2 cert: python and _rust link the same OpenSSL again (homescoop#2461; 2026-12-19)

wasix-python 3.15.3-5 (#2604) links wasix-openssl 3.5.10-1, the copy `_rust`
links too, so `threads.mjs` again requires python.wasm's `ssl.OPENSSL_VERSION`
to equal `_rust`'s `openssl_version_text()`. `cert/meta.json` installs
wasix-python 3.15.3-5 and py-cffi 2.1.1-3: 2.1.1-2 takes wasix-python
`>=3.15.0-1 <3.15.1`, which would nest a second python under it. Nothing is
republished, so the cert runs on the published 51.0.1-2 tarball.

The equality is skipped on one python only, the tarball's series floor.
`python-range.mjs` runs every spec there too, and the floor (3.15.0-8 in
51.0.1-2's `pythonSeries('3.15.0-8')`) links OpenSSL 3.5.9. The spec reads the
floor from the installed package.json's wasix-python range, so it moves with
the next release that raises it. On the floor, python's must be an OpenSSL 3
and `_rust`'s the recipe's, and the threads and the default SSL context run
with both copies loaded.

Run with a throwaway ctx (`run`, `write`, `read`, `assert`) on slicc-kernel
1.205.2's Node entry (the root package.json's cert kernel), users enforce,
HOME in a mktemp dir. The packages were npm's `@ai-ecoverse/py-cryptography@51.0.1-2`,
py-cffi 2.1.1-3 and py-pycparser 3.12.0-1, with each wasix-python in turn:

- 3.15.3-5 passes: `python's ssl (OpenSSL 3.5.10 1 Dec 2026) makes a default
  context next to _rust's own copy (OpenSSL 3.5.10 1 Dec 2026), the same release`.
- 3.15.3-4 (OpenSSL 3.5.9) fails on the equality row. The threads, `_rust`'s
  3.5.10 and the SSL context pass:

```
FAIL cert/threads.mjs
python.wasm's ssl and _rust link the same OpenSSL 3.5.10 on wasix-python 3.15.3-4 (skipped only on the series floor 3.15.0-8): {"python":"3.15.3-4","range":">=3.15.0-8 <3.15.1 || …","threads":[0,1,2,3],"errors":[],"python_ssl":"OpenSSL 3.5.9 29 Sep 2026","cryptography":"OpenSSL 3.5.10 1 Dec 2026","ssl_ctx":true}
```

  main's `threads.mjs` passes on the same 3.15.3-4.
- 3.15.0-8, the floor, passes: `python's ssl (OpenSSL 3.5.9 29 Sep 2026) makes
  a default context next to _rust's own copy (OpenSSL 3.5.10 1 Dec 2026); on
  wasix-python 3.15.0-8, the tarball's series floor, python's and _rust's
  OpenSSL are not compared: the equality is skipped only there`.

## 51.0.1-2: OpenSSL 3.5.10 and encrypted OpenSSH keys (homescoop#2461, #2135; 2026-12-18)

51.0.1-2 is 51.0.1 rebuilt against `@ai-ecoverse/wasix-openssl` 3.5.10-1
(OpenSSL 3.5.10) instead of 3.5.9-4. `primitives.mjs` and `threads.mjs` now
read the expected release from recipe.yaml's `wasix_openssl` source, and
`threads.mjs` no longer wants python.wasm's `ssl.OPENSSL_VERSION` to be the
same release: wasix-python still links 3.5.9 (homescoop#2461), so the two
copies differ until it is rebuilt. `keys.mjs` adds encrypted OpenSSH keys,
which need `@ai-ecoverse/py-bcrypt` (now in `cert/meta.json` needs).

Run with a throwaway ctx (`run`, `write`, `read`, `assert`) on slicc-kernel
1.205.2's Node entry (the root package.json's cert kernel), users enforce,
HOME in a mktemp dir, with npm `@ai-ecoverse/py-cryptography@51.0.1-1`,
wasix-python 3.15.0-8, py-cffi 2.1.1-2 (py-pycparser 3.12.0-1) and
py-bcrypt 5.1.0-1:

- `primitives.mjs` fails on 51.0.1-1's OpenSSL, the one row that changed;
  every digest, AEAD and error-path row passes:

```
FAIL cert/primitives.mjs
_rust links wasix-openssl 3.5.10: {"version":"51.0.1","openssl":"OpenSSL 3.5.9 29 Sep 2026", … "cffi":[773,"OpenSSL 3.5.9 29 Sep 2026"]}
```

- `threads.mjs` fails the same way; the threads, their digests and the
  default SSL context pass:

```
FAIL cert/threads.mjs
_rust has its own OpenSSL 3.5.10, whichever python.wasm links: {"threads":[0,1,2,3],"errors":[],"python_ssl":"OpenSSL 3.5.9 29 Sep 2026","cryptography":"OpenSSL 3.5.9 29 Sep 2026","ssl_ctx":true}
```

- `keys.mjs` and `notices.mjs` pass on 51.0.1-1. The encrypted OpenSSH rows
  need nothing from the build, only py-bcrypt beside it: upstream's
  `serialization/ssh.py` imports `bcrypt.kdf` when it is there, and the
  dist-info says `Requires-Dist: bcrypt>=3.1.5 ; extra == 'ssh'`, as PyPI's.

### Without py-bcrypt, every encrypted OpenSSH row fails

homescoop#2135 was found with the cert's old needs, which had no py-bcrypt.
The same run of `keys.mjs` on 51.0.1-1 without `@ai-ecoverse/py-bcrypt` in
`/node_modules` (python3 exits 0, the spec fails on its first new row):

```
"bcrypt": "ModuleNotFoundError", "ssh_enc_fixture": "UnsupportedAlgorithm", "ssh_enc_refused": {"wrong": "UnsupportedAlgorithm", "none": "TypeError"}, "ssh_enc_round_trip": "UnsupportedAlgorithm"
FAIL cert/keys.mjs
encrypted OpenSSH keys need py-bcrypt: …
```

That is upstream's `UnsupportedAlgorithm: Need bcrypt module`, for both
loading the ssh-keygen key and writing one with `BestAvailableEncryption`.
Only the missing passphrase is still a TypeError, which cryptography raises
before it needs the KDF. With py-bcrypt 5.1.0-1 the same rows give:

```
"bcrypt": ["5.1.0", "/node_modules/@ai-ecoverse/py-bcrypt/lib/python3.15/site-packages/bcrypt/__init__.py"], "ssh_enc_fixture": [[true, "aes256-ctr", "bcrypt", 24], "secp384r1", true, "InvalidSignature"], "ssh_enc_refused": {"wrong": "ValueError", "none": "TypeError"}, "ssh_enc_round_trip": ["-----BEGIN OPENSSH PRIVATE KEY-----", [true, "aes256-ctr", "bcrypt", 16], true, "ValueError", "TypeError"]
```

The fixture is a P-384 key that ssh-keygen (OpenSSH 10.3p1) wrote with
passphrase `homescoop`: aes256-ctr, bcrypt KDF, 24 rounds, its default.
PyPI's cryptography 51.0.1 and bcrypt 5.1.0 wheels (macOS arm64, CPython
3.13) give the same rows, and without bcrypt the same `UnsupportedAlgorithm`
output. A P-384 key that the wheel wrote with `BestAvailableEncryption` loads
with `ssh-keygen -y -P`, and ssh-keygen refuses it with a wrong passphrase.

## 51.0.1-1: Fernet's base64 and MultiFernet's iterable (homescoop#2541; 2026-12-16)

Upstream 51.0.1 (Renovate #2540) fixes two 51.0.0 regressions in
`src/rust/src/fernet.rs`. `MultiFernet` takes any iterable of `Fernet`
instances again: 51.0.0's constructor took a pyo3 `Vec`, which extracts
only from a sequence. And Fernet's url-safe base64 decoding allows non-zero
trailing bits and drops ASCII whitespace before it decodes, where 51.0.0's
base64 engine refused both. `cert/fernet.mjs` covers them. The package isn't
rebuilt, so the cert job runs it on the published 51.0.1-1 tarball.

Run with a throwaway ctx (`run`, `write`, `assert`) on slicc-kernel
1.204.4's Node entry (the root package.json's cert kernel), users enforce,
with npm `@ai-ecoverse/py-cryptography@51.0.1-1` and `@51.0.0-1`,
wasix-python 3.15.0-8 and py-cffi 2.1.1-2: 51.0.1-1 passes `fernet.mjs`.
On 51.0.0-1 its script exits 0 and differs from the spec in 12 of its 21
rows. 51.0.0-1's output, the rows as the spec names them:

```
token: "gAAAAABpMiCAAAECAwQFBgcICQoLDA0OD-AV6kSJbHaTAUZ-Vfc03UQAe4TbBciYTjvSKP5SHFi3GinI2RWbfDOLO2fWVR-NEg=="
keys: {"trailing_bits": "ValueError", "whitespace": "ValueError", "whitespace_str": "ValueError", "key_file": "ValueError"}
tokens: {"newline": "InvalidToken", "newline_str": "InvalidToken", "wrapped": "InvalidToken", "trailing_bits": "InvalidToken", "extract_timestamp": "InvalidToken"}
multifernet: {"generator": "TypeError", "map": "TypeError", "list": ["homescoop", "fresh", "homescoop"]}
refused: {"multifernet_not_fernet": "TypeError", "multifernet_empty": "ValueError", "multifernet_empty_generator": "TypeError", "garbage_token": "InvalidToken", "token_bad_char": "InvalidToken", "whitespace_token": "InvalidToken", "key_bad_char": "ValueError", "key_short": "ValueError"}
```

Every key and token row is a ValueError or InvalidToken there: the key
`dev0…dev=` (trailing bits), `b" dev0…\r\ndev0dev0des=\n"`, a str key with a
tab and a newline, a key file's trailing newline, a token followed by `\n`
(bytes and str), wrapped at 64 columns with CRLF, or with its trailing bits
set. The generator and the map of Fernets are a TypeError (`'generator'
object is not an instance of 'Sequence'`), and so is an empty generator,
which is a ValueError on 51.0.1. The token, the list row and the other
refusals are the same on both releases, so they pin what 51.0.1 still
refuses: `MultiFernet([1])` a TypeError, `MultiFernet([])` a ValueError,
a garbage, a non-base64 or a whitespace-only token InvalidToken, a key with
a non-base64 character or of 30 bytes a ValueError. 51.0.1 drops only ASCII
whitespace. 50.0.2's Python Fernet decoded with `base64.urlsafe_b64decode`,
which drops any character outside the alphabet, and checked no element of
`MultiFernet`'s list: on PyPI's 50.0.2 wheel the token with a `*` decrypts
and `MultiFernet([1])` is accepted.

The script was run on PyPI's CPython wheels first (macOS arm64, CPython
3.14): the 51.0.1 wheel gives exactly the spec's `EXPECTED`, and the 51.0.0
wheel the output above, so each difference is upstream's and not the wasm
build's.

## 51.0.0-1: cryptography 51.0.0, built from source (2026-12-16)

### 50.0.2-2 fails the 51.0.0 specs

Run with a throwaway ctx (`run`, `write`, `read`, `assert`) on slicc-kernel
1.204.4's Node entry (the root package.json's cert kernel), with npm
`@ai-ecoverse/py-cryptography@50.0.2-2`, wasix-python 3.15.0-8, py-cffi
2.1.1-2 and py-pycparser 3.12.0-1:

- `import.mjs` and `primitives.mjs` read the version from recipe.yaml and stop
  on it: `'50.0.2' !== '51.0.0'` (`importlib.metadata` and
  `cryptography.__version__` both say 50.0.2).
- `changes.mjs`: its first script exits 0 and differs from the spec in 12 of
  its 13 rows. 50.0.2-2's output, the rows as the spec names them:

```
empty_lists: {"SubjectAlternativeName": "accepted", "IssuerAlternativeName": "accepted", "ExtendedKeyUsage": "accepted", "CertificatePolicies": "accepted"}
empty_parse: {"san": "accepted", "ian": "accepted", "one_name": ["a.example.test"]}
pkcs8_v2: {"p384": "ValueError", "ed25519_rfc8410": "ValueError", "other_public_key": "ValueError", "v1_with_public_key": "ValueError"}
dek_info: {"cipher": "AES-256-CBC", "right": "accepted", "iv_too_long": "accepted"}
ec_numbers: {"value_plus_order": "accepted", "value": true}
update_into: {"overlapping": "accepted", "in_place": "accepted", "disjoint": [32, true]}
decrypt_into: {"flipped_tag": "InvalidTag", "buffer_after": "7369787465656e2062797465206d7367", "good": "sixteen byte msg"}
names: {"ia5_non_ascii": "accepted", "ia5_ascii": "1.2.840.113549.1.9.1=cafe@example.test", "numeric_build": "accepted", "numeric_ok": "2.5.4.5=1234 5678", "numeric_parse": "accepted", "rfc4514_lower": "ValueError", "rfc4514_override": "ValueError"}
server_verifier: {"dns_ip": "accepted", "dns": "accepted", "ip": "accepted"}
dsa: []
fernet: {"module": "cryptography.fernet", "token": "gAAAAABpMiCAAAECAwQFBgcICQoLDA0OD47XK8fks0uhcAz0Q3SQp3hskp-Bm3molsGP7QPtJ3R9hoWJglvauniSqx_NNWC3Gg==", "decrypt": "homescoop", "expired": "InvalidToken", "round_trip": "now", "memoryview": "TypeError", "str": "TypeError"}
pkcs7_certificates: {"added_first": 1, "added_last": 2}
argon2id: {"alone": "2b11bc50d1f16faf5862ab4e99a777ce853c3722e80ad065c7b208ad28b95916", "threads": [true, true, true, true]}
```

  The two rows the review named are `empty_lists`/`empty_parse` (empty
  X.509 extension lists are accepted) and `pkcs8_v2` (a version 2 key is a
  ValueError). The Fernet token and the Argon2id key are the same on both
  releases: Fernet moved into `_rust` in 51.0.0 and has to stay
  wire-compatible, and the Argon2id key doesn't depend on the lanes running
  on threads. The Argon2 deadlock 51.0.0 fixes needs two derivations to
  hold more of OpenSSL's thread pool than it has; four threads on this
  kernel didn't reach that on 50.0.2-2, so that row passes there.
- `changes.mjs`'s second script, a TraditionalOpenSSL PEM whose DEK-Info IV
  is 8 bytes for AES-256-CBC, aborts python on 50.0.2-2. The target's std is
  panic=abort, so the openssl crate's assertion is a trap:

```
status 134
thread '<unnamed>' (1) panicked at /cargo/registry/src/index.crates.io-1949cf8c6b5b557f/openssl-0.10.81/src/cipher_ctx.rs:176:13:
assertion failed: iv_len <= iv.len()
```

  51.0.0 checks the IV length before it builds the cipher and raises
  ValueError. PyPI's cryptography 50.0.2 wheel raises pyo3's
  `PanicException` for the same PEM, and the 51.0.0 wheel ValueError.

The rows were written against PyPI's CPython wheels first (macOS arm64,
CPython 3.14): the 51.0.0 wheel gives exactly the spec's `EXPECTED`, and the
50.0.2 wheel gives the output above, so each difference is upstream's and
not the wasm build's.

### 50.0.2-1's build.sh stops on the series pin

50.0.2-2 was a repack, so build.sh never ran against the series range
(homescoop#1939) in package.json. Its check wanted `>=3.15.0-8 <3.15.1`,
and the first full build of 51.0.0 stopped there (ladder-build run
49727237659): `homescoop py-cryptography: built against wasix-python
3.15.0-8, package wants >=3.15.0-8 <3.15.1 || >=3.15.1-1 <3.15.2 || …
(expected >=3.15.0-8 <3.15.1)`. `scripts/test/build-python-pin.test.mjs`
runs each py-\* build.sh's pin check with the series range and fails on
that build.sh the same way. build.sh now compares with `pythonSeries()` of
the python.wasm it builds against, as py-bcrypt's does.

### target-lexicon 0.13.5 doesn't match 51.0.0's lock

51.0.0's `Cargo.lock` takes target-lexicon 0.13.6 (checksum
`8c447be3…`). With 0.13.5 still vendored, `homescoop_rust_pyext_patch_crate`
stops on the lock (`rust-pyext: Cargo.lock has 0 target-lexicon 0.13.5
entries, want 1`). `target-lexicon-dl.patch` applies to 0.13.6 with
`patch -F0`, and the recipe's sha256 for the crate is the lock's checksum.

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
