# Negative proof (wasix-automake)

## 1.17.0-8: pins wasix-autoconf 2.72.0-6 (homescoop#470, 2026-10-16)

`cert/checklist.mjs` against the published 1.17.0-8 (slicc-kernel 1.100.4, users enforce): FAIL at its first assertion, `the tarball pins wasix-autoconf 2.72.0-6, the cert runs 2.72.0-7`.

With 2.72.0-6 in the realm (what a user's install of 1.17.0-8 gets), the bare-PATH `aclocal` fails:

```text
sh: line 1: grep: command not found
autom4te: error: need GNU m4 1.4 or later: m4
aclocal: error: autom4te failed with exit status: 1
```

1.17.0-9 is 1.17.0-8's bytes with the pin moved to 2.72.0-7, whose autom4te matches `m4 --help` in Perl, and a new README. It passes.

## 1.17.0-12: bin/automake names the build host's shell (homescoop#909)

`cert/paths.mjs` against the published 1.17.0-12 (built on ubuntu-latest; slicc-kernel 1.102.6, users enforce, 2026-10-17) fails:

```text
browser-cert: FAIL packages/wasix-automake/cert/paths.mjs
AssertionError [ERR_ASSERTION]: bin/automake names /bin/sh, not the build host's shell
```

Its line 41 is `$ENV{'SHELL'} = '/bin/bash' if exists $ENV{'DJDIR'};`. A macOS host-run of 1.17.0-13 (configure with `CONFIG_SHELL=/bin/sh SHELL=/bin/sh`) writes `'/bin/sh'` and passes.

## 1.17.0-14: pin bump, no NEGATIVE (homescoop#864, 2026-10-21)

1.17.0-14 changes only the pins: wasix-autoconf 2.72.0-10 → 2.72.0-11 (homescoop#1565) and wasix-perl 5.42.0-18 → 5.42.0-21, together, so an install still has one perl, plus a plain description. Automake's scripts and data are the same build as 1.17.0-13, and no behaviour changes, so there is no new negative: `cert/checklist.mjs` and `cert/paths.mjs` run unchanged against the new peers (cert/meta.json needsInstall, with wasix-m4 1.4.20-7). The cert kernel moves from slicc-kernel 1.100.4 to 1.132.1, because wasix-perl 5.42.0-21 declares engines.slicc-kernel >=1.120.0.

## 1.17.0-15: pin bump, no NEGATIVE (homescoop#1676)

1.17.0-15 changes only the pins: wasix-autoconf 2.72.0-11 → 2.72.0-12 (homescoop#1676) and wasix-perl 5.42.0-21 → 5.42.0-22, together, because autoconf 2.72.0-12 pins perl 5.42.0-22 and the one-perl check needs the same perl on both sides. Automake's scripts and data are the same build as 1.17.0-14, and no behaviour changes, so there is no new negative: `cert/checklist.mjs` and `cert/paths.mjs` run unchanged against the new peers (cert/meta.json needsInstall, with wasix-m4 1.4.20-7). Against these peers the published 1.17.0-14 fails the checklist's first assertion (`the tarball pins wasix-autoconf 2.72.0-11, the cert runs 2.72.0-12`), and its wasix-perl 5.42.0-21 pin would also fail the one-perl check beside autoconf 2.72.0-12's 5.42.0-22. The cert kernel stays slicc-kernel 1.132.1, which meets wasix-perl 5.42.0-22's engines.slicc-kernel >=1.120.0.

## 1.17.0-16: kernel floor, and a whole project (homescoop#2441, #978, 2026-12-22)

1.17.0-16 declares `engines.slicc-kernel` `>=1.120.0`, the floor of the wasix-autoconf 2.72.0-13 and wasix-perl 5.42.0-24 it now pins. Automake's scripts and data are the same build as 1.17.0-15.

**`cert/floor.mjs`** fails on the published 1.17.0-15 (`negatives` in cert/meta.json, so the `cert` job runs it):

```text
wasix-automake 1.17.0-15 declares no engines.slicc-kernel, so its manifest claims every kernel
```

**`cert/project.mjs`** is a coverage spec: 1.17.0-15 passes it, and so does 1.17.0-5. It fails on 1.17.0-4 (also in `negatives`), which still had its build host's paths:

```text
root: autoreconf -fi: rc=1
aclocal: error: couldn't open directory '/usr/share/aclocal-1.17': No such file or directory
autoreconf: error: aclocal failed with exit status: 1
```

It was also run against 1.17.0-15 with one thing broken at a time (slicc-kernel 1.207.0's Node entry, users enforce unless noted). In the table, `am/` is share/automake-1.17/am:

| broken | row that fails |
| --- | --- |
| share/automake-1.17/test-driver deleted | `autoreconf -fi: rc=1`, `required file 'build-aux/test-driver' not found` |
| aclocal traces another macro than AC_CONFIG_MACRO_DIR_TRACE | `autoreconf -fi: rc=1`, `possibly undefined macro: DEMO_AUDIENCE` |
| am/subdirs.am takes an empty list | `make` doesn't print `Making all in sub` |
| am/check.am exits 0 after a failure | `make check TESTS="ok.test bad.test": rc=0` |
| am/data.am runs `true` in place of install | `inst/share/demo/data.txt: No such file or directory` |
| -Werror ignored in Automake/ChannelDefs.pm | `automake: rc=0` on the typo in sub/Makefile.am |
| wasm-gmake 4.4.1-10 in the realm (homescoop#2781) | `make install: rc=2` after the edit of sub/Makefile.am, `/bin/sh: Exec format error` |
| users off | `alice's autoreconf -fi in root's directory writes nothing: rc=0` |

## 1.20.0-1: automake 1.20 (2026-12-23)

`cert/upgrade.mjs` has one row for each change from 1.17 that a user can run into. The published 1.17.0-16 fails them all (`negatives` in cert/meta.json, so the `cert` job runs it), each for its own reason:

| row | 1.17.0-16 |
| --- | --- |
| regenerate | `make: rc=0`: `automake-1.17` is there, so `make` regenerates |
| licence | package.json says `GPL-2.0-or-later` |
| dist | `make dist` writes a v7 archive, without `ustar` in its header |
| srcdir | `sh '../a<b/configure': rc=0` |
| errors (homescoop#2997) | `error: option 'delete-on-error' not recognized` |
| optional (homescoop#2997) | `undefined or overquoted macro: AM_OPTIONAL_AUTOMAKE` |

The spec makes the 1.17 project with 1.20 itself: it changes `am__api_version` in the configure script to 1.17, which is where the Makefile takes the name `automake-1.17` from. A project configured with the real 1.17.0-16 and then updated in place behaves the same.

`cert/project.mjs` now expects autoconf 2.73's wording for an undefined macro, `undefined or overquoted macro: DEMO_AUDIENCE` (2.72: `possibly undefined macro`).

## 1.20.0-2: a range of perls (2026-12-23)

1.20.0-2 takes wasix-perl as `perlSeries('5.42.3-1')`, as the wasix-autoconf 2.73.0-2 it pins does, and declares `engines.slicc-kernel` `>=1.206.0`. Automake's scripts and data are the same build as 1.20.0-1.

**`cert/floor.mjs`** fails on the published 1.20.0-1, run with the wasix-autoconf 2.73.0-1 it pins (`negatives` in cert/meta.json, so the `cert` job runs it):

```text
the tarball takes @ai-ecoverse/wasix-perl 5.42.0-24, not the 5.42.3-1 beside it, so an install gets a second perl
```
