# `@ai-ecoverse/boxedwine-fs`

Boxedwine's Wine 11.0 web filesystem, revision 48 (TinyCore Linux 15 with Wine), the zip wasm-boxedwine boots to run 32-bit Windows programs.

The root filesystem that
[`@ai-ecoverse/wasm-boxedwine`](https://github.com/ai-ecoverse/homescoop/tree/main/packages/boxedwine)
boots: a 32-bit TinyCore Linux 15 userland with Wine 11.0 and a ready Wine
prefix (`/home/username/.wine`). It's the web variant Boxedwine publishes for
browsers, which leaves out what a browser engine can't use, so it stays under
100 MB. [`@ai-ecoverse/slicc-windows`](https://github.com/ai-ecoverse/slicc-windows)
runs PE32 (i386) programs in it. It's data only: no commands, no scripts, no
dependencies.

## Files

```text
fs/TinyCore15Wine11.0-web.zip   97,075,337 bytes, sha256 6ff7a20704cb3985929f72d6ca749c69686d1646ced9e393b6c80c1b15795d14
patches/                        the patches and build profiles it was built with (Boxedwine 0fa70a84 paths)
```

The zip is Boxedwine's revision 48 with one change, since 48.0.0-2: a program
that uses `wldap32.dll` and has opened a socket, such as `curl.exe`, now ends
with its own exit code. Before, that was always 0. `package.json` describes it in `slicc.boxedwine`: `zip` (its
path in the package), `filesystem` (the revision, 48), `wine` (11.0), `bytes`
and `sha256`. The engine reads it in place with `-zip`, through Emscripten's
`WORKERFS`, so a page can hand it the installed file from OPFS without
unpacking it.

Revision 48 needs an engine built from Boxedwine `39a6f6599` or later;
`wasm-boxedwine` is built from `0fa70a84`.

## License

The zip is an aggregate of separately licensed programs: Wine (LGPL-2.1-or-later),
the TinyCore Linux userland and libraries (mostly GPL-2.0 and LGPL-2.1), and
cnc-ddraw (MIT). `LICENSE` has Wine's licence and the LGPL 2.1 and GPL 2
texts, and cnc-ddraw's MIT notice, and points at each part's source.
`patches/` has the patches the zip was built with, and our change. `SOURCES.md` says where each part's source is: Wine 11.0 with
Boxedwine's patches, the TinyCore base and extensions, and Boxedwine's
filesystem builder.
