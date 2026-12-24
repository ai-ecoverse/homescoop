# `@ai-ecoverse/wasix-automake`

GNU Automake scripts for slicc: `automake` and `aclocal` (and their `-1.20`
names). Needs wasix-perl, wasix-autoconf and wasix-m4, and slicc-kernel 1.206.0
or later.

With its dependencies alone (plus a shell and coreutils), `aclocal`,
`autoconf` and `automake --add-missing` write `configure`, `aclocal.m4` and
`Makefile.in`. From 1.17.0-9 the pinned wasix-autoconf (2.72.0-7 and later) runs
`autom4te` without grep; before, `aclocal` failed without grep with
`autom4te: error: need GNU m4 1.4 or later: m4`.

## Coming from 1.17

A project that you configured before the update needs this once, with the
options you gave `configure` then:

```bash
autoreconf -fi && ./configure
```

Until then, `make` says that `automake-1.17` (or `aclocal-1.17`) is missing on
your system, and stops, as soon as you edit `Makefile.am` or `configure.ac`.

`make dist` now writes ustar archives, which allow longer file names, and
`configure` refuses a source path with `<`, `>`, `(`, `)`, `;` or `|` in it.

The update also brings a newer Autoconf, which compiles C code as C23. If an
old project stops compiling, see "Coming from" in the README of
[`@ai-ecoverse/wasix-autoconf`](https://www.npmjs.com/package/@ai-ecoverse/wasix-autoconf).

## Running `configure`

The generated `configure` and its Makefiles need a POSIX userland, as on any
system: `sh` (wasm-bash), coreutils, **grep, sed and awk**, and `make` to
build. slicc's base set has most of them; elsewhere:

```bash
pnpm add -g @ai-ecoverse/wasm-grep @ai-ecoverse/wasm-sed @ai-ecoverse/wasm-gawk @ai-ecoverse/wasm-gmake
```

## Licence

GPL-3.0-or-later, as upstream since 1.20 (before: GPL-2.0-or-later). This
does not change the licence of the `Makefile.in` files that Automake writes.
