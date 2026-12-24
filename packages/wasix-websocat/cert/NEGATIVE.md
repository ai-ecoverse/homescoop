# Negative proof (wasix-websocat)

**Date:** 2026-10-16. The 4.0.0-alpha3-1 build from this recipe on main 35928284 (wasix-sysroot 2025.9.30-30, package.tgz `248cf42c…`) passes `frames`, `loopback` and `version` on slicc-kernel 1.95.0 (the floor) and on 1.102.6 (the root package.json pin), users enforce, and `test/uplink.mjs` on both. The negatives below are from the same recipe on wasix-sysroot -28 (2026-10-15). This is the package's first cert.

## Empty wasm

```
browser-cert: FAIL packages/wasix-websocat/cert/frames.mjs
browser-cert: FAIL packages/wasix-websocat/cert/loopback.mjs (crash at packages/wasix-websocat/cert/loopback.mjs:13)
Error: Error: WebAssembly.compile(): BufferSource argument is empty
browser-cert: FAIL packages/wasix-websocat/cert/version.mjs (crash at packages/wasix-websocat/cert/version.mjs:3)
prove-negative: ok — cert failed on bad wasix-websocat tarball (status 1)
```

## Without homescoop's mio patches

Built from this recipe with `mio/*.patch` left out (the wasix-org mio fork as published, package.tgz `09f51fa6…`). `version.mjs` still passes, since it opens no socket. The socket specs fail:

```
browser-cert: FAIL packages/wasix-websocat/cert/frames.mjs
AssertionError [ERR_ASSERTION]: an HTTP response:
browser-cert: FAIL packages/wasix-websocat/cert/loopback.mjs
AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
+ 'no exit within 30000 ms'
- 0
```

The server accepts the first connection and then blocks its only thread on the listener, because the fork opens blocking sockets (mio/0001). With mio/0001 alone, every client fails at once with `Operation in progress (os error 26)`: the non-blocking connect's EINPROGRESS is returned as an error (mio/0002).

## Through the uplink (`test/uplink.mjs`, the `ci` command)

- **Without the mio patches:** the first `ws://echo.test/` through the uplink never exits:
  ```
  AssertionError [ERR_ASSERTION]: ws:// through the uplink: no exit within 30 s
  ```
- **With mio/0001 and mio/0002 but not mio/0003:** ws://, wss:// -k and the strict wss:// refusal pass, but a refused uplink port isn't reported. The kernel refuses the non-blocking connect asynchronously, and the target's Rust std `take_error()` always answers `None`, so websocat writes to a dead socket and exits **0** with `ERROR … operation was canceled`. The spec wants rc 14 `Connection refused`.
- **The strict wss:// case** is itself the negative of `-k`: without `-k`, the throwaway CA is refused (rc 8, an invalid peer certificate). So chain verification is on, and the `-k` run proves only the handshake and framing.

## Subprocess specifiers (`subprocess.mjs`, 4.0.0-alpha3-2, homescoop#689)

Against the published 4.0.0-alpha3-1, which has no `0002` patch, on slicc-kernel 1.95.0 with users enforce: the `cmd:` server never exits. It waits for a connection and then panics in the wasix std's `process.rs` ("not implemented"):

```
browser-cert: FAIL packages/wasix-websocat/cert/subprocess.mjs
AssertionError [ERR_ASSERTION]: websocat -s 18110 cmd:tr a-z A-Z: no exit within 20 s
```

With `0002`, all three forms (`-s … cmd:`, `ws-l:… exec:cat`, `… sh-c:cat`) exit non-zero at once, with `exec:, cmd: and sh-c: are not supported on WASIX`.

## `--exec-after-listen` and `-x` subprocesses (4.0.0-alpha3-3, homescoop#709)

Against the published 4.0.0-alpha3-2 (no `0003`), on slicc-kernel 1.95.0 with users enforce, `subprocess.mjs` fails at `--exec-after-listen`. The command runs (`hi` is printed), and then websocat aborts in tokio's I/O driver (rc 134, `unexpected error when polling the I/O driver … I/O error`):

```
browser-cert: FAIL packages/wasix-websocat/cert/subprocess.mjs
AssertionError [ERR_ASSERTION]: The input did not match the regular expression /--exec-after-listen is not supported on WASIX/. Input:
'hi\n' + 'Using --binary mode by default\n' + …
```

With `0003`, `--exec-after-listen` exits non-zero before it listens, and `-x` scripts calling `execute()`, `execute_for_status()` or `system()` fail with `subprocesses are not supported on WASIX`, with no abort.

## On slicc-kernel 1.94.0

Without WASIX epoll and eventfd (slicc-kernel#674, in 1.95.0), every invocation, `--version` included, aborts with `Failed building the Runtime: Os { code: 52, kind: Unsupported, message: "Function not implemented" }`. Hence `engines.slicc-kernel >=1.95.0`.

4.0.0-alpha3-9.1 raises the floor to 1.195.29, for wasix-sysroot -49.

## The specs aren't vacuous

- `version.mjs`: the exact version line, plus the installed notices' tokio, rustls, ring, webpki-roots, patched mio, wasix-org Rust std and wasix-sysroot sections.
- `loopback.mjs`, as cone:
  - exact text echoes;
  - 1 MiB and 16 MiB binary round trips compared byte for byte;
  - five concurrent clients, each with its own echo;
  - a refused port's rc 14 and message;
  - without an exit, rc 21 (os error 44) for a name and rc 14 `Network unreachable` for an outer address, both within 10 s.
- `frames.mjs` reads the raw server bytes:
  - 101 with the RFC 6455 accept key for the RFC's sample nonce;
  - `8a 04 "ping"` for a ping;
  - `88 02 0f a0` for close 4000;
  - `81 02 "hi" 88 02 03 e8` for a text frame and then close 1000.

## 4.0.0-alpha3-6: the allocator refresh (homescoop#1287, 2026-10-20)

The published 4.0.0-alpha3-5 passes the new stress row's traps check: 6 × 16 MiB and 6 × 32 MiB piped round trips, 0 traps, on slicc-kernel 1.134.3. The trap is a V8 race (slicc-kernel#1172) seen at 5–12% of rounds under heavier allocation (azw9's canary, wasi-pnpm's loop), so the row is a guard, not a negative.

The package isn't sized. A first alpha3-6 linked a 128 MiB initial heap from alpha3-5's measured 20–94 MiB, and in CI (run 39373006444's successor) its client peaked at 156–170 MiB and its idle server at 128 MiB. wasix-libc v2026-07-03.1's dlmalloc has `try_init_allocator` commented out, so malloc never uses the pages between `__heap_base` and the initial size: on this sysroot a larger initial heap only adds memory. websocat stays on the threaded-heap allowlist for that reason.

## 4.0.0-alpha3-7: exit codes and stderr logs (homescoop#696, #1023, #868, 2026-10-20)

The published 4.0.0-alpha3-5 against -7's `cert/exit-codes.mjs` (slicc-kernel 1.134.3, users enforce): **FAIL, 10 of 14 assertions.** The bind failure, the missing `readfile:` and the read-only `writefile:` all exit 0, with their log lines on stdout. The refused connect exits 14, but its "Connection refused" is on stdout, not stderr. -6 differs from -5 only in 0004 (the allocator), so it behaves the same. A local -7 build (scripts/host-run.sh) passes the spec and the rest of the suite.

## 4.0.0-alpha3-8: RUST_LOG (homescoop#1421, 2026-10-21)

The published 4.0.0-alpha3-7 against -8's `cert/exit-codes.mjs` (slicc-kernel 1.134.3, users enforce): **FAIL, 2 of 19 assertions.** `RUST_LOG=debug` logs no DEBUG line, and `RUST_LOG=off` still prints the WARN and ERROR lines of a failing `readfile:`. 0005's `fmt().with_writer(stderr).init()` dropped the RUST_LOG `Targets` filter that `fmt::init()` sets up without the env-filter feature. 0006 restores it beside the stderr writer.


## The allocator-refresh guard and RUST_LOG rows (homescoop#1359, #1859, 2026-12-22)

Cert only: the published 4.0.0-alpha3-8 is certified as is. The older versions below fail the new specs in the `cert` job (`negatives` in `meta.json`), and were checked by hand first.

- **`alloc-refresh.mjs`** reads the installed `bin/websocat.wasm` on the host. Run against the npm tarballs' wasm with a stub context: 4.0.0-alpha3-4 and -5 have 0 sites of `i32.const 0; memory.grow 0; drop` and fail (`0004's allocator refresh is linked: 0 sites …, at least 32`). -6 has 58 in 14 functions, -7 68 and -8 67, in 17 functions, and they pass. binaryen's `wasm-dis` agrees: -8 has 68 `memory.grow`, 67 of them `(i32.const 0)`, and -5 one, which isn't. Every site is followed by `drop`, and every function with one also reads `memory.size`.
- **`rust-log.mjs`** on slicc-kernel 1.134.3's Node entry, users enforce, with the cert's wasm-bash and wasm-coreutils pins: -8 passes all five rows. -7 fails all five (`rust-log: failed rows: error-level, per-target, unparsable, binary-debug, binary-trace`): its level is fixed at INFO, so `RUST_LOG=error` and both per-target directives still print the WARN and ERROR lines, `RUST_LOG=websocat=loud` prints them too instead of the `Ignoring` line, and `-b` under debug or trace logs nothing on stderr. -6 fails them too. Its failing `readfile:` exits 0, and its log lines go to stdout. Under `-b`, the 1 MiB sent comes back as 1,071,011 bytes with 79 log lines with `RUST_LOG=debug`, and as 1,246,423 bytes with 1,114 lines with `RUST_LOG=trace`.

## 4.0.0-alpha3-9: current TLS crates (homescoop#2848, 2026-12-22)

rustls-webpki 0.103.15 → 0.103.16, webpki-roots 1.0.9 → 1.0.12 and serde_json 1.0.154 → 1.0.157, in `Cargo.lock` only. The first two decide which servers websocat trusts for `wss://`: the private keys of eight emSign intermediates are public (RUSTSEC-2026-0381, -0382).

- **`tls-trust.mjs`** reads the installed package on the host. The published 4.0.0-alpha3-8 fails it on the three crate versions, on the emSign ECC Root CA - G3 key in its root store, and on all eight compromised keys missing from the distrust list (`negatives` in `meta.json`). ISRG Root X2, which must be there, is found in -8 too, so the search works. 
- **The compromised key over `wss://` (`test/uplink.mjs`, offline):** the server sends a throwaway leaf that names `EM DV TLS CA - G3B` as its issuer, followed by that intermediate's real certificate. rustls-webpki looks at the key before it checks signatures and dates, so the row needs neither the leaf keys, which aren't public, nor a leaf that expires. The three rows below want `CertDistrusted`. The first two chains are from `chains.zip` on emudhra.we-have-a-problem.com, without their leaves (`test/emsign-dv-g3b*.pem`).

  | Who issued the intermediate | 4.0.0-alpha3-8 | 4.0.0-alpha3-9 |
  | --- | --- | --- |
  | emSign, up to emSign ECC Root CA - G3 | `BadSignature`: it accepts the issuer and fails only on the throwaway leaf | `CertDistrusted` |
  | AAA Certificate Services | `UnknownIssuer` | `CertDistrusted` |
  | a CA in the root store (the copy with the test CA's key) | `BadSignature`, as in the first row | `CertDistrusted` |

  AAA Certificate Services isn't in webpki-roots 1.0.9 to 1.0.12, because Mozilla doesn't trust it for websites any more. So -8 refused those chains too. The third row shows that the key alone is enough when the root is trusted.
- **A trusted certificate (`test/uplink.mjs`):** websocat has no option for a private CA, and it doesn't read `SSL_CERT_FILE`. The good case therefore runs a copy of the wasm in which the test CA's public key replaces ISRG Root X2's (97 bytes). The rest of the file is the shipped one. That copy accepts the test CA's certificate without `-k`, and refuses another CA's and another host name. The unchanged wasm refuses the same certificate. -8 passes these rows as well: they guard the crate update, they aren't a negative.

### DigiCert Trusted Root G4

websocat is stricter than Firefox here until about April 2027. Mozilla ended this root's trust for websites on 2026-11-05 (bug 2088266), webpki-roots 1.0.12 followed on 2026-11-10, and on 2026-11-13 Mozilla restored it for certificates issued up to 2026-09-14 (bug 2092662). webpki-roots is generated from the CCADB report, which still lists the root for email only. A server with such an older certificate is refused with `UnknownIssuer`. The other roots that 1.0.10 to 1.0.12 drop are gone from Mozilla's website list as well.

### Advisories that stay in the lockfile

Checked against OSV on 2026-12-22, for all 202 packages in `Cargo.lock`.

- **tokio 1.47.0+wasix.1** (RUSTSEC-2026-0386, `AsyncFd::new` and its variants): not reachable. websocat uses `AsyncFd` only for `async-fd:` and `open-fd:`, in `unix2.rs`, which is `cfg(unix)`; so is tokio's `AsyncFd` itself. The WASIX target isn't `unix`, and both specifiers exit 1 with `Function not found: async_fd`. No WASIX fork of tokio is newer.
- **lru 0.16.4** (RUSTSEC-2026-0253, `pop()` with a key whose `Drop` panics): not reachable. Only websocat's `udp-server:` uses it, with `SocketAddr` keys, which have no `Drop`. The fix is in 0.18.2, which websocat's `lru = "0.16.0"` doesn't accept.
- **openssl 0.10.72+wasix.1** and **rustix 1.1.5+wasix.1**: never compiled. both come with websocat's `ssl` feature (native-tls), which is off. The WASIX registry has no newer fork of either.

## 4.0.0-alpha3-9.1: a sized heap (homescoop#1882, 2026-12-23)

wasix-sysroot -34 → -49, whose malloc uses the initial memory, and 64 MiB of it. The published 4.0.0-alpha3-9 fails `stress.mjs`: its server has 1,728 KiB (`negatives` in `meta.json`). The same build without the initial heap peaked at 50 MiB in the clients of 12 rounds in CI.
