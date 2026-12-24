# Negative proof (tls-engine)

**Date:** 2026-10-16. The first `cert/` for tls-engine (homescoop#426), with
the move to Mbed TLS 4.2.0 (#270). Run locally with slicc-kernel 1.100.3 (the
root `package.json` pin; the same results on 1.94.0, and on 1.100.3 with
`--users enforce`), wasm-curl 8.22.0-4 and wasm-coreutils 9.12.0-7, against
a `host-run.sh` build of 4.2.0-1 (emsdk 4.0.23). Not in
`scripts/ci-certified.json`.

`realm-proxy.mjs` is the kernel spec (the realm proxy terminating curl's
tunnels with the tarball under test); `lib/engine-api.mjs` is the `ci:`
command (Node's TLS client against the engine's own API).

## The published 3.6.7-1

`realm-proxy.mjs` passes, and so do 18 of the 19 cases of `engine-api.mjs`:
the API and its behaviour mustn't change for slicc. The one that fails is the
entropy case (#551). When `crypto.getRandomValues` throws, 3.6.7-1 lets the
exception unwind through the wasm and out of `tls_leaf_new`. 4.2.0-1 catches
it in `slicc_random` and returns 0 with `PSA - Insufficient entropy`, and the
same instance makes a leaf once entropy is back:

```
✖ no entropy is an error, not a JS throw, and a fresh instance recovers (#551)
  Error: no entropy
ℹ tests 19  ℹ pass 18  ℹ fail 1
```

(The 4.2.0-1 build before the catch, at a38dbcce, fails the same way. Under
TF-PSA-Crypto, the throw also left `psa_crypto_init` half done, so that
instance never made a leaf again.)

The specs see one other difference: the error code of a refused leaf
certificate. 3.6.7-1 returns `-20352 ECP - Bad input parameters to function`
and 4.2.0-1 returns `-16128 PK - Type mismatch, eg attempt to encrypt with an
ECDSA key`. Both are named, and both are < 0.

## The 3.6.7 engine against Mbed TLS 4.2.0

`src/slicc_tls_engine.c` as it was on main doesn't compile:

```
old_engine.c:25:10: fatal error: 'mbedtls/ctr_drbg.h' file not found
```

(ctr_drbg.h, entropy.h and ecp.h are private in TF-PSA-Crypto;
`mbedtls_ssl_conf_rng`, `mbedtls_pk_setup`, `mbedtls_pk_ec` and
`mbedtls_ecp_gen_key` are gone.)

## Known-bad builds of 4.2.0

**Empty wasm** (`dist/slicc-tls-engine.wasm` truncated to 0 bytes). The
kernel treats an engine that doesn't load as no engine:

```
browser-cert: FAIL packages/tls-engine/cert/realm-proxy.mjs
curl: (7) CONNECT tunnel failed, response 501
```

and the factory fails in `engine-api.mjs`'s `before`, so all 19 are
cancelled (exit 1):

```
Aborted(CompileError: WebAssembly.instantiate(): BufferSource argument is empty)
ℹ pass 0  ℹ cancelled 19
```

**TF-PSA-Crypto's default entropy** (no `tls_engine_crypto_config.h`, so
`MBEDTLS_PSA_BUILTIN_GET_ENTROPY`). With the engine's own
`mbedtls_platform_get_entropy` the link fails (`duplicate symbol:
mbedtls_platform_get_entropy`, also in `platform_util.c.o`). Without it, the
build links and the built-in source finds nothing in a page or worker:
`psa_crypto_init` fails, so no leaf and no handshake:

```
browser-cert: FAIL packages/tls-engine/cert/realm-proxy.mjs
curl: (35) ssl_handshake returned: (-0x7280) SSL - The connection indicated an EOF
✖ a leaf is a P-256 key pair; only its SubjectPublicKeyInfo leaves the engine
  AssertionError [ERR_ASSERTION]: tls_leaf_new: PSA - Insufficient entropy
ℹ pass 1  ℹ fail 18
```

(the one pass is the factory and its exports.)

**The port without the engine's error names** (`tls_strerror` straight to
4.2.0's `mbedtls_strerror`, which names TLS and X.509 errors only):
`realm-proxy.mjs` passes, `engine-api.mjs` fails:

```
✖ a leaf certificate for another key is refused, and a leaf without one has no session
  AssertionError [ERR_ASSERTION]: tls_strerror does not name -16128: UNKNOWN ERROR CODE (3F00)
ℹ pass 17  ℹ fail 2
```

(The other failure is the entropy case: that build predates the catch.)

## The specs aren't vacuous

- `realm-proxy.mjs` pins each TLS version and checks curl's verbose
  handshake line (`mbedTLS: TLSv1.3 Handshake complete`, `TLSv1.2`), the
  leaf's subject, issuer (the kernel CA) and key size, exact bodies, a
  300000-byte download by sha256 and a 170824-byte upload hashed by the far
  end, two requests on one tunnel, and rc 60 for a CA that didn't sign the
  leaf (with `-k` going through, so the failure is the chain).
- `engine-api.mjs` checks every export `index.d.ts` names, that no entropy
  is an error code (not a throw) that a fresh instance recovers from, the leaf's SPKI
  (P-256, a new key each time), Node's verification (`authorized`, SAN,
  issuer, ALPN `http/1.1`) and the engine's own view (`tls_version`,
  `tls_alpn_http11`, `tls_handshake_done`), the whole chain going out (a
  client that trusts only the root accepts a leaf from an intermediate the
  engine sends, and refuses it without), byte-exact 1 MiB transfers both
  ways, close_notify, `TLS_EOF`, 300 live leaves, no heap growth over 1500
  leaf/session cycles, and six refusals: another key's certificate (named
  by `tls_strerror`), no chain (`TLS_BADARG`), another host's SNI, an
  untrusted CA, an expired leaf, and plaintext instead of a ClientHello.

## The consumers' own tests (not part of this cert)

The 4.2.0-1 build also passes, unchanged:

- ai-ecoverse/slicc `packages/webapp/tests/kernel/wasm-realm/net/`
  (vitest; `tls-tunnel.test.ts` 14/14, 162 passed, 1 skipped, the same as
  the 3.6.5-1 slicc pins).
- ai-ecoverse/slicc-kernel `test/integration/network.test.mjs`,
  `local-proxy.test.mjs`, `dns-rebinding.test.mjs`, `node-loopback.test.mjs`
  and `node.test.mjs` (the registry over https, pnpm installs through the
  realm proxy), with the engine replaced by 4.2.0-1. The one `node.test.mjs`
  case not run needs wasix-python, which was not installed (no TLS).

## 4.2.0-2: client sessions (slicc-kernel#922)

**Date:** 2026-10-17. The base is homescoop origin/main 50f524c, with `host-run.sh` builds (emsdk 4.0.23).

- **The published 4.2.0-1** has no client API. `lib/client-api.mjs` fails before its first case: `TypeError: this.m._tls_ca_new is not a function`.
- **A 4.2.0-2 build with the hostname check removed** (`mbedtls_ssl_set_hostname(&s->ssl, NULL)` for every server name) fails 4 of the 15 cases of the first head's `lib/client-api.mjs`:
  - **the wrong-hostname row is accepted** instead of refused;
  - TLS 1.3 and 1.2 send no SNI;
  - the insecure-flag row no longer reports CN_MISMATCH.

```
✖ TLSv1.3: the chain verifies, ALPN agrees, the peer chain reads back, and 1 MiB goes each way
✖ TLSv1.2: the chain verifies, ALPN agrees, the peer chain reads back, and 1 MiB goes each way
✖ refused: a leaf for another host name
✖ TLS_CLIENT_INSECURE_SKIP_VERIFY finishes the handshake and still reports the result
ℹ pass 11  ℹ fail 4
```

- **3990d82, the first head of #1022,** fails the two cases added for the cert-review findings: `TLS 1.3: a response buffered behind the NewSessionTickets comes out without more input` (homescoop#1032; `tls_read` returns 0 with the response buffered, and nothing more arrives) and `an absolute name (one trailing dot)` (homescoop#1033; CN_MISMATCH). It passes the other 15.

```
✖ TLS 1.3: a response buffered behind the NewSessionTickets comes out without more input, and the connection stays open (homescoop#1032)
✖ an absolute name (one trailing dot) is the same host for SNI and the check (homescoop#1033)
ℹ pass 15  ℹ fail 2
```

- **4.2.0-2 as built:** `lib/client-api.mjs` passes 17/17, and `lib/engine-api.mjs` passes 19/19 unchanged, so the server ABI is untouched. The tarball is byte-identical over two builds.

## 4.2.0-3: client certificates, the ciphersuite, no SNI, chain-only (slicc-kernel#1004)

**Date:** 2026-10-17. The base is homescoop origin/main 2167761.

- **The published 4.2.0-2** fails the 6 new cases of `lib/client-api.mjs` (17 of 23 pass): it has no `tls_ciphersuite`, `tls_client_cert` or `tls_name_mismatch`, and `tls_client_new` refuses flags 2 and 4.

```
✖ TLSv1.3: tls_ciphersuite gives the IANA number of the suite the server picked (#1004)
✖ TLSv1.2: tls_ciphersuite gives the IANA number of the suite the server picked (#1004)
✖ a client certificate: a server that requires one accepts it and sees its subject, refuses without, and the key bytes are wiped (#1004)
✖ a client key: DER, encrypted PEM with its passphrase; refused: … (#1004)
✖ TLS_CLIENT_NO_SNI sends no SNI and still refuses a leaf for another host (#1004)
✖ TLS_CLIENT_VERIFY_CHAIN_ONLY skips only the name: … (#1004)
ℹ pass 17  ℹ fail 6
```

- **4.2.0-3 as built:** `lib/client-api.mjs` passes 23/23 and `lib/engine-api.mjs` 19/19 (the server ABI is unchanged).

- **The NO_SNI fail-open (Codex P1 on #1089):** a build of this head without the fail-closed line (`if (ret != 0 && ret != MBEDTLS_ERR_X509_CERT_VERIFY_FAILED) return 1;`) fails `TLS_CLIENT_NO_SNI sends no SNI and still refuses a leaf for another host`. With `tls_test_name_check_error(s)` (which injects MBEDTLS_ERR_X509_ALLOC_FAILED; it takes no code, so it can't inject 0 or CERT_VERIFY_FAILED) the nested check can't run, `found` stays 0, and the handshake is accepted. With the line, it's refused with CN_MISMATCH.

## 4.2.0-4: tls_last_alert (slicc-kernel#1004)
- **4.2.0-3 (the published tgz):** `lib/client-api.mjs` fails `tls_last_alert: the server's fatal alert …`, because there's no `_tls_last_alert` export. The other 23 cases pass.
- **4.2.0-4 as built:** client-api 24/24 and engine-api 19/19 (the server ABI is unchanged).

## 4.2.0-5: tls_chain_verify (slicc-kernel#1090)
- **4.2.0-4 (the published tgz):** `lib/client-api.mjs` fails the five `tls_chain_verify …` cases, because there's no `_tls_chain_verify` export. The other 24 cases pass.
- **A build without the fail-closed line at entry** (`*flags_out = TLS_CHAIN_UNVERIFIED;`) fails `fails closed: a NULL store, no chain, a truncated DER, garbage and an allocation failure are < 0 with flags that are never 0`. The error paths then leave the caller's flags at 0, which reads as verified. With the line it passes.
- **A build that returns 0 for a verification that failed** (the review's case, `return 0;` instead of `return flags == 0 ? 0 : 1;`) fails three cases on the return code (wrong host, untrusted/expired/clientAuth, the IP literal against a dNSName), so a caller that checks only `== 0` is covered.
- **4.2.0-5 as built:** client-api 29/29 and engine-api 19/19 (the server and client session ABIs are unchanged; the session's name parsing and IP-SAN check now go through the same `name_parse` and `ip_name_flags` as `tls_chain_verify`).

## 4.2.0-6: the burn-down (homescoop#1042, #1091, #1121; 2026-10-20)

`node --test packages/tls-engine/cert/lib/client-api.mjs` against the published 4.2.0-5 fails the three new tests:

```text
✖ an RSA client key in PKCS#8 … (homescoop#1121)
  AssertionError: PKCS#8 DER: HMAC_DRBG - Too many random requested in single call
✖ a server name is its bytes: tls_client_new_name refuses one with a NUL inside … (homescoop#1042)
  TypeError: engine.m._tls_client_new_name is not a function
✖ tls_strerror names the engine's own codes … (homescoop#1091)
```

- **#1121:** `mbedtls_pk_check_pair` refuses an RSA key parsed from PKCS#8 under Mbed TLS 4's PSA-backed pk, though the key matches the leaf. 4.2.0-6 then compares the public key the private key carries with the leaf's, as DER SubjectPublicKeyInfo. A key for another certificate still differs there, and is refused at `tls_client_cert` with `TLS_BADARG`, which the kernel maps to `ERR_OSSL_X509_KEY_VALUES_MISMATCH`.
- **#1091:** the engine's -1, -2 and -3 are also Mbed TLS's HMAC_DRBG codes, which `mbedtls_strerror` named instead. `crypto_strerror` now names the engine's codes first.
- **#1042:** the C-string API can't see a NUL. The new `tls_client_new_name` takes the length, so slicc-kernel's binding (zzy4) can switch to it, and refuses a NUL inside the name.

All 32 client-api and 19 engine-api tests pass on 4.2.0-6.

## 4.2.0-7: RSA client keys up to 8192 bits (homescoop#1376; 2026-10-21)

The base is homescoop origin/main 184a0310, with a `host-run.sh` build.

`node --test packages/tls-engine/cert/lib/client-api.mjs` against the published 4.2.0-6 fails the new test. RSA-4096 loads and authenticates there, and RSA-8192 is refused:

```text
✖ RSA client keys of 4096 and 8192 bits load and authenticate; a certificate with an RSA key over 8192 bits is refused with TLS_RSA_TOO_LARGE (homescoop#1376)
  AssertionError [ERR_ASSERTION]: RSA-8192 PKCS#1 DER: -15104 PK - The pubkey tag or value is invalid (only RSA and EC are supported)
```

- **The cause:** TF-PSA-Crypto 4.2.0 defines `PSA_VENDOR_RSA_MAX_KEY_BITS` as 4096 in `include/psa/crypto_sizes.h`, with no `#ifndef`, so the user config can't raise it. Importing an RSA key above it fails, and PK reports that as an invalid public key. `rsa-max-key-bits-8192.patch` sets it to 8192. That's the most `MBEDTLS_MPI_MAX_SIZE` (1024 bytes) holds, so a larger key can't be parsed anyway. The engine asserts the value at compile time, so a build without the patch fails.
- **Above 8192 bits,** a leaf whose RSA key is too large is refused at `tls_client_cert` with the engine's `TLS_RSA_TOO_LARGE`, not with PK's misleading text. The engine reads the modulus size from the certificate's SubjectPublicKeyInfo only after Mbed TLS refused it.
- **4.2.0-7 as built:** client-api 33/33 and engine-api 19/19. The wasm grows by 539 bytes (315940 to 316479).

## 4.2.0-8: server sessions with the caller's key, chain, ALPN and client certificates (homescoop#1638; 2026-10-22)

The base is homescoop origin/main 2aa7669c, with `host-run.sh` builds (emsdk 4.0.23).

- **The published 4.2.0-7** (`npm pack @ai-ecoverse/wasm-tls-engine@4.2.0-7`) has none of the new calls. `lib/server-api.mjs` fails in its `before` hook, so all 14 cases are cancelled and `node --test` exits 1:

```text
AssertionError [ERR_ASSERTION]: 4.2.0-7 has no _tls_leaf_import
ℹ tests 14  ℹ pass 0  ℹ fail 0  ℹ cancelled 14
```

- **A build with `TLS_SERVER_REQUIRE_CERT` mapped to Mbed TLS's `VERIFY_OPTIONAL`** (a server that asks for a certificate but takes a handshake without one) fails both client-certificate cases, on TLS 1.3 and 1.2:

```text
✖ client certificates over TLSv1.3: REQUIRE_CERT refuses a client without one, …
  AssertionError [ERR_ASSERTION]: REQUIRE_CERT with no certificate was served
✖ client certificates over TLSv1.2: REQUIRE_CERT refuses a client without one, …
ℹ pass 12  ℹ fail 2
```

- **4.2.0-8 as built:** server-api 14/14, and engine-api 19/19 and client-api 33/33 unchanged (the MITM `tls_leaf_new`/`tls_session_new` path and the client sessions behave as before; `tls_client_cert` now shares its parsing and key-match code with `tls_leaf_import`). The wasm grows by 663 bytes (316479 to 317142).

## 4.2.0-9: refusal alerts (homescoop#1765) and SELECT after the ClientHello (homescoop#1766; 2026-10-23)

The base is homescoop origin/main ec2b7f3d, with `host-run.sh` builds (emsdk 4.0.23), Node 26 and OpenSSL 4.0.3's `openssl s_client`.

- **The published 4.2.0-8** (`npm pack @ai-ecoverse/wasm-tls-engine@4.2.0-8`, sha256 beb44dc7…) fails every #1765 case but the six whose alert it already sent (TLS 1.2 with a bad certificate, to s_client and Node, and the ALPN mismatches), and the #1766 block in its `before` hook (no `_tls_server_select`), so `node --test packages/tls-engine/cert/lib/server-api.mjs` exits 1:

```text
✖ REQUIRE_CERT over TLSv1.3, no certificate: openssl s_client reads alert 116, never a bad record MAC
  807F2EFD01000000:error:0A000119:SSL routines:tls_get_more_records:decryption failed or bad record mac
✖ REQUIRE_CERT over TLSv1.3, no certificate: Node's tls.connect fails with alert 116
  ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC
✖ REQUIRE_CERT over TLSv1.2, no certificate: openssl s_client reads alert 40, never a bad record MAC
  error:0A000126:SSL routines::unexpected eof while reading
✖ REQUIRE_CERT over TLSv1.2, no certificate: Node's tls.connect fails with alert 40
  ECONNRESET
✖ the engine's own client: tls_last_alert is 116 on the read after a TLS 1.3 handshake without a certificate, …
✖ SELECT: the leaf and ALPN chosen after the ClientHello (homescoop#1766)
  AssertionError [ERR_ASSERTION]: no _tls_server_select
ℹ tests 40  ℹ pass 20  ℹ fail 9  ℹ cancelled 11
```

- **The 4.2.0-9 engine without `server-refusal-alerts.patch`** fails the same eight #1765 cases and the engine-client one, plus SELECT|REQUIRE_CERT (its 116), so the patch is what fixes them: `ℹ tests 40  ℹ pass 30  ℹ fail 10`.
- **The causes:**
  - **TLS 1.3:** Mbed TLS 4.2.0's server switches its outbound keys to the application traffic keys only at the handshake's end, after the client's Finished. RFC 8446 §7.1 has it send under them from its own Finished on, and the client reads them from there, so an alert refusing the client's Certificate, CertificateVerify or Finished was undecryptable. The patch switches them in `ssl_tls13_write_server_finished` and skips the second switch in `mbedtls_ssl_tls13_handshake_wrapup`, which would reset the record sequence number. A missing certificate was also alert 41 (no_certificate, SSL 3 only); it's 116 now.
  - **TLS 1.2:** `mbedtls_ssl_parse_certificate` returned `NO_CLIENT_CERTIFICATE` without pending an alert; the patch pends 40 (handshake_failure).
- **#1766:** 4.2.0-8 has no `tls_server_select`, `tls_server_refuse` or `tls_client_alpn`, and `tls_server_new` refuses flags 4. The refused-flags case of #1638 now tries 7, 8 and `REQUIRE_CERT | 4` without `client_ca` instead of 4.
- **4.2.0-9 as built:** server-api 40/40 (14 from 4.2.0-8, 15 for #1765, 11 for #1766), client-api 33/33, engine-api 19/19. The wasm grows by 2314 bytes (317142 to 319456).

## 4.2.0-10: NSS key log lines (homescoop#1774; 2026-10-23)

The base is homescoop origin/main 3617e1e0, with `host-run.sh` builds (emsdk 4.0.23), Node 26.11.1 and OpenSSL 4.0.3's `openssl s_client`.

- **The published 4.2.0-9** (`npm pack @ai-ecoverse/wasm-tls-engine@4.2.0-9`, sha256 08365fdc5b06ea75230d40d4a5a5af456dafc57c152a1cd6c6dc8eded8f594c3) fails `keylog.mjs` in its `before` hook, so all 12 cases are cancelled and `node --test packages/tls-engine/cert/lib/keylog.mjs` exits 1:

```text
AssertionError [ERR_ASSERTION]: 4.2.0-9 has no _tls_keylog
ℹ tests 12  ℹ pass 0  ℹ fail 0  ℹ cancelled 12
```

  Flag 8 isn't ignored there either: `tls_client_new(…, 8)` and `tls_server_new(0, 0, 0, 0, SELECT | 8)` return 0 with `TLS_BADARG`.
- **The 4.2.0-10 engine without the zeroing on drain** (the tail of the buffer left as it was) fails the drain case: `the buffer is zero after a drain`. **Without the zeroing in `tls_session_free`** it fails the same case at `no copy left: the drain zeroed the client's lines and tls_session_free the server's` (the freed session's lines are still in the heap). `ℹ pass 11  ℹ fail 1` each.
- **Refused-flag cases:** 8 is now `TLS_KEYLOG`, so the unknown-bit cases of `client-api.mjs` try 16 and `32 | NO_SNI` (was 8 and `16 | NO_SNI`) and 16 (was 8), and `server-api.mjs`'s #1638 case tries 16 (was 8).
- **4.2.0-10 as built:** keylog 12/12, server-api 40/40, client-api 33/33, engine-api 19/19. The wasm grows by 850 bytes (319456 to 320306).

## 4.2.0-11: EXPORTER_SECRET in the TLS 1.3 key log (homescoop#1799; 2026-10-24)

The base is homescoop origin/main c1d78bca, with a `host-run.sh` build (emsdk 4.0.23), Node 26.11.1 and OpenSSL 4.0.3's `openssl s_client`.

- **The published 4.2.0-10** (`npm pack @ai-ecoverse/wasm-tls-engine@4.2.0-10`, sha256 57be199745fe413c42c20b50b16ca351ee29850e03efda01909d7487684d0b29) logs four lines on TLS 1.3, where OpenSSL and Node log five. `node --test packages/tls-engine/cert/lib/keylog.mjs` fails every TLS 1.3 case, 14 of 19, and exits 1; the 5 that pass are TLS 1.2, the no-flag case and the flags case:

```text
✖ a server session over TLSv1.3: its lines are openssl s_client -keylogfile's for the same session
  AssertionError [ERR_ASSERTION]: one line per secret
  -   'EXPORTER_SECRET',
✖ a server session, TLS_AES_128_GCM_SHA256: five lines, each one Node tls.connect's keylog line
  AssertionError [ERR_ASSERTION]: the engine logs five lines on TLS 1.3 (TLS_AES_128_GCM_SHA256):
ℹ tests 19  ℹ pass 5  ℹ fail 14
```

- **The spec compares every line now:** `agree` used to drop the peer's lines with labels the engine didn't log, which is how 4.2.0-10 passed with OpenSSL's `EXPORTER_SECRET` left out. It now wants the engine's lines and the peer's to be the same set.
- **The cause:** Mbed TLS 4.2.0's export callback has no type for the exporter master secret. It derives it in the same step as the application traffic secrets, then exports those two. The engine now reads it from `session_negotiate->app_secrets` when the callback reports the server's application traffic secret (README, Key log lines), without patching Mbed TLS.
- **The #1041 rows** in `client-api.mjs` (a 255/256-byte name, an intermediate chain, FUTURE, trailing bytes, a 256-byte hostname for `tls_chain_verify`) are coverage: they pass on 4.2.0-10 too.
- **4.2.0-11 as built:** keylog 19/19, server-api 40/40, client-api 36/36, engine-api 19/19. The wasm grows by 83 bytes (320306 to 320389).

## 4.2.0-12: PKCS#8 keys encrypted with Camellia or ARIA (homescoop#1811; 2026-10-24)

The base is homescoop origin/main 578f69bf, with a `host-run.sh` build (emsdk 4.0.23), Node 26.11.1 and OpenSSL 4.0.3. The test keys in `cert/keys/` are throwaway keys made for this cert with `openssl genpkey` and `openssl pkcs8 -topk8 -v2 <cipher> -passout pass:'homescoop <cipher>'` (`homescoop rsa <cipher>` for the RSA ones); the plain keys weren't kept.

- **The published 4.2.0-11** (`npm pack @ai-ecoverse/wasm-tls-engine@4.2.0-11`, sha256 345080de593614a430bdbded81c3ccf9e01cbf35206b4ec0d23b80dea6f3c3a0) refuses every Camellia and ARIA key, with the right passphrase too, at `tls_leaf_import` and `tls_client_cert`, so `node --test packages/tls-engine/cert/lib/pkcs8.mjs` fails 20 of 29 and exits 1:

```text
✖ EC P-256, openssl pkcs8 -topk8 -v2 camellia128 (new): tls_leaf_import loads cert/keys/ec-camellia128.pem with its passphrase, …
  AssertionError [ERR_ASSERTION]: tls_leaf_import: -11904 PKCS5 - Requested encryption or digest alg not available
✖ EC P-256, openssl pkcs8 -topk8 -v2 camellia128 (new): tls_client_cert takes cert/keys/ec-camellia128.pem and a Node server requiring a client certificate verifies it
  AssertionError [ERR_ASSERTION]: tls_client_cert: -11904 PKCS5 - Requested encryption or digest alg not available
ℹ tests 29  ℹ pass 9  ℹ fail 20
```

  The 20 are the two rows of each of the eight Camellia and ARIA keys, the encrypted DER key (-15616 PK - Invalid key tag or value: the DER path tries the key as unencrypted after PBES2 refuses it), the wrong-passphrase row and the 1-in-256 row (the Camellia and ARIA keys give FEATURE_UNAVAILABLE, not PASSWORD_MISMATCH or the ASN.1 error), and the #1041 cross-type row (the keys don't parse, so it isn't TLS_BADARG). The 9 that pass are the six AES rows, the des3 row and the two configuration rows.
- **The configuration rows aren't vacuous:** the lists they pin were read from 4.2.0-11 (a client ClientHello's 40 suites, 13 groups and 9 signature algorithms; 24 suites a server session with an EC leaf accepts and 20 with an RSA leaf, out of 1279 codes offered one at a time), and 4.2.0-12 gives the same lists, so the patch changes no suite. They include Mbed TLS's Camellia and ARIA TLS 1.2 suites (0xc072, 0xc05c, …), which the patch doesn't touch.
- **The des3 row** passes on 4.2.0-11 too: 3DES stays unsupported (README), refused before decryption with the same error for the right and the wrong passphrase.
- **The cause:** PBES2's encryption-scheme table (`oid_cipher_alg` in `tf-psa-crypto/utilities/oid.c`) has only the AES-CBC OIDs. `mbedtls_cipher_info_from_type` returns Camellia's and ARIA's CBC ciphers in this build (`MBEDTLS_CAMELLIA_C` and `MBEDTLS_ARIA_C` follow from `PSA_WANT_KEY_TYPE_CAMELLIA`/`ARIA`, which TF-PSA-Crypto's default config sets, and `MBEDTLS_CIPHER_MODE_CBC` from `PSA_WANT_ALG_CBC_NO_PADDING`), and `pkcs5.c` decrypts with them through the same CBC/PKCS#7 path as AES: the rows with the right passphrase show it. `pbes2-camellia-aria.patch` adds the six OIDs.
- **4.2.0-12 as built:** pkcs8 29/29, and engine-api 19/19, client-api 36/36, server-api 40/40 and keylog 19/19 unchanged. The wasm grows by 136 bytes (320389 to 320525).

## 4.3.0-2: the client CA and cert flags chosen with the leaf (homescoop#2342; 2026-12-03)

For slicc-kernel#1537 (a CA per TLS context). The base is homescoop origin/main 61aba524, with a `host-run.sh` build (emsdk 4.0.23), Node 26.11.1 and OpenSSL 4.1.0's `openssl s_client`.

- **The published 4.3.0-1** (`npm pack @ai-ecoverse/wasm-tls-engine@4.3.0-1`, sha256 dff4c3d9f290be574d122bfacb987e19fcf89bc3cd9899717c3340a5f5b5ad09) has no `_tls_server_select2`. The #2342 select2 suite of `server-api.mjs` fails in its `before` hook, so its 9 cases are cancelled and `node --test packages/tls-engine/cert/lib/server-api.mjs` exits 1:

```text
✖ tls_server_select2: the client CA and cert flags chosen with the leaf, for this handshake only (homescoop#2342)
  AssertionError [ERR_ASSERTION]: 4.3.0-1 has no _tls_server_select2
ℹ tests 51  ℹ pass 42  ℹ fail 0  ℹ cancelled 9
```

- **Its `tls_server_select` keeps the first context's CA.** The two "tls_server_select is unchanged" rows pass on 4.3.0-1 and 4.3.0-2 alike. A session made with CA A and `REQUIRE_CERT` that selects context B's leaf still takes a client certificate from CA A, and refuses one from CA B with alert 48 (unknown_ca). So with 4.3.0-1, a context chosen at selection can't have a CA of its own.
- **The rows test the mechanism, not only the export.** The 4.3.0-2 engine with the `mbedtls_ssl_set_hs_authmode` and `mbedtls_ssl_set_hs_ca_chain` calls taken out of the certificate callback (the export kept, so the cases run) behaves as 4.3.0-1 does. All 9 select2 cases fail and the other 42 pass:

```text
✖ over TLSv1.3: two contexts, A (CA A, REQUIRE_CERT) and B (CA B, REQUIRE_CERT), on a session made with CA A and REQUIRE_CERT: each checks a client certificate against its own CA
  AssertionError [ERR_ASSERTION]: B, a certificate from CA B: ERR_SSL_TLSV1_ALERT_UNKNOWN_CA … SSL alert number 48
✖ over TLSv1.3: contexts with other client-auth settings: …
  AssertionError [ERR_ASSERTION]: A (clientCa 0, flags 0) on a REQUIRE_CERT session, no certificate: ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED … SSL alert number 116
ℹ tests 51  ℹ pass 42  ℹ fail 9
```

  With only `mbedtls_ssl_set_hs_ca_chain` taken out (the authmode still set), the REQUEST_CERT row tells the session's CA A from the selected CA B on both versions: a certificate from CA A, under B selected with `REQUEST_CERT` on a session made with CA A, must give `tls_verify_result` NOT_TRUSTED, and gives 0. That's the first assertion to fail in that row (`tls_verify_result 0: checked against CA B, not CA A`), and the build fails the same 9 cases.
- **The reference on `clientCa`:** without it (no `refs++` in `tls_server_select2`, no release in `session_free`), the lifetime case fails with `RuntimeError: memory access out of bounds`, because the handshake reads the store the caller freed. With the reference taken but never released, it fails at `the heap grew`: each of the 300 cycles leaks a roots.der store.
- **4.3.0-2 as built:** server-api 51/51 (40 before, plus 9 select2 cases and 2 unchanged-select cases), engine-api 19/19, client-api 36/36, keylog 19/19, pkcs8 29/29. The wasm grows by 214 bytes (324083, the published 4.3.0-1's, to 324297).

## The test keys and certificates are P-384 (2026-12-09; no engine change, no new negative)

The certs' own keys move from P-256 to P-384. The engine and 4.3.0-2 don't change, so there's no new negative: the published 4.3.0-2 is the build under test, and it has to pass.

- `lib/x509.mjs`: `makeCa` makes a P-384 CA and signs with ecdsa-with-SHA384; `selfSigned` defaults to P-384 (SHA-384). A P-256 signer still signs with SHA-256, and RSA with sha256WithRSAEncryption. The leaves, client certificates and servers that `client-api.mjs`, `server-api.mjs` and `pkcs8.mjs` generate are P-384.
- **P-256 stays where both curves matter:** the engine's own leaf (`tls_leaf_new`, the realm proxy's, checked by `engine-api.mjs` and `realm-proxy.mjs`) is P-256. `client-api.mjs`'s first case runs a P-384 and a P-256 server leaf over TLS 1.3 and 1.2. `server-api.mjs`'s key-forms case imports a P-256 leaf, where it imported a P-384 one before. Both HelloRetryRequest cases run with a brainpoolP256r1tls13 key share (P-256 offered) and with brainpoolP384r1tls13 (P-384 offered).
- **`cert/keys/ec-*.pem`** were remade the way 4.2.0-12 made them, as P-384 keys: `openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-384`, then `openssl pkcs8 -topk8 -v2 <cipher> -passout pass:'homescoop <cipher>'` (OpenSSL 4.1.0; PBKDF2 with hmacWithSHA256, 2048 iterations). The plain keys weren't kept. The RSA keys are unchanged.
- **The 1-in-256 passphrases** are, for each key, the first `wrong <n>` (n from 0) that Node refuses with something other than ERR_OSSL_BAD_DECRYPT and whose PBKDF2 and CBC decryption doesn't start with 0x30 (so Mbed TLS's first tag check fails): `wrong 22` (AES-256, decrypts to a2…), `wrong 29` (Camellia-256, 9d…) and `wrong 917` (ARIA-256, 72…). Each one's padding is a single 0x01 byte. The same search over the P-256 keys gives their `wrong 99`, `wrong 428` and `wrong 1268`. `not the passphrase` still gives ERR_OSSL_BAD_DECRYPT for all ten EC keys.

## Real public chains against roots.der, and the later comments' rows (homescoop#1041; 2026-12-21; no engine change)

The base is homescoop origin/main 92264cf4, Node 26.11.1 and OpenSSL 4.1.0. The published 4.3.0-2 (`npm pack @ai-ecoverse/wasm-tls-engine@4.3.0-2`, sha256 ef041df5ea7879f63c84bb195c35e2fb981ffdedf2363b793d78f1f74c1222ab) is the build under test and passes every spec: public-chains 31/31, client-api 42/42, server-api 62/62, pkcs8 31/31, engine-api 19/19 and keylog 19/19. These rows are coverage, so the negatives are older published versions that lack a call, broken roots.der files and fixtures, and one broken build.

- **The fixtures:** `cert/chains/*.pem` are the certificates each server sent to `openssl s_client -showcerts -sigalgs <RSA or ECDSA only>` on 2026-12-21, recorded once; `chains.json` holds each chain's path and its root's name, key and SHA-256, worked out with node:crypto against 4.3.0-2's roots.der. They are public certificates only (the first row checks that each file holds nothing but CERTIFICATE blocks). The spec serves them from 127.0.0.1 and dials nothing.
- **An RSA leaf under an ECDSA root:** of the 2502 currently valid intermediates in Mozilla's CCADB list, the only RSA key signed by an ECDSA one is e-Szigno RSA TLS Root CA 2025, cross-signed by e-Szigno TLS Root CA 2023 (P-521, in roots.der). kormany.hu sends that cross-sign under its RSA-2048 leaf. No other public CA issues RSA leaves from an ECDSA hierarchy, and none of 160 popular hosts asked for an RSA leaf served one.
- **Why the handshake stops after the Certificate:** no local server holds those leaves' private keys, so it can't sign a ServerKeyExchange or a CertificateVerify. It sends the recorded chain where a server would (TLS 1.3: ServerHello with its key share, then EncryptedExtensions and the Certificate under the handshake keys; TLS 1.2: ServerHello, Certificate), then a message the client doesn't expect there (Finished; ServerHelloDone). The client verifies the chain when the Certificate arrives, so a verified chain ends in UNEXPECTED_MESSAGE with alert 10 and tls_verify_result 0, and a refused one in X509 CERT_VERIFY_FAILED with its flags and alert 48 (unknown_ca) or 42 (bad_certificate).
- **The published 4.2.0-1** (sha256 52fe3181…) has no client sessions: the `before` hook fails and all 31 cases are cancelled (`4.2.0-1 has no client sessions`).
- **The published 4.2.0-4** (sha256 91e4a5fb…) verifies every recorded chain in a session on both versions and refuses the broken ones (23 pass), and fails the 8 `tls_chain_verify` rows (`this.m._tls_chain_verify is not a function`). So real chains verified before this cert too: it's a gap, not a fix.
- **roots.der without its RSA roots** (41 of 121 kept, the "empty but parseable for some families" case): 24 of 31 fail. The apple, both google, mozilla and kormany chains fail all four rows; letsencrypt.org fails its walk and its cross-sign rows (ISRG Root X1 is RSA). Only registry.npmjs.org's rows, the coverage row and the every-root row pass.
- **roots.der without its ECDSA roots** (80 kept): registry.npmjs.org's four rows fail (`roots.der: handshake -9984 … verify 0x8, alerts [48]`), and so does the walk of letsencrypt.org and kormany.hu. Their sessions still verify, through the cross-signs to ISRG Root X1 and Microsec e-Szigno Root CA 2009, as any client's would; the walk row is what pins the root.
- **Tampered fixtures:** one signature byte flipped in registry.npmjs.org's leaf and in www.mozilla.org's Root YR cross-sign fails those chains' rows: node:crypto's walk stops (`no served certificate continues the path`), and the engine refuses them (`handshake -9984 (X509 - Certificate verification failed …), verify 0x8, alerts [48]`).
- **A build without P-521** (4.3.0-2's tree, `#undef PSA_WANT_ECC_SECP_R1_521` added to `tls_engine_crypto_config.h`, a `host-run.sh` build): `tls_ca_add_bundle` adds 120 of the 121 roots, silently leaving out e-Szigno TLS Root CA 2023. The new specs fail the every-root row and kormany.hu's rows (`handshake -14848 (PK - Elliptic curve is unsupported …)`), 26 of 31 pass. The specs before this change pass that build, except pkcs8's pinned ClientHello groups: client-api's roots.der case only wants more than 100 roots. (A build without PKCS#1 v1.5 signatures, which every sha256WithRSAEncryption certificate needs, doesn't configure: ECDHE-RSA requires them.)
- **The later comments' rows:**
  - **RSA-8192 server certificates and roots, and an RSA-8192 client certificate over TLS 1.2:** the published 4.2.0-6 (sha256 76c76247…) fails the three cases: `an RSA-8192 leaf: PK - The pubkey tag or value is invalid (only RSA and EC are supported)` and `RSA-8192 PKCS#1 DER: -15104 PK - …`.
  - **The wildcard rows:** the `tls_chain_verify` one fails on 4.2.0-4 (no export), and the session one on 4.2.0-1 (no client sessions). The session row passes on every version with client sessions.
  - **The server-session rows** (expired and chained client certificates, the freed client_ca, the 200 handshakes, SNI and ALPN lengths): the published 4.2.0-7 (sha256 7996fdc2…) has no `tls_leaf_import`, so all 62 server-api cases are cancelled (`4.2.0-7 has no _tls_leaf_import`).
  - **The Camellia PEM and -v1 rows:** 4.2.0-7 fails both (`this.m._tls_leaf_import is not a function`), with 27 of pkcs8's 31. Every version that loads keys refuses these, so the rows pin a documented difference from Node. They test the scheme, not just any refusal: the same key with its `DEK-Info` relabelled AES-256-CBC gives -15232 (PK_PASSWORD_MISMATCH), not -4736 (-0x1280), and the key in `ec-pbe-sha1-3des.pem`, written again with `-v2 aes-256-cbc` and the same passphrase, loads (0) where the file gives -14720 (-0x3980).
- **The fixture keys** in `cert/keys/ec-pbe-*.pem` are one throwaway P-384 key written five times with OpenSSL 4.1.0's `openssl pkcs8 -topk8 -v1 <scheme> -passout pass:'homescoop pbe-…'` (the file's name without `ec-` and `.pem`; `-provider legacy -provider default` for the DES, RC2 and RC4 schemes); the plain key wasn't kept. `openssl pkey -provider legacy -provider default -passin …` reads each back to the same public key. The traditional PEM keys are made in the spec with Node's `KeyObject.export({ type: 'sec1' | 'pkcs1', cipher: 'camellia-256-cbc' })`.
- **`kernel-tls.mjs`** (the kernel path the comments asked for: slicc-kernel 1.205.11's node, from slicc-jsh 0.64.0, reaches both sides). It ran locally through `scripts/browser-cert/run.mjs` under `slicc-heavy`, with the harness's own headless Chrome. Both sides are on the kernel's loopback: node's `tls.createServer`, with curl and with node's `tls.connect` as clients. On 4.3.0-2 it passes, and `realm-proxy.mjs` still passes. **An empty wasm** (the 4.3.0-2 tarball with `dist/slicc-tls-engine.wasm` truncated to 0 bytes) and **the published 4.2.0-7** (no server sessions) both fail at the first row: `TLSv1.3: curl to node's tls.createServer: … ssl_handshake returned: (-0x0001) ERROR - Generic error, curl: (35) Send failure: Broken pipe`. Its refusal rows are its own negatives: curl trusting another CA (rc 60), a server requiring a client certificate refusing curl without one, and `tls.connect` refusing the chain with the bundled roots.der and another CA (SELF_SIGNED_CERT_IN_CHAIN, as Node says for an untrusted root that is sent) and another name (ERR_TLS_CERT_ALTNAME_INVALID). The kernel's node doesn't pin `minVersion`/`maxVersion` on either side (a TLSv1.2 pin still negotiates TLS 1.3), so the `tls.connect` rows accept either version, and the version rows use curl's `--tls-max`. The first head dialled a fake tailnet uplink instead, whose peer sent a recorded flight. That hung: the harness's TCP peer stops reading after its reply, and the client's alert write waits for it.
- `lib/x509.mjs`: `makeCa` takes `keyOptions` (an RSA-8192 root), and the key identifier reads DER lengths in long form too, so an RSA SubjectPublicKeyInfo gets the right SKI. EC P-256 and P-384 key identifiers are unchanged.

## 4.3.0-3: a session limited to TLS 1.2 or to TLS 1.3 (homescoop#2697; 2026-12-22)

The base is homescoop origin/main f3b8bcf4, with a `host-run.sh` build (emsdk 4.0.23), Node 26.11.1 as the peer.

- **The published 4.3.0-2** (`npm pack @ai-ecoverse/wasm-tls-engine@4.3.0-2`, sha256 ef041df5ea7879f63c84bb195c35e2fb981ffdedf2363b793d78f1f74c1222ab) can't be asked for a version: it has no `tls_version_flags` and refuses the bits, and the session it does make negotiates TLS 1.3 with a peer that speaks both (the two rows without a bit, which pass on it). `node --test packages/tls-engine/cert/lib/version-range.mjs` fails 18 of 21:

```text
✖ tls_version_flags is there and gives the two bits, 16 and 32
  AssertionError [ERR_ASSERTION]: 4.3.0-2 has no _tls_version_flags
✖ a client session with TLS_MAX_1_2 negotiates TLSv1.2 with a Node peer that speaks both
  AssertionError [ERR_ASSERTION]: 4.3.0-2: no client session with flags 16: tls-engine - bad argument (TLS_BADARG)
ℹ tests 21  ℹ pass 3  ℹ fail 18
```

- **A build that takes the bits and ignores them** (`conf_version_range` emptied) negotiates TLS 1.3 under a TLS 1.2 pin, as slicc-kernel's node does today when it drops `maxVersion`. 12 of 21 fail:

```text
✖ a client session with TLS_MAX_1_2 negotiates TLSv1.2 with a Node peer that speaks both
  AssertionError [ERR_ASSERTION]: flags 16, TLSv1.2,TLSv1.3
  +   772,
  +   'TLSv1.3',
  -   771,
  -   'TLSv1.2',
ℹ tests 21  ℹ pass 9  ℹ fail 12
```

- **Without the bits nothing changes.** With `crypto.getRandomValues` and `Date.now` replaced by fixed sequences, an engine client and an engine server were run against each other for every pair of flags from -1 to 15 (289 pairs, 144 of them handshakes, which is every combination released callers can pass). 4.3.0-2 and 4.3.0-3 send the same bytes, return the same results and refuse the same pairs in all 289.
- **4.3.0-3 as built:** version-range 21/21, and engine-api 19/19, client-api 42/42, server-api 62/62, keylog 19/19, pkcs8 31/31 and public-chains 31/31. The changed rows of client-api, server-api and keylog (64 and 128 as unknown bits) pass on 4.3.0-2 too.

## 4.3.0-4: the roots Mozilla removed (homescoop#2828; 2026-12-22)

Only `dist/roots.der` changes, from curl's cacert-2026-09-25.pem (121 roots) to cacert-2026-12-03.pem (113). `cert/chains/` gains a real chain to each of the eight roots that went, as `openssl s_client -showcerts` got it from the CA's own test site on 2026-12-22, and `removed-roots.pem`, those roots' certificates from the old bundle. Three of the test sites' leaves have expired (Buypass stopped issuing in October 2025, Certigna's ran out in September 2026), so each chain has its own `verifyAt`.

- **The published 4.3.0-3** (`npm pack @ai-ecoverse/wasm-tls-engine@4.3.0-3`, sha256 11aaf5ac04ba47b7abf668b79ca01bb4a91a976834ebc63baba18616f8cf990b) trusts all eight. `node --test packages/tls-engine/cert/lib/public-chains.mjs` fails 9 of 40, and the 31 rows from before pass:

```text
✖ the eight removed roots are recorded once each, and none is in roots.der, by SHA-256
  AssertionError [ERR_ASSERTION]: removed roots still in 4.3.0-3's roots.der
✖ quovadis-root-ca-1-g3.chain-demos.digicert.com (a rsa-2048 leaf under QuoVadis Root CA 1 G3, rsa-4096; Mozilla bug 2088266): …
  AssertionError [ERR_ASSERTION]: 4.3.0-3's roots.der
  +   flags: 0,
  +   ret: 0
  -   flags: 8,
  -   ret: 1
ℹ tests 40  ℹ pass 31  ℹ fail 9
```

- **The root is what decides:** each row also adds the removed root back to the same store, and the same chain then verifies from `tls_chain_verify` and in a session on both versions. So a row can't pass because its chain is broken or expired.

## 4.3.0-5: a current Emscripten and libc (2026-12-24)

The engine is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`, with `SLICC_EMCC_PLAIN=1`: it is an ES module without a file system, not a program for the kernel. `lib/memory.mjs` runs `scripts/stack-first.mjs` on the published 4.3.0-4 too, where it says `FAIL … the stack starts at 368976, the data at 1024; want the stack first`.

Mbed TLS's and TF-PSA-Crypto's own 151 test suites give the same results with both compilers, in the engine's configuration: of 51,892 tests, 40,816 pass, 11,062 are skipped and 14 fail.
