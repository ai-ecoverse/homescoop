# Negative: patches/0001 (speed's loops watch the clock)

The kernel delivers a signal to a WASIX program at its next system call.
`openssl speed` stops each measurement with `alarm()` and a `SIGALRM`
handler that clears `run`, and its loops make no system call, so without
0001 the handler never runs and the first measurement never ends.

The same configuration built from the unpatched tree (3.5.9's
`apps/speed.c`), on slicc-kernel 1.186.0's Node entry, `createNodeKernel()`:

```text
$ timeout 20 openssl speed -seconds 1 -bytes 1024 sha256; echo "rc=$?"
Doing sha256 ops for 1s on 1024 size blocks:
rc=124
```

The command printed its first line and nothing more until `timeout` killed it
after 20 s (22 s in all). With 0001, test/kernel.mjs's `speed ends on its own`
case runs `speed -seconds 1 -bytes 1024 sha256` and `speed -seconds 1 -elapsed
ecdsap256` in about 3 s together, in both runtimes, and cert/checklist.mjs
runs the first in the browser. Since 2026-12-09 the second is `speed -seconds 1
-elapsed ecdsap256 ecdsap384`, so a P-384 sign and verify loop has to end on
its own too. The whole case then takes 5.5 s and 6.2 s on CI (the two
runtimes).

# Negative: the version -a row (3.5.10-1)

`cert/checklist.mjs` and `test/kernel.mjs` no longer name a version or a
date. `cert/lib/release.mjs` builds the exact first three lines of
`openssl version -a` from `recipe.yaml`'s version and the release date the
command prints: the same version and date for the command and the library,
`built on:` that date at 00:00:00 UTC (`build.sh` sets `SOURCE_DATE_EPOCH`
from `VERSION.dat`'s `RELEASE_DATE`), and `platform: linux-generic32`. The
next OpenSSL bump needs no cert or build.sh edit.

The published 3.5.9-1 (npm), `test/kernel.mjs --mode sync --only version` on
this Mac:

```text
+ 'OpenSSL 3.5.9 29 Sep 2026 (Library: OpenSSL 3.5.9 29 Sep 2026)\n' +
+   'built on: Tue Sep 29 14:10:08 2026 UTC\n' +
- 'OpenSSL 3.5.10 29 Sep 2026 (Library: OpenSSL 3.5.10 29 Sep 2026)\n' +
-   'built on: Tue Sep 29 00:00:00 2026 UTC\n' +
```

The PR's first build (Renovate's head 6aa1dd52, 3.5.10 still built with
3.5.9's `SOURCE_DATE_EPOCH`, CI artifact host-wasix-openssl-cli-pr2456):

```text
  'OpenSSL 3.5.10 1 Dec 2026 (Library: OpenSSL 3.5.10 1 Dec 2026)\n' +
+   'built on: Tue Sep 29 14:10:08 2026 UTC\n' +
-   'built on: Tue Dec  1 00:00:00 2026 UTC\n' +
    'platform: linux-generic32\n'
```

`scripts/test/wasix-openssl-release-date.test.mjs` keeps both, and the near
misses (a version prefix such as 3.5.1 or 3.5.100, another library date,
another platform).

# Negative: typing on a terminal too early (homescoop#2458, 3.5.10-1)

`test/kernel.mjs`'s `s_client on a terminal` case typed `GET / HTTP/1.0` as
soon as the first `verify return:1` showed. That line is the CA's
(depth=1), so the echo could land in the middle of the leaf's line. CI run
48105662869 (this PR at 910ef6e5, `createNodeKernel({ blocking: 'async',
emscripten: 'kernel' })`) printed `depth=0 CN=tlGET / HTTP/1.0` and then
`s.test`, and the exact chain assertion failed. The HTTP exchange itself had
worked (200, TLS 1.3, verify 0).

The steps now come from `cert/lib/terminal.mjs`:
- `sClientWwwSteps()` waits for the leaf's `depth=0 CN=tls.test` and its
  `verify return:1` before it types anything.
- `passPhraseSteps()` waits 300 ms after each `Enter PEM pass phrase:`
  prompt before typing. OpenSSL's UI prints the prompt first and turns the
  echo off afterwards, so a pass phrase typed in between is echoed. Codex's
  review of 910ef6e5 saw this once in a full local Node run. The browser
  checklist's pty row uses the same steps.

`scripts/test/wasix-openssl-cli-terminal.test.mjs` drives the harness's own
`ptySession` with a fake terminal that echoes while echo is on:
- **s_client:** the old steps split the chain, and the new ones keep it whole,
  with the request's echo after the leaf's line.
- **pass phrase:** the old steps show `sekrit`, and the new ones don't.
- **static check:** neither spec types inline.

On this Mac, the 910ef6e5 artifact with the new steps passed both cases in
both runtimes three times over (`--only 'a pass phrase,s_client on a
terminal'`).

# Negative: the roots Mozilla removed (homescoop#2828, 3.5.10-2)

`etc/ssl` moves from curl's cacert-2026-09-25.pem to cacert-2026-12-03.pem,
which leaves out eight roots. The published 3.5.10-1 still trusts them. The
`cert` job runs `cert/checklist.mjs` on it (`negatives` in `cert/meta.json`),
and it has to fail with `QuoVadis Root CA 1 G3: quovadis.pem: OK`, where
3.5.10-2 says `error 19 at 2 depth lookup: self-signed certificate in
certificate chain`.

`test/kernel.mjs --mode sync --only 'removed roots'` on the npm tarball
(sha256 8134edeb8b55c6968eec87bfc0cb794e480df1b89cefae2cec797a63b43ca262),
slicc-kernel 1.208.0's Node entry:

```text
AssertionError [ERR_ASSERTION]: removed roots in etc/ssl/cert.pem, by SHA-256
+   'Buypass Class 2 Root CA',
+   'Buypass Class 3 Root CA',
+   'QuoVadis Root CA 1 G3',
+   'QuoVadis Root CA 3 G3',
+   'Certigna Root CA',
+   'emSign ECC Root CA - G3',
+   'emSign Root CA - C1',
+   'emSign ECC Root CA - C3'
```

Both specs also give the removed root with `-CAfile`: the same chain is then
OK, so it is the missing root that refuses it.
