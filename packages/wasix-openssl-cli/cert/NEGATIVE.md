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
runs the first in the browser.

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
