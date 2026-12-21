# Negative proof (emscripten-cache)

**Date:** 2026-10-17, for 6.0.9-4, the package's first cert (homescoop#426, #859). Run with `node packages/emscripten-cache/cert/check.mjs`, darwin-arm64.

## Supply chain
6.0.9-3 was an rsync of a local `slicc-emscripten/cache/sysroot`, with no provenance and no recorded inputs. Its `sanity.txt` named emsdk 4.0.23's LLVM, and its DWARF names `/Users/trieloff/Developer/ai-ecoverse/slicc-emscripten/cache/...`. 6.0.9-4 is `embuilder build` of `libs.txt` in CI, from the emscripten 6.0.9 tag (fetched by sha256) with `packages/wasm-emscripten/patches`, on emsdk 6.0.9's prebuilt clang and binaryen. That's the same tree as wasm-emscripten 6.0.9-20.

## The published 6.0.9-3 fails check.mjs
It fails first on the build-path row:

```text
AssertionError: libraries name a build path in their DWARF (patch 0011 maps the cache and the llvm root): libGL-getprocaddr: /Users/trieloff/Developer/ai-ecoverse/slicc-emscripten/cache/sysroot/include | libGL: /Users/trieloff/Developer/ai-ecoverse/slicc-emscripten/cache/sysroot
```

Without that row, it fails on the next one. Its headers come from the 6.0.9 tree, but its `libc.a` doesn't:

```text
wasm-ld: error: …/newer.o: undefined symbol: epoll_create1
wasm-ld: error: …/newer.o: undefined symbol: ppoll
AssertionError: libc.a has what the 6.0.9 headers declare: epoll_create1 and ppoll link
```

Comparing the two `libc.a`, 6.0.9-4 defines 58 symbols that 6.0.9-3 lacks, among them epoll_*, ppoll, posix_getdents, getpass, pthread_kill and the pthread_*attr_* functions. 6.0.9-3 has 12 that the 6.0.9 tree dropped, among them `__syscall_poll` and `emscripten_set_thread_name`. libc++, libc++abi, libunwind, libsockets, libstubs and crt1 define the same symbol sets in both. The file list is identical: the same 50 libraries, the same headers, `share/` and `bin/`. The only header difference is the comment above sigset_t in alltypes.h (patch 0007's wording).

## Reproducibility
The first CI run of #1016 failed `reproducible`: host-build and rebuild differed in 45 of the 50 libraries. Emscripten maps its own source dir to `/emsdk/emscripten` in DWARF, but not the cache's `sysroot/include` or clang's resource headers, and both live under the build's work dir. wasm-emscripten patch 0011 maps them to `/emsdk/cache` and `/emsdk/llvm`. Two local builds in different work dirs then gave byte-identical tarballs, and no library names a build path. check.mjs keeps that row: no library may contain `/home/`, `/Users/`, `/__w/` or `/private/var/`.

## 6.0.9-5: libc member names that don't depend on the host (homescoop#1328; 2026-10-20)

`check.mjs --member-order` (this package's ci row) fails on the published 6.0.9-4:

```text
AssertionError: libc.a: the _Exit/_exit members are _Exit__1.o, _exit.o, not the name-ordered _Exit.o, _exit__1.o (homescoop#1328)
```

The object code is the same. Only the member names differ, and they depended on `os.walk`'s filesystem order in `system_libs.py`: run 39346315809's host-build and rebuild came out different. wasm-emscripten patch 0013 sorts that walk. Two local builds in different work dirs are byte-identical, and their libc.a is `a58cf058…`, CI's name-ordered one. wasm-emscripten -24 still pins 6.0.9-4: its pinned-cache.mjs runs `check.mjs` without `--member-order`, because the names don't change the code. The pin moves to 6.0.9-5 once that's published.

## 6.0.9-6: notices for the compiled runtimes (homescoop#1030; 2026-10-20)

`check.mjs --member-order` (this package's ci row) fails on the published 6.0.9-5:

```text
AssertionError: THIRD-PARTY-NOTICES.md lacks: musl, LLVM libcxx, LLVM libcxxabi, LLVM libunwind, LLVM compiler-rt, dlmalloc, Emscripten (homescoop#1030)
```

Emscripten's LICENSE says musl is MIT ("see system/lib/libc/musl/COPYRIGHT") and names the LLVM runtimes' licences, but the package shipped neither file. 6.0.9-6 writes `THIRD-PARTY-NOTICES.md` from the same tree. The libraries are unchanged.

## 6.0.9-7: the pic libraries (homescoop#1699; 2026-10-22)

A `-sMAIN_MODULE` link takes its system libraries from `sysroot/lib/wasm32-emscripten/pic`. 6.0.9-6 ships none, so emcc tries to build them there. That fails in a read-only global install (wasm-emscripten 6.0.9-30 gives `PermissionError: [Errno 13] Permission denied: '<cache>/sysroot/lib/wasm32-emscripten/pic'`). In a writable one, emcc changes the published package's files. `check.mjs --member-order` fails on the published 6.0.9-6:

```text
AssertionError [ERR_ASSERTION]: libraries in libs.txt missing from sysroot/lib/wasm32-emscripten/pic, so a -sMAIN_MODULE link against this read-only sysroot tries to build them (homescoop#1699): crt1 crt1_reactor libGL-getprocaddr libGL libal …
```

With only the 25 pic libraries that a few probe links had built, the `-sMAIN_MODULE=1` row still failed: `FROZEN_CACHE is set, but cache file is missing: "sysroot/lib/wasm32-emscripten/pic/libnoexit.a"`. So 6.0.9-7 builds all of `libs.txt` with `embuilder build --pic`, which adds 78 MB unpacked and about 25 MB to the tarball. The non-pic libraries are unchanged. 6.0.9-7 passes. With the sysroot read-only and `FROZEN_CACHE`, these link and run: `-sMAIN_MODULE=1` C at -O0 and -O2, `-sMAIN_MODULE=2` C, `-sMAIN_MODULE=1` C++ with wasm and with JS exceptions, and a `-sMAIN_MODULE=1` dlopen of a `-sSIDE_MODULE` (`side 42`). Two local builds in different work dirs gave byte-identical tarballs (`4639dd6b…`).

## 6.0.9-8: source.tree, /tmp build paths, _Exit/_exit, notices by source (homescoop#1869; 2026-12-22)

**source.tree.** recipe.yaml now pins `tree: d3967f072c02d7c0779fc64e7e19e01002de65c3` (and `commit:`), the same pin wasm-emscripten has for this archive. It's commit 4e422385's tree from `gh api repos/emscripten-core/emscripten/git/commits/4e422385… --jq .tree.sha`, checked against the archive that matches the recipe's sha256 `42691173…`. That's the archive every published 6.0.9-N was built from:

```text
source-tree: PASS archive matches tree d3967f072c02d7c0779fc64e7e19e01002de65c3
```

`scripts/source-tree-pin.test.mjs` fails if the allowlist line stays.

**Build paths under /tmp.** check.mjs from main passes a copy of 6.0.9-7 whose `libGL.a` has an extra member holding `/tmp/homescoop-work/emscripten-cache-tree/cache/sysroot/include/GL/gl.h` (the #1027 leak): it prints `== no library names a build path` and `PASS`. The new row fails it:

```text
AssertionError [ERR_ASSERTION]: libraries name a build path in their DWARF (… or a /tmp/ path other than musl's /tmp/tmpfile_XXXXXX and /tmp/tmpnam_XXXXXX templates; …): libGL.a: /tmp/homescoop-work/emscripten-cache-tree/cache/sysroot/include/GL/gl.h
```

The only `/tmp/` strings in 6.0.9-7's 100 libraries (plain and pic) are the two musl templates, 4 times each. None of them names `/var/folders/`.

**`--expect negative`** (a ci row) runs these rows on broken copies of the PR's own tarball. Each one has to fail:

```text
negative buildPath, /tmp/homescoop-work and /tmp/homescoop-rebuild-work planted in libGL.a and pic/libc.a: … libGL.a: /tmp/homescoop-work/emscripten-cache-tree/cache/sysroot/include/GL/gl.h | pic/libc.a: /tmp/homescoop-rebuild-work/emscripten-cache-tree/cache/sysroot/include/stdio.h
negative notices, the ## LLVM llvm-libc section dropped: THIRD-PARTY-NOTICES.md lacks: LLVM llvm-libc (homescoop#1030, #1869)
negative families, libsockets dropped from the ## musl heading: … musl: lacks libsockets
negative families, libc in place of libc++ under ## LLVM llvm-libc (6.0.9-7's heading): … LLVM llvm-libc: lacks libc++; names libc, whose archives have none of its sources
negative exit, _Exit(3) at -O0 -g with libc-debug.a's _Exit.o replaced by one that exits 0: _Exit(3) at -O0 -g (libc-debug.a's _Exit.o/_exit__1.o) exits 3, got 0
negative exit, _exit(4) at -O0 -g with libc-debug.a's _Exit.o replaced by one that exits 0: _exit(4) at -O0 -g (libc-debug.a's _Exit.o/_exit__1.o) exits 4, got 0
   -O2 still exits 3 and 4 with only libc-debug.a broken: it links libc.a
negative exit, _Exit(3) at -O2 with libc.a's _Exit.o replaced by one that exits 0: _Exit(3) at -O2 (libc.a's _Exit.o/_exit__1.o) exits 3, got 0
negative exit, _exit(4) at -O2 with libc.a's _Exit.o replaced by one that exits 0: _exit(4) at -O2 (libc.a's _Exit.o/_exit__1.o) exits 4, got 0
PASS negative: the build-path, notices, families and _Exit/_exit rows each fail on their deliberately broken fixture
```

Main's notices list has no llvm-libc entry, so dropping that section passes there.

**Notices by source.** 6.0.9-7's headings don't follow the sources. libsockets, which is musl's `src/network`, sits under Emscripten. libstandalonewasm (musl's time and exit code plus Emscripten's `standalone/`) and libnoexit aren't named anywhere. llvm-libc says `libc`, but its code reaches only libc++, through the `system/lib/llvm-libc` headers. The families row now reads the `system/lib/…` paths in each archive's DWARF: the compiled files and the private include directories. It requires each heading to name exactly the families built from that component. `--expect old` (a ci row) fails 6.0.9-7:

```text
negative families: THIRD-PARTY-NOTICES.md headings do not name the archive families compiled from their sources (…): musl: lacks libsockets, libstandalonewasm, libstubs | LLVM libcxx: lacks libc++abi | LLVM libunwind: lacks libc++abi | LLVM llvm-libc: lacks libc++; names libc, whose archives have none of its sources | Emscripten: lacks crt1_reactor, libGL, libal, libc, libclang_rt.builtins, libdlmalloc, libembind, libemmalloc, libhtml5, libnoexit, libstandalonewasm, libstubs; names GL, OpenAL, …
PASS old: @ai-ecoverse/emscripten-cache@6.0.9-7's THIRD-PARTY-NOTICES.md headings do not name every archive family under the licence its sources carry
```

6.0.9-8's build.sh changes only the headings and the intro line. Every licence text comes from the same file as before. A copy of 6.0.9-7 with exactly those headings passes all of check.mjs, including the `_Exit(3)`/`_exit(4)` links at -O0 -g and -O2.
