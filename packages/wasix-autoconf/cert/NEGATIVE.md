# Negative proof (wasix-autoconf)

## 2.72.0-6: autom4te needs grep (homescoop#470, 2026-10-16)

`cert/checklist.mjs` against the published 2.72.0-6 (slicc-kernel 1.100.4, users enforce): FAIL at its third assertion.

```text
autom4te --version without grep: rc=1
--- stderr
sh: line 1: grep: command not found
autom4te: error: need GNU m4 1.4 or later: m4
```

autom4te's probe for GNU m4 ran `m4 --help </dev/null 2>&1 | grep reload-state` through the shell, so without grep in the realm autom4te, and aclocal (`aclocal: error: autom4te failed with exit status: 1`), autoconf and autoreconf through it, refused the wasix-m4 they had. 2.72.0-7's build.sh matches `m4 --help` in Perl.

The same spec passes on the 2.72.0-7 build (`host-run.sh wasix-autoconf`).

## 2.72.0-9: licence texts (homescoop#565, 2026-10-16)

`cert/licence.mjs` against the published 2.72.0-8: FAIL, `package/LICENSE has no GPLv3 text, which 40 files name`. Its LICENSE was upstream's `COPYING` (GPLv2) alone, because `build.sh` passed `COPYING` and `COPYINGv3` to `homescoop_stage_license`, which copies only the first file that exists. The GPLv3 text and the Autoconf Configure Script Exception were missing, although package.json declares GPL-3.0-or-later. 2.72.0-9's LICENSE holds all three texts.

## 2.72.0-11: pin bump, no NEGATIVE (homescoop#864, 2026-10-21)

2.72.0-11 changes only the pins: wasix-m4 1.4.20-4 → 1.4.20-7 (homescoop#1557's rebuild on sysroot -40) and wasix-perl 5.42.0-18 → 5.42.0-21, plus a plain description. Autoconf's scripts and data are the same build as 2.72.0-10, and no behaviour changes, so there is no new negative: `cert/checklist.mjs` and `cert/licence.mjs` run unchanged against the new peers (cert/meta.json needsInstall, with wasix-automake 1.17.0-13). The cert kernel moves from slicc-kernel 1.100.4 to 1.132.1, because wasix-perl 5.42.0-21 declares engines.slicc-kernel >=1.120.0 (wasix-perl's own cert runs on 1.132.1).

## 2.72.0-12: pin bump, no NEGATIVE (homescoop#864, 2026-10-22)

2.72.0-12 changes only the wasix-perl pin: 5.42.0-21 → 5.42.0-22 (homescoop#1632's rebuild on wasix-sysroot -42, a sized heap). wasix-m4 stays at 1.4.20-7. Autoconf's scripts and data are the same build as 2.72.0-10, and no behaviour changes, so there is no new negative: `cert/checklist.mjs` and `cert/licence.mjs` run unchanged against the new peers (cert/meta.json needsInstall, with wasix-automake 1.17.0-14). The cert kernel stays at slicc-kernel 1.132.1: wasix-perl 5.42.0-22 still declares engines.slicc-kernel >=1.120.0, and its own cert runs on 1.132.1.

## 2.72.0-13: kernel floor, and the other tools (homescoop#2441, #972, 2026-12-22)

2.72.0-13 declares `engines.slicc-kernel` `>=1.120.0`, the floor of the wasix-perl 5.42.0-24 it now pins. Autoconf's scripts and data are the same build as 2.72.0-10.

**`cert/floor.mjs`** fails on the published 2.72.0-12 (`negatives` in cert/meta.json, so the `cert` job runs it):

```text
wasix-autoconf 2.72.0-12 declares no engines.slicc-kernel, so its manifest claims every kernel
```

On slicc-kernel 1.119.2, `autoconf --version` is refused with rc 126 either way. 2.72.0-12 says `perl: @ai-ecoverse/wasix-perl@5.42.0-22 needs slicc-kernel >=1.120.0; this kernel is 1.119.2`; with the floor it is `autoconf: @ai-ecoverse/wasix-autoconf@2.72.0-13 needs …`.

**`cert/tools.mjs`** is a coverage spec: 2.72.0-12 passes it, and so does 2.72.0-3. It fails on 2.72.0-2 (also in `negatives`), which still had its build host's paths:

```text
root: autoreconf -fi: rc=1
autom4te: error: need GNU m4 1.4 or later: /usr/bin/gm4
aclocal: error: /node_modules/@ai-ecoverse/wasix-autoconf/bin/autom4te failed with exit status: 1
autoreconf: error: aclocal failed with exit status: 1
```

Each row was also run against 2.72.0-12 with one thing broken (slicc-kernel 1.206.4's Node entry, users enforce unless noted):

| broken | row that fails |
| --- | --- |
| bin/autoreconf's default autoheader path | `autoreconf -fi: rc=1`, `/usr/bin/autoheader-gone failed with exit status: 1` |
| bin/autoheader's default autom4te path | `autoheader: rc=127`, `/usr/bin/autom4te-gone: No such file or directory` (autoreconf passes its own path, so only the standalone row sees it) |
| `ifnames`' `autom4te_perllibdir` in package.json | `ifnames main.c b.c: rc=44`, `Can't locate Autom4te/General.pm in @INC` |
| share/autoconf/autoscan/autoscan.list deleted | `autoscan: rc=1`, `autoscan/autoscan.list: no such file or directory` |
| bin/autoupdate's default autom4te path | `autoupdate: rc=127`, `/usr/bin/autom4te-gone: No such file or directory` |
| `AS_ECHO` renamed in share/autoconf/m4sugar/m4sh.m4f | `autom4te --language=m4sh t.as -o t.sh: rc=1`, `possibly undefined macro: AS_ECHO` |
| users off | `cone's autoconf in root's directory writes nothing: rc=0` |

The spec also runs broken inputs itself on every run: a missing template, a missing file and undefined macros, each rc 1 with upstream's message.

## 2.73.0-1: autoconf 2.73 (homescoop#2943, 2026-12-22)

`cert/upgrade.mjs` has one row for each change from 2.72 that a user can run into. The published 2.72.0-13 fails all nine (`negatives` in cert/meta.json, so the `cert` job runs it), each for its own reason:

| row | 2.72.0-13 |
| --- | --- |
| c23 | `CC=</home/cone/bin/cc> stdc=<c11>`: no `-std=gnu23` |
| cxx | sets `ac_prog_cxx_stdcxx` and `ac_cv_prog_cxx_cxx11` |
| kept | `autoreconf -fi` replaces the hand-written config.h.in |
| replaced | `autoreconf: error: unrecognized option '--replace-handwritten'.` |
| exclude | `autoreconf: error: unrecognized option '--exclude=autoheader'.` |
| output | `autoconf: rc=0`: the fourth argument is ignored |
| echo | the sourced script has a `$as_echo` |
| awk | `awk: command not found`, then `could not create Makefile` |
| elifdef | `ifnames` lists only `ONE` |

The spec's compiler is a small shell script, because wasm-clang needs a newer kernel than this package's floor. With the real one (wasm-clang 24.0.0-27, wasix-sysroot 2025.9.30-48, slicc-kernel 1.207.0's Node entry), a project with K&R function definitions builds and runs with 2.72.0-13. With 2.73.0-1, `CC` becomes `gcc -std=gnu23` and `make` fails with `unknown type name 'a'`, rc 2. After `./configure ac_cv_prog_cc_c23=no` it builds and runs again.

`cert/tools.mjs` now expects 2.73's wording for an undefined macro, `undefined or overquoted macro: AS_NOPE` (2.72: `possibly undefined macro`).

## 2.73.0-2: a range of perls (2026-12-23)

2.73.0-2 takes wasix-perl as `perlSeries('5.42.3-1')`: 5.42.3 to 5.42.9 and 5.44.0 to 5.44.9. It pins wasix-m4 1.4.21-1 and declares `engines.slicc-kernel` `>=1.206.0`. Autoconf's scripts and data are the same build as 2.73.0-1.

**`cert/floor.mjs`** fails on the published 2.73.0-1 (`negatives` in cert/meta.json, so the `cert` job runs it):

```text
the tarball takes @ai-ecoverse/wasix-perl 5.42.0-24, not the 5.42.3-1 beside it, so an install gets a second perl
```

`scripts/browser-cert/perl-range.mjs` on the published 2.73.0-1 tarball, with npm resolving it beside each perl:

```text
perl-range: FAIL wasix-autoconf with @ai-ecoverse/wasix-perl@5.42.3-1:
  - a second perl: node_modules/@ai-ecoverse/wasix-autoconf/node_modules/@ai-ecoverse/wasix-perl 5.42.0-24
```
