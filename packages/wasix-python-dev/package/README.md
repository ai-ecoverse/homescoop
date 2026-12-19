# `@ai-ecoverse/wasix-python-dev`

The build-only files of [`@ai-ecoverse/wasix-python`](https://www.npmjs.com/package/@ai-ecoverse/wasix-python): CPython 3.15.3's C headers, `libpython3.15.a` and the pkg-config files. You need them to build native extension modules for wasix-python on a build machine, not to run Python. Until wasix-python 3.15.3-1 they were part of that package.

```sh
v=$(npm view @ai-ecoverse/wasix-python version)
npm pack "@ai-ecoverse/wasix-python-dev@$v" && tar xzf "ai-ecoverse-wasix-python-dev-$v.tgz"
```

- `include/python3.15/`: the headers, with the `pyconfig.h` of this build (SOABI `cpython-315-wasm32-wasix`).
- `lib/libpython3.15.a`: CPython's objects, as LLVM bitcode (`-flto`, PIC, legacy wasm exceptions). `bin/python.wasm` exports every symbol it defines.
- `lib/pkgconfig/python-3.15.pc` and `python-3.15-embed.pc`. Since 3.15.3-6 they are relative to where you unpack the package, so with `PKG_CONFIG_PATH=<package>/lib/pkgconfig`, `pkg-config --cflags python-3.15` names these headers. Before, they named a directory of the build machine. `pkg-config --static --libs python-3.15-embed` doesn't name the libraries that the archive's standard-library modules call (OpenSSL, SQLite, GNU Readline and the others), and neither does upstream's, so its flags alone don't link a program that embeds Python.

Each version comes from the same build as the wasix-python of the same version, so take both at one version. An extension is a `dylink.0` side module that imports the C API from `python.wasm` and doesn't link `libpython3.15.a`; wasix-python's README, "Side modules", has the toolchain it needs. homescoop's [py-\* recipes](https://github.com/ai-ecoverse/homescoop/tree/main/packages) build theirs that way.

## Licence

CPython's PSF-2.0 (`LICENSE`), with the licences of the software CPython incorporates in some of the archive's objects: mimalloc and SipHash (MIT), Mersenne Twister, the WIDE Project's getaddrinfo and cfuhash (BSD-3-Clause), Global Unbounded Sequences (BSD-2-Clause), David M. Gay's dtoa (dtoa) and the Unicode Character Database (the Unicode License V3). `THIRD-PARTY-NOTICES.md` names each one and has their texts. `libpython3.15.a` has CPython's `readline` module but not GNU Readline: a program that links that module also links GNU Readline and is then under the GPL-3.0-or-later, as `bin/python.wasm` is.
