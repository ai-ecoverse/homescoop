# Negative proof (wasix-bind)

## 9.20.29-1: new package (homescoop#1282)

**Date:** 2026-10-20. slicc-kernel 1.134.3, users enforce, the cert uplink
(TCP, no UDP). New package, so it needs a human cert and is not in
`scripts/ci-certified.json`. The good build passes both specs on wasix-sysroot
2025.9.30-34 and on -39 (the recipe's pin); the mutant below is the -34 build.

## Empty wasm (spec not vacuous)

`prove-negative.mjs --users enforce` empties `bin/dig.wasm`, `bin/host.wasm`
and `bin/nslookup.wasm`: FAIL, 2 of 2 specs.

```text
Error: WebAssembly.compile(): BufferSource argument is empty
```

## Upstream dighost.c (no TCP retry when UDP can't leave)

The same build with `bin/dig/dighost.c` as ISC ships it, so only
`configure`'s static-build check is patched. `checklist.mjs --soft`: FAIL,
58 of 80 assertions. Every query without `+tcp` waits out its read timeout
and gives up:

```text
dig +tries=1 @100.100.100.100 example.test: rc=9
dig took 5068 ms
;; communications error to 100.100.100.100#53: timed out
TCP dial to the tailnet resolver                       (no dial in the uplink log)
dig +short @100.100.100.100 example.test MX: rc=9
host example.test 100.100.100.100: rc=1
```

The `+tcp`, `-v`/`-V`/`-version`, refused-server and bad-option cases pass on
both builds; `users.mjs` (dig over UDP-then-TCP, host) fails on it too.

## The send-only retry (#1370)

The PR's first build retried over TCP only when the UDP *send* failed. For an
address no uplink routes, UDP already fails at setup. That build against
this checklist: FAIL, 3 of 89 assertions, all of them in the unrouted case:

```text
dig +tries=1 @192.0.2.53 example.test
;; UDP setup with 192.0.2.53#53(192.0.2.53) for example.test failed: network unreachable.
;; no servers could be reached          (no TCP retry)
```

## 9.20.29-2: dig +nssearch over TCP (homescoop#1379; 2026-10-20)

`checklist.mjs` on npm's `@ai-ecoverse/wasix-bind@9.20.29-1` (slicc-kernel 1.134.3, users enforce) fails 8 of 98 assertions. That count includes the #1370 unrouted-resolver row added after -1. The new rows fail as follows:

- `dig +time=2 +tries=1 +nssearch @100.100.100.100 nss.test` gives `;; NS servers could not be reached`, rc 9.
- `+tcp +nssearch` fails the same way.

There were two causes:

1. The patch skipped the TCP retry when `ns_search_only` was set.
2. Upstream's `send_done()` calls `nssearch_next()` after every NSSEARCH send. For the last (or only) query, `check_if_queries_done()` excludes that query, finds nothing else pending, and reports failure before its answer arrives. Over TCP the answer always arrives after the send. So even `+tcp +nssearch` (#1379's workaround) failed against a zone whose NS name resolves; #1379's own repro never got that far.

9.20.29-2 retries `+nssearch` over TCP, and calls `nssearch_next()` from `send_done()` only when there is a next query. This build passes checklist.mjs and users.mjs on the same kernel.

## 9.20.29-2: the kernel's DNS stub, no server argument (homescoop#1282; 2026-10-20)

The same 9.20.29-2 build on slicc-kernel 1.134.3 fails the no-server rows of `checklist.mjs` (19 of 116 assertions). `/etc/resolv.conf` doesn't exist there, and `host host.slicc.internal` is rc 1, because BIND asks 127.0.0.1, where nothing listens. On 1.137.0 (sk#1244, the stub on 127.0.0.53 and a default `/etc/resolv.conf`) all of checklist.mjs and users.mjs pass. The cert kernel moves to 1.137.0, and the harness passes the uplink's `nameserver` (`cert/meta.json` `"uplink": {"nameserver": "100.100.100.100"}`) so the stub forwards public names to the dnsFake. `engines` stays `>=1.96.0`, since an explicit server still works there.


## 9.20.29-3: dig +nssearch exits when the last NS query fails after another answered (homescoop#1475; 2026-10-21)

`checklist.mjs` on npm's `@ai-ecoverse/wasix-bind@9.20.29-2`, users enforce, `--soft`:

- slicc-kernel 1.143.4 (npm `latest`, the new `extra_kernels` entry): FAIL, 40 of 228 assertions;
- slicc-kernel 1.137.0 (the cert kernel): FAIL, 28 of 228 assertions.

Every failure is in the new `+nssearch` rounds. dig queries the NS servers in a random order, so the count varies from run to run. Each failing round printed the good server's SOA line and then hung until `timeout 10` killed it:

```text
nss2.test round 4: rc=124
SOA ns1.nss2.test. hostmaster.nss2.test. 2026102002 7200 3600 1209600 300 from server 100.100.100.100 in 1 ms.
;; Connection to 100.64.9.9#53(100.64.9.9) for nss2.test failed: connection refused.
nss2.test round 4 took 10065 ms
nss5.test round 2: rc=124   (100.64.9.10 never answers the dial: "failed: timed out." after +time=1)
```

The cause is upstream's `nssearch_next()` (`bin/dig/dighost.c`). When the last query in the list fails to connect (`tcp_connected()`, or `udp_ready()`), and an earlier server has already answered (`ns_search_success`), it only detaches the query and the lookup. The earlier answer's `clear_current_lookup()` had returned early ("still have a worker"). So nobody clears the lookup and dig never exits. 9.20.29-3 handles this the way `recv_done()` does for a failed read: once no other query is pending, it cancels and clears the lookup either way, and it reports "NS servers could not be reached" (rc 9) only if no server answered. The same build passes `checklist.mjs` and `users.mjs` on 1.137.0 and on 1.143.4, where every round takes 90–130 ms (refused) or about 1.1 s (the dial that doesn't answer, `+time=1`).

## 9.20.29-3: users.mjs sets up its own /etc/resolv.conf (homescoop#1476; 2026-10-21)

The 1.137 rows of #1476 were fixed in PR #1470 before 9.20.29-2 was published (head ef38c0d2: the no-server rows assert the kernel's `nameserver 127.0.0.53`). What was left: `users.mjs` asserted that `/etc/resolv.conf` was the kernel's default, so it passed only if `checklist.mjs` had run first and restored the file. On slicc-kernel 1.143.4, with a spec before it that leaves root's `nameserver 100.100.100.100` in `/etc/resolv.conf` (what a checklist crash inside its try block would leave), the -2 `users.mjs` fails 2 of 22 assertions:

```text
users.mjs:43: the kernel's default /etc/resolv.conf is unchanged: nameserver 100.100.100.100
```

The new `users.mjs` passes that same run. Root writes its own `/etc/resolv.conf`, alice can't overwrite it, alice's and bob's `dig` with no server use it, and root then puts the previous file back. `checklist.mjs` now copies the kernel's file aside and restores it byte for byte, where it used to re-type it with `printf`.

## 9.20.29-4: OpenSSL 3.5.10, a sized heap, nssearch coverage (homescoop#2461, #1880, #1604; 2026-12-19)

npm's `@ai-ecoverse/wasix-bind@9.20.29-3` and `9.20.29-2` against 9.20.29-4's specs, slicc-kernel 1.195.29 (the new cert kernel), Chromium, users enforce, `--soft`. A local build of this branch (wasix-sysroot 2025.9.30-46, wasix-openssl 3.5.10-1, 32 MiB initial memory) passes all four specs on 1.195.29 and on 1.205.3, the new `extra_kernels` entry.

- **`openssl.mjs` (#2461):** 9.20.29-3 FAILs 6 of 14 assertions. Every `bin/*.wasm` holds `OpenSSL 3.5.9 29 Sep 2026`, `package.json` says `"openssl": "@ai-ecoverse/wasix-openssl@3.5.9-4"` and `THIRD-PARTY-NOTICES.md` has `## OpenSSL 3.5.9 (@ai-ecoverse/wasix-openssl 3.5.9-4), Apache-2.0`. 9.20.29-4 holds `OpenSSL 3.5.10 1 Dec 2026` in all three. `dig -v`, `host -V` and `nslookup -version` print only BIND's version (`DiG 9.20.29`), and there is no `named` in this package, so the spec reads the linked library's `OPENSSL_VERSION_TEXT`.
- **`stress.mjs` (#1880, #1287):** 9.20.29-3 FAILs 5 of 52 assertions. Its modules link 8.875 MiB (`nslookup.wasm` 8.9375 MiB), not the recipe's 32 MiB, and every `dig` and `host` grows to a VmSize of 28,544 kB. 9.20.29-4 stays at 32,768 kB in every run. Both give 0 wasm traps and answer every lookup: the race (slicc-kernel#1172) needs heavier allocation to show, so the trap count is a guard, and the failing assertions are the heap's.
- **How the peak was measured:** this branch's build at the unsized 8.875 MiB, relinked with `scripts/wasm-refresh-malloc.c` wrapping the malloc family (`WASIXCC_LINKER_FLAGS`), and `WASIX_BIND_HEAP_MEASURE=1`. Over 2 rounds of `stress.mjs`, malloc's highest block end (`HOMESCOOP_WASM_PEAK`, written by the allocating thread) was 26.4 MiB at the wrapper's 4 MiB steps, for every `dig` batch and every `host` run. A scratch copy of the wrapper with 1 MiB steps gave 27.0 MiB (memory 27.06 MiB) for one `dig`, one `host`, 8 `host` runs and a `dig -f` of 60 lookups alike. VmSize peaked at 27.875 MiB in all of them. So the footprint doesn't depend on how many lookups run; `dig -v`, which looks nothing up, stays at 10.4 MiB. Hence 32 MiB: the stress rows stay in it, and a lookup that needs more grows the memory under -39's allocator refresh. The measurement link isn't in the published build.
- **`checklist.mjs`, the #1604 rows:** 9.20.29-3 passes them all (they cover its #1475 fix). 9.20.29-2 FAILs 50 of 340 assertions, 22 of them in the new rows. `dig +tcp +nssearch nss4.test` hung in 4 of 8 rounds, and `host -W 1 -C nss2.test 100.100.100.100` in 7 of 8, until `timeout 10` killed them (rc 124, about 10,050 ms). The other 28 are #1475's own rounds. The all-failing zone, `nss6.test`, gives rc 9 with `;; NS servers could not be reached` on 9.20.29-2 as well: with no answer, upstream's `nssearch_next()` already clears the lookup. That row is a guard.
- **The sysroot move (-39 to -46) and the kernel floor:** every 9.20.29-3 row passes unchanged on 9.20.29-4. From -45 on, the sysroot links `slicc.posix_spawn1` into `posix_spawn`, and libuv's process code (`libuv.a` is the only archive in the link that calls `posix_spawn`) is linked into all three modules, so they import it, as 9.20.29-3 imports `proc_spawn3` (`kernel-import-floor: PASS … 3 import slicc.posix_spawn1 (floor 1.195.29)`). `engines.slicc-kernel` moves from `>=1.96.0` to `>=1.195.29`, and the cert kernel moves from 1.137.0 to 1.195.29.

## 9.20.32-1: BIND 9.20.32's message parser (homescoop#2848; 2026-12-22)

`cert/messages.mjs` on npm's 9.20.29-4 (`negatives` in `cert/meta.json`, run by the `cert` job): FAIL, `a URI record with an empty target is malformed`. 9.20.29 accepts the record and prints it in its ANSWER section. Since 9.20.30 the record is a parse error, so dig prints `;; Warning: Message parser reports malformed message packet.` and leaves it out. The version rows of `checklist.mjs` fail on 9.20.29-4 as well (`DiG 9.20.29`).

`patches/bind-9.20.32-wasix.patch` is 9.20.29's patch with the line numbers of 9.20.32; the changed lines are the same.
