# Negative proof (wasi-zig)

## 0.16.0-16: the first CI-built release, on wasi-llvm and wasi-sdk 34 (#876)

**Date:** 2026-10-17. Under the cert lane's toolchain-refresh terms for #876, the NEGATIVE is the supply-chain one, and the behaviour must be the same.

**Supply chain.**
- 0.16.0-15 (npm latest) was built by `build-llvm.sh` on a laptop. It took a `wasi-llvm.yml` artifact and an unpinned host zig, and the recipe was `builder: retired`. It has no provenance or gitHead, so cert-review's root rule gives it INCOMPLETE ("unverifiable input").
- 0.16.0-16 comes from this recipe, with no stage or prebuilt path:
  - zig 0.16.0's source by sha256;
  - the host zig 0.16.0 from ziglang.org by sha256 per host;
  - the published, attested `@ai-ecoverse/wasi-llvm` 21.1.8-1 by sha256;
  - wasi-sdk 34.0 by sha256.

  At this head, `repack-input.mjs --package wasi-zig` gives `attested: true`.
- `build-llvm.sh` and the no-LLVM `build.sh` (the -11 path) are gone, so the ladder can't republish either. wasi-zig-libc-src has its own recipe (#936).

**Same behaviour (the fixed corpus, `cert/corpus.mjs`).** On 0.16.0-15, slicc-kernel 1.102.6, users enforce, it passes in 39 s:

| program | 0.16.0-15 size (bytes) | output |
|---|---|---|
| `zig build-exe hello.zig -OReleaseSmall` | 47,550 | `hello from zig` |
| `zig cc -O2 hello.c` | 944,073 | `hello from zig cc, argc=2 len=5`, rc 3 |
| `zig c++ -O2 hello.cpp` | 3,597,970 | `sum=55` |
| `zig build -Doptimize=ReleaseSafe` (build.zig) | 1,004,960 | `triangle=78`; `zig build test` passes |

A u8 overflow is a compile error (rc 1). Every program has no start section, exports `_start` and imports only `wasi_snapshot_preview1`. `cert/users.mjs` passes on 0.16.0-15 too. ladder-pr runs both specs on 0.16.0-16; the PR body records its sizes and import sets.

**The tool's import set** (`test/imports.mjs`): 0.16.0-15's `zig.wasm` (90,693,545 bytes) has 41 imports: preview1, `env.memory`, `wasi.thread-spawn` and `wasix_32v1.{proc_signal, proc_join, proc_spawn3, fd_pipe, proc_id}`. The PR body has 0.16.0-16's list and the diff. Any new import must be one slicc-kernel implements on the cert pin and on the kernel-compat floor.

**Known, pre-existing:** a refused source leaves an empty output `.wasm` (#954).

## 0.16.0-17: LLVM Support's notices (homescoop#1046 inherited, 2026-10-19)

The published 0.16.0-16 against `test/notices.mjs`: **FAIL.** zig.wasm carries LLVM Support code, but THIRD-PARTY-NOTICES.md names none of Henry Spencer's regex, BLAKE3 or xxHash. 0.16.0-17 pins wasi-llvm 21.1.8-2 (the same libraries, plus share/licenses/llvm-support) and adds them through `homescoop_notice_llvm_support`.

## 0.16.0-18: @cImport, translate-c, C++ without -fno-exceptions (homescoop#1061, #1062, 2026-10-20)

The published 0.16.0-17 against -18's `cert/cimport.mjs` (slicc-kernel 1.134.3, users enforce): **FAIL, 12 of 22 assertions.**
- **@cImport and translate-c:** `zig build-exe ci.zig -lc` and `zig translate-c api.h` both exit 1 with `error: unable to find self exe path: OperationUnsupported`, from jitCmdInner's `executablePathAlloc`, which 0003 didn't cover.
- **C++:** `zig c++ -O2 e.cpp` fails with `wasm-ld: error: …e.o: undefined symbol: __cxa_allocate_exception` / `__cxa_throw`.

homescoop#1060 (the prebuilt archives' DWARF paths) was fixed by c56dc1ed, which builds the prebuilt runtimes at one fixed path. `reproducible (wasi-zig)` passed on #1234 (0.16.0-17).

## 0.16.0-19: the malloc refresh and the initial heap (homescoop#1287, 2026-10-20)

There's no published negative for the trap: the race (slicc-kernel#1172) didn't show in this row's rounds with 0.16.0-17/-18, and it hits 5–12% of rounds only under heavier allocation (azw9's canary, wasi-pnpm's loop). The row is a guard. Its measurement is new: `HOMESCOOP_WASM_PEAK` comes from the allocating thread, because zig's main-thread VmSize can be a stale view. A first -19 with a 256 MiB initial heap gave a 73 MiB malloc peak, with zig's 57 MiB of data and stack below it, hence 96 MiB.

## 0.16.0-20: the README on exceptions (homescoop#1428, 2026-10-21)

A docs fix: zig.wasm is unchanged. 0.16.0-18/-19's README said that with the `-fno-exceptions` default, "code that throws aborts instead". In fact `throw`/`try` in user code doesn't compile ("cannot use 'throw' with exceptions disabled"), and only exceptions thrown inside libc++ abort at run time. The new rows in `cert/cimport.mjs` check both behaviours, which 0.16.0-19 already has, so the README now says what they check.


## 0.16.0-21: pnpm add -g in the README (homescoop#2432, 2026-12-07)

A packaging-only repack of 0.16.0-20: README.md is the only new file, and zig.wasm is unchanged. 0.16.0-20's README tells you to install the libc sources with `ipk install @ai-ecoverse/wasi-zig-libc-src`, SLICC 6's installer. `scripts/test/package-readme-claims.test.mjs` against it: **FAIL**, `wasi-zig: README says "ipk install @ai-ecoverse/wasi-zig-libc-src": ipk is SLICC 6; SLICC 7 installs with pnpm add -g`. 0.16.0-21's README says `pnpm add -g @ai-ecoverse/wasi-zig-libc-src`, and the test passes. zig's own error for a missing libc-src (patch 0026) still says `ipk install`; changing it rebuilds zig.wasm, so it isn't in this release.

## 0.16.0-22: zig's missing-libc-src error says pnpm add -g (homescoop#2436, 2026-12-07)

A rebuild of zig.wasm, with no `repack:`. Patch 0026's error for missing libc sources now says `install them with: pnpm add -g @ai-ecoverse/wasi-zig-libc-src`, not SLICC 6's `ipk install`. That was the only `ipk` in the patch series. In the published 0.16.0-21, `bin/zig.wasm` has exactly one `ipk`: this message.

`cert/libcsrc.mjs` installs wasi-zig without wasi-zig-libc-src and runs `zig cc -target wasm32-wasi -mcpu=generic+simd128 hello.c`. That CPU isn't the prebuilt baseline, so wasi-libc has to build from its C sources. The spec ran on slicc-kernel's Node entry (`createNodeKernel`, users enforce, in-memory root), on the cert kernel 1.134.3, through a throwaway ctx with `run`, `write` and `assert`, with wasm-bash 5.3.0-19 and wasm-coreutils 9.12.0-8 installed as the cert installs them. CI's cert job runs the real build in Chrome.

- **The published 0.16.0-21:** **FAIL** in 9 s, at the pnpm assertion. zig exits 1 with `error: wasi-libc for this target builds from its C sources, which are not installed; install them with: ipk install @ai-ecoverse/wasi-zig-libc-src`. The precondition (wasi-zig has no lib/libc/wasi, and wasi-zig-libc-src isn't installed) passes, and so do the rc and the first half of the message, so the spec reaches the error it is about.
- **0.16.0-21's zig.wasm with the 11 bytes `ipk install` overwritten by `pnpm add -g`**, the same length, as a stand-in for 0.16.0-22 before CI builds it: passes in 8 s.

## 0.16.0-22, cert only: the coverage gaps of homescoop#1063 (2026-12-21)

The published 0.16.0-22 is certified as is: nothing under `package/` changes. The host checks ran locally on the published tarballs. No browser cert ran on this Mac (the no-local-Chrome rule); CI runs the specs on the PR's build, which npm-parity shows is the published 0.16.0-22.

**`test/notices.mjs`, new markers.** The shipped `zig.wasm` has no name section, and its code isn't byte-identical to `libLLVMSupport.a`'s objects (xxHash64's body has other locals and instruction order), so the check matches data that survives:
- regex: regerror's `llvm_regexec() failed to match`;
- xxHash: XXH3's 192-byte default secret (`kSecret`), which is only in wasi-llvm 21.1.8-2's `xxhash.cpp.o`.

The Zig-only 0.16.0-11's `zig.wasm` has neither. It does have xxHash's PRIME64 constants (168 `i64.const` of PRIME64_1) and BLAKE3's message schedule, from Zig's own std hashes, so those don't show LLVM's code and aren't used. BLAKE3's IV (3 tables in 0.16.0-22, 2 in 0.16.0-11) is logged only.

| tarball | result |
|---|---|
| 0.16.0-22, -19, -17 | PASS: both markers matched once, the three notices present |
| 0.16.0-16 | **FAIL**: both markers matched, all three notices missing |
| 0.16.0-22 with one byte of XXH3's secret flipped | **FAIL**: no xxHash marker |
| 0.16.0-22 with one byte of the regex string flipped | **FAIL**: no regex marker |

The old check found only the regex string on every version (its CI line on 0.16.0-22: `zig.wasm carries LLVM Support code (llvm_regexec() failed to match)`).

**`test/wraps.mjs`.** Without names, the wraps of `scripts/wasm-refresh-malloc.c` are found by shape. On 0.16.0-22 and -19 (69,947 functions):
- the refresh: one function with `i32.const 0; memory.grow 0; drop`, f9271;
- malloc: f9270, with 132 callers; the real malloc has 7 (the four wraps and three in libc's own malloc.c);
- calloc: f9272 (memory.fill), 46 callers;
- realloc: f9273 (memory.copy and free), 181 callers;
- aligned allocation: f29857, 1,151 callers: libc++'s aligned operator new, with aligned_alloc's or memalign's wrap inlined (the two have the same shape, so the check doesn't tell which).

No fifth function calls the refresh: posix_memalign's wrap, and the other of aligned_alloc's and memalign's, aren't in zig.wasm, because nothing calls them and the link drops them. They aren't checked.

| tarball | result |
|---|---|
| 0.16.0-22, -19 | PASS |
| 0.16.0-18, -17 (before the wraps) | **FAIL**: no refresh function |
| 0.16.0-22, the malloc wrap's refresh call turned into a drop | **FAIL**: no malloc wrap |
| the same for calloc, realloc, the aligned wrap | **FAIL**: no such wrap, each |

**Browser specs.** CI runs the older published versions through `cert/meta.json`'s `negatives` (homescoop#2713), each with the failure it must show:
- 0.16.0-11, `cert/workflows.mjs`: no 0020, so `zig init` fails with `unable to find self exe path`;
- 0.16.0-17, `cert/exceptions.mjs`: no -fno-exceptions default, so `try {} catch (...) {}` compiles;
- 0.16.0-17, `cert/user-translate.mjs`: no JIT self exe path, so carol's @cImport fails with `unable to find self exe path`;
- 0.16.0-18, `cert/heap.mjs`: no wraps, so nothing records the malloc peak of the 304 KB translate-c (or a stale view traps).

Each new row also has a control the spec runs:
- `cert/workflows.mjs`: with `lib/init` moved away, `zig init` fails naming `/node_modules/@ai-ecoverse/wasi-zig/lib/init` (0020's lookup). With `lib/prebuilt/wasm32-wasi/crt1-reactor.o` moved away, the reactor fails with 0026's missing-sources error. A failing `zig test` exits 1. `zig cc -O2` without `-g` still names `geo.c` (zig strips only with `-s` or in ReleaseSmall), so the control is a `-s` build, which leaves no `.debug_info` and no mention of `geo.c`.
- `cert/exceptions.mjs`: `-fexceptions -fno-exceptions` is logged next to the `-fexceptions` row: a compile error ("exceptions disabled"), not the link error that row asserts. The same program with a `new char[64]` exits 0 and prints the pointer, so the 134 comes from the failed allocation. #1063 says `-O2` elides the allocation. In this PR's first CI run, the `-O2` build also exited 134 after "before", so the row stays at `-O0` as suggested and makes no `-O2` claim.

`-fexceptions` failing to link and the failed `new[]` aborting work the same on 0.16.0-17: those rows guard behaviour that hasn't changed, and the controls are their negatives.

**The heap row's 304 KB C file** (1500 structs, macros and functions), in this PR's first CI run:
- `zig translate-c` in a cold cache, which builds the translate-c tool first: 72 s, 0 traps, malloc peak 82 MiB;
- `zig cc -O2 -c`, with clang in zig's worker thread: 6 s, 0 traps, malloc peak 104 MiB. That's above the 96 MiB initial heap, so the wrapped allocations refreshed the view.

The translate-c tool, a separate wasm32-wasi process, does the translating. What allocates in zig.wasm is building that tool, so the row's translate-c runs in a cold cache.

## 0.16.0-23: zig init names the project after its directory (homescoop#2715, 2026-12-21)

A rebuild of zig.wasm with patch 0028. Upstream zig 0.16's `introspect.getResolvedCwd` returns `""` on WASI, so `zig init` took the basename of `""` and fell back to `foo`. 0028 changes only `cmdInit`: on WASI it takes the cwd path from `PWD` when `PWD` is absolute and names the same directory as `.` (fd 3), by device and inode, as wasi-fnox's 0004 and wasi-uv's 0005 check it. Otherwise it keeps upstream's `""`, so the name is still `foo`. `getResolvedCwd` itself is unchanged, because `introspect.resolvePath`, `Compilation`'s cwd, `findBuildRoot` and the build runner's arguments all rely on `""` on WASI.

`cert/workflows.mjs` ran on slicc-kernel's Node entry (`createNodeKernel`, users enforce, in-memory root), on the cert kernel 1.134.3, through a throwaway ctx with `run`, `write`, `read`, `readBytes` and `assert`, with wasm-bash 5.3.0-19 and wasm-coreutils 9.12.0-8 installed as the cert installs them. No browser cert ran on this Mac; CI's cert job runs the spec on the PR's build in Chrome.

- **The published 0.16.0-22** (tarball sha512 checked against npm's integrity): **FAIL** in 2 s, at the new row. `zig init` in `/home/zw/hello` exits 0 and writes the four files, and build.zig.zon has `.name = .foo,`.
- **The check itself**, as a stand-in until CI builds 0.16.0-23: a wasm32-wasi program with 0028's function, built with zig 0.16.0, run the same way. In `/home/zw/hello` it gives `/home/zw/hello`; after bash's `cd my-app.2`, `/home/zw/my-app.2`; with `env PWD=/home/zw/hello` in `/home/zw/stale`, `""`; with `PWD=/home/zw/hello/.`, `/home/zw/hello`; with a relative or missing `PWD` path, `""`; in `/`, `/` (basename `""`, so `foo`, as native zig names a project in `/`).

## 0.16.0-24: zig build from a subdirectory, zig fetch --save's name, a run step's directory (homescoop#2725, 2026-12-22)

A rebuild of zig.wasm and lib/std with 0028 extended, and with 0029 and 0030. `cert/workflows.mjs` runs each row as root and as erin. It ran on slicc-kernel's Node entry (users enforce, in-memory root), on 1.134.3 (the cert kernel) and 1.207.0, through a throwaway ctx. CI's cert job runs it on the PR's build in Chrome.

- **The published 0.16.0-23**: **FAIL** at the first new row. `zig build` in `kit/src/deep` exits 1 with `no build.zig file found, in the current directory or any parent directories` (`cert/meta.json`'s `negatives`).
- **The same version, the later rows by hand**: `zig fetch --save` in `fetch-kit.2` names the new build.zig.zon `_`. A run step with `setCwd(b.path("."))` or `setCwd(b.path("assets"))`, from the project's root, fails with `failed to spawn and capture stdio from ./../.zig-cache/o/…: FileNotFound`, and an `addSystemCommand` with `setCwd` runs in the current directory instead.
- **A stand-in for 0.16.0-24** (these patches, zig.wasm built without LLVM): the new rows pass on both kernels, up to the spec's first C program, which needs LLVM. The same project built by zig 0.16.0 for macOS gives the same output from the subdirectory.

## 0.16.0-25: b.addOptions() and long argument files on the root file system (homescoop#2818, 2026-12-22)

A rebuild with 0031, which changes only `lib/std`. `cert/options.mjs` runs as root and as gina. It ran on slicc-kernel's Node entry (users enforce, in-memory root), on 1.134.3 (the cert kernel) and 1.207.0, through a throwaway ctx. CI's cert job runs it on the PR's build in Chrome.

- **The published 0.16.0-24**: **FAIL** at the first row, on both kernels, with `failed to link temporary file into '.zig-cache/c/…/options.zig': PermissionDenied` (`cert/meta.json`'s `negatives`).
- **0031 in `Options.zig` only**: **FAIL** at the long arguments, with `failed linking tmp file .zig-cache/args/…: PermissionDenied`.
- **The published 0.16.0-24 with 0031's `lib/std`**: PASS on both kernels.

## 0.17.1-1: Zig 0.17.1 with LLVM 22 (homescoop#2930, 2026-12-23)

**The published 0.16.0-25 against `cert/speed.mjs`: FAIL** after the five timed programs, which compile on both versions. It has no `@backingInt` (`cert/meta.json`'s `negatives`). All eight negatives, back to 0.16.0-11, fail as `cert/meta.json` expects with this version's specs.

**The prebuilt maker (0032), as CI first built it: FAIL in `cert/maker.mjs`.** The first `zig init` compiled its own maker instead: 55 s on slicc-kernel's Node entry, over 60 s in CI. The digest in `maker.files` was made on a 64-bit host with `HashHelper.addBytes`, which also hashes the length as a `usize`, and zig.wasm's `usize` has 32 bits. Zig therefore never took the shipped maker. The digest now hashes the bytes only, and a wasm32-wasi build of the same code gives the listed digest in the kernel, in 0.3 to 0.4 s for 728 files.

`test/prebuilt.mjs` is the host's half. For the next patch and minor version, for 0.16.0 and for one changed source file, the digest is another. `cert/maker.mjs` is the kernel's half. It checks that the shipped maker runs, and that zig compiles its own when the list or a source file doesn't match.

**A stale PWD** gives another name than in 0.16.0-25: `zig init` and `zig fetch --save` now name the project after the real directory instead of `foo`. They run in maker, a child process, and the kernel sets a child's PWD to its real directory. Given a stale PWD directly, maker still falls back to `foo` (0028's check).

**The error for missing libc sources** now names the version that matches. CI's previous build of this PR against `cert/libcsrc.mjs`: **FAIL**, its command ends in `wasi-zig-libc-src`, so it would install npm's latest, whatever the zig.

## 0.17.1-2: the libc sources come with zig (2026-12-23)

**The published 0.17.1-1 against `test/global-install.mjs`: FAIL** at the first check: `pnpm add -g` brings `wasi-zig` alone. With both packages in one command, on pnpm 12.9.1-23 and on the 12.29.0-1 build, pnpm makes a folder for each, zig doesn't find the sources, and its error message names the command that was just run. `cert/libcsrc.mjs` fails on 0.17.1-1 at that message (`cert/meta.json`'s `negatives`).

**Without patches/0033**, the same installation, sources removed, zig tried once, then reinstalled: `zig cc -mcpu=generic+simd128` took 212, 200 and 193 s in a row, with nothing new in the cache. With the cache's `h/timestamp` deleted after the reinstall: 319 s for the first build on a busy machine, then 3 and 3 s.

**The memory limit in `cert/maker.mjs`** was blind in 0.17.1-1: it read LLVM's malloc, 96 MiB. It now samples the VmSize of the zig process, which was 1,069 MiB for the same compile.

## 0.17.1-3: LLVM's threads sleep through the kernel (2026-12-30)

- **Why:** in Safari and the Mac app, long builds with many threads could use up the page's memory. A worker that sleeps in `memory.atomic.wait32` keeps WebKit from finishing a garbage collection. slicc-kernel 1.230.3 and newer handle that for sleeps through `wasix_32v1.futex_wait` (slicc-kernel#3146).
- **The change:** `scripts/wasi-futex-wait.c` is the hook for that in wasi-libc, linked into zig.wasm. Only LLVM's threads use it: Zig's own code is built single-threaded and never sleeps.
- **Not changed:** programs that zig compiles, also those that start threads of their own.
- **Older kernels** have the import too. If the kernel refuses a sleep, the hook tries up to ten times and then uses the old instruction.
- **Negative:** 0.17.1-2 fails `cert/sleep.mjs` at the missing import.
- **Not measured:** zig itself in WebKit. Cargo with the same change finished all builds in 6 of 6 pages, and in 0 of 6 without it.
- **The build is reproducible again.** CI's first two builds of this version differed in `libcompiler_rt.a`, `libubsan_rt.a` and `libzigc.a`, and only in names like `__anon_268439784`. The number contains the compiler thread that did the work, which is chance with several threads. `-j1` for that step makes it the same every time.

## 0.17.1-4: zig.wasm is built with wasi-sdk 35 (homescoop#3283, 2027-01-01)

A toolchain change only: the same source and patches, with wasi-llvm 22.1.8-2, which is built with wasi-sdk 35 too. `lib/` comes from Zig's own sources, so what people compile stays the same. There is no negative, because nothing changes for users.

## 0.17.1-5: /name and name are different files (slicc-kernel#2704, 2027-01-01)

- **zig:** zig.wasm links a wasi-libc with homescoop's path lookup (`scripts/wasi-libc-paths.sh`), which clang, lld and `zig ar` use for file names, and the command has `"preopenRoot": true`. Zig's own code found its files before.
- **C and C++ programs:** Zig's wasi-libc, in `lib/prebuilt` and in wasi-zig-libc-src 0.17.1-3, has the same lookup with `--for-programs` (`scripts/zig-wasi-libc-paths.sh`), as in wasi-rustc. The new rules hold only where the host grants `/` and, after it, the working directory. The build compares it with Zig's own wasi-libc on Node's WASI, with 11 grants: where the new rules don't hold, nothing differs.
- **Negatives** (slicc-kernel 1.195.3, users enforced): 0.17.1-4 fails `cert/root-names.mjs` with 33 of 58 rows wrong and `cert/compiled-names.mjs` with 83 of 382.
- **The cache:** `patches/0034` puts this package's version into the key of Zig's cache. Without it, zig would take what an older version had compiled for the same name.
- **The kernel floor:** `>=1.195.3`, the package's first, and the cert runs on it (1.134.3 before). 1.195.3 is the first kernel that asks for search permission on a folder before it follows `..` out of it.
