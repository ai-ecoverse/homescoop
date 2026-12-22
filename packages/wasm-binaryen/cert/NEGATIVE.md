# Negative proof (wasm-binaryen)

## 132.0.0-2: the glue's Node-host runner (homescoop#276, 2026-10-16)

`node-entry.mjs` against the published 132.0.0-1 on slicc-kernel 1.92.0 (Node entry, users enforce): FAIL at once, with `bin/wasm-opt: the Node-host runner has no noInitialRun guard (homescoop#276)`. With that check switched off and the glue left as shipped, every tool still exits 0 with its version, but the runner runs a second main with no arguments. `wasm-opt --version` prints `warning: no passes specified, not doing any work` and `warning: no output file specified, not emitting output` on stderr, `wasm-metadce --version` prints `Fatal: no graph file provided.`, and `wasm-emscripten-finalize --version` prints `Fatal: Need to specify an infile`. The spec then fails, `wasm-opt --version printed on stderr`.

From slicc-kernel 1.93.0 the kernel's Node lockdown hides `process` from the worker, so the runner can't fire there. wasm-binaryen declares no slicc-kernel floor, and wasm-clang's cc, which drives wasm-opt, declares 1.44.0. 132.0.0-2 passes on 1.92.0 and on 1.100.4.

## 132.0.0-3: built in CI from binaryen d03c25ea (homescoop#859, #459; 2026-10-17)

- **Supply chain.** The published 132.0.0-2 is a repack of 132.0.0-1, which relinked objects from a local `slicc-emscripten/build/binaryen-wasm` (2026-09-22, no provenance). `repack-input.mjs` makes that INCOMPLETE. 132.0.0-3 fetches binaryen `d03c25ea` by sha256 and runs emcmake (Release, `BUILD_EMSCRIPTEN_TOOLS_ONLY`, the default LTO) with the patched emscripten 6.0.9 tree on emsdk 6.0.9's prebuilt compilers. Each tool is then relinked against today's `shims/slicc` and the credential library.
- **`node-entry.mjs` fails on the published 132.0.0-2:**
  ```text
  AssertionError: bin/wasm-opt.wasm lacks the slicc credential library (import slicc_cred_js, export slicc_cred_euid; homescoop#459)
  ```
  `check-slicc-cred.mjs` says the same about all 8 tools: none of them names `slicc_cred_js`. **This is a link check only (#1071).** The library changes what a program sees when it asks who it runs as, and no binaryen tool asks: d03c25ea's `src/` has no `getuid`, `geteuid` or `st_uid`, and nothing calls the home-directory lookup in the bundled LLVM, which has one. So 132.0.0-2 behaves the same, and its output files belong to the user who ran the tool, as 132.0.0-3's do. 132.0.0-3 passes on 1.110.7 and on the 1.92.0 row.
- **Link.** The link is `-O3 -g`. `-g` keeps the wasm import and export names, which `check-slicc-cred` needs; at `-g2` or `-O3` alone emcc minifies them, and `-sASSERTIONS=1` trips "shell environment detected" in the kernel's worker. The DWARF and the name section are then stripped with `llvm-objcopy`, so -3, like -2, has no name section. Sizes: wasm-opt.wasm is 11.1 MB of code (-2: 9.6 MB). The tarball is 19 MB (-2: 17 MB), 82 MB unpacked (-2: 74 MB).
- **Build paths.** Binaryen keeps its assertions in Release (`BYN_ENABLE_ASSERTIONS`), so `__FILE__` put the absolute work-dir source path into each wasm's data. build.sh passes `-ffile-prefix-map` for the source and build dirs. build.sh and `node-entry.mjs` both fail on any `/home/`, `/Users/`, `/__w/` or `/private/var/` in a tool wasm. Two local builds in different work dirs gave byte-identical tarballs.

## 132.0.0-4: the inherited-ignore and flock shims (homescoop#973, #947, via #960; 2026-10-18)

132.0.0-4 relinks the 8 tools against #960's `shims/slicc`: the `SIG_IGN` seed from `sliccKernel.sigInherited()` and the strong `flock()`. On the published 132.0.0-3, `node-entry.mjs` fails:

```text
AssertionError: bin/wasm-opt.wasm lacks shims/slicc's inherited-ignore seed (import slicc_sig_inherited_js, homescoop#973)
```

Binaryen d03c25ea and the link flags are unchanged.

## 132.0.0-5: notices (homescoop#1038, #844; 2026-10-20)

`node-entry.mjs` fails on the published 132.0.0-4:

```text
AssertionError: THIRD-PARTY-NOTICES.md lacks the Emscripten 6.0.9 notice (homescoop#1038, #844)
```

132.0.0-4 ships only binaryen's LICENSE. 132.0.0-5 adds `THIRD-PARTY-NOTICES.md` with the Emscripten runtime's notices and FP16's MIT licence. binaryen's `third_party/llvm-project` is Apache-2.0 WITH LLVM-exception, which waives the notice for compiled forms. The tools are rebuilt with the same source and flags.

## 132.0.0-6: shim drift (homescoop#1491; 2026-10-21)

132.0.0-6 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only (not true of this package: its link didn't name slicc-env.js until 132.0.0-7, #1530), and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 132.0.0-5 in `bin/wasm-as`, `bin/wasm-as.wasm`, `bin/wasm-ctor-eval`, `bin/wasm-dis`, `bin/wasm-dis.wasm` and more, so this is a packaging bump. The package's own code is unchanged. The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## 132.0.0-7: slicc-env.js, the shims notice and the package patches (homescoop#1530, #1534; 2026-10-22)

`node-entry.mjs` fails on the published 132.0.0-6:

```text
AssertionError [ERR_ASSERTION]: bin/wasm-opt: Emscripten's getEnvStrings placeholders ('USER': 'web_user') instead of shims/slicc/slicc-env.js, so env -i leaves USER=web_user, HOME=/home/web_user and PATH=/ (homescoop#1530)
```

| check | 132.0.0-6 | 132.0.0-7 |
|---|---|---|
| each of the 8 glues: `'USER': 'web_user'` placeholder (#1530) | present | absent; build.sh fails the link if it comes back |
| each glue: slicc-env.js's `ENV[x] !== undefined` body (#1530) | absent | present |
| each glue: libfs `lookupPath` loop `nlinks <= 40` (package-patches 0014) | `nlinks < 40` | `nlinks <= 40` |
| `THIRD-PARTY-NOTICES.md`: `## homescoop: the slicc shims (shims/slicc, Apache-2.0)` (#1534) | missing | present, with the Apache-2.0 text |
| `scripts/test/shim-notice.test.mjs` | `wasm-binaryen` on `KNOWN_WITHOUT_SHIM_NOTICE` (closed #844) | entry gone; the package guard fails if the section goes missing |

- **#1530, the cause:** build.sh passes its own `--js-library` list, which named slicc-writev.js, slicc-linkat.js and slicc-uname.js but not `shims/slicc/slicc-env.js`, so Emscripten's stock `getEnvStrings` filled in its placeholders. The -6 entry above claimed slicc-env.js for this package; it did not apply. The link now adds slicc-env.js itself.
- **#1534, the cause:** build.sh compiles the shims itself, outside `homescoop_slicc_archive`, so no shims section was written. build.sh now calls `homescoop_notice_slicc_shims`.
- **Package patches:** build.sh now applies `packages/wasm-emscripten/package-patches/*.patch` to the emscripten-tree.sh tree, as wasm-emscripten's build.sh does for its host emcc, and the recipe lists them as inputs. 0014 makes the glue's file system follow `SYMLOOP_MAX` (40) consecutive symlinks instead of 39. 0015 and 0016 add slicc-env.js and `libslicc_realpath.a` to link.py's default slicc link from the packaged `lib/slicc`, which is a no-op here: the emscripten-tree.sh tree has no `lib/slicc`, and the explicit `--js-library` list already has slicc-env.js. `package-patches/libc/0017` (musl realpath's 40th follow) is not applied: wasm-emscripten applies it only to the musl sources it ships and links it from `libslicc_realpath.a`, and this link keeps the sysroot's stock realpath (a later -N can link it).

## 132.0.0-8: the tools on real input (homescoop#1877, #1071; 2026-12-22)

`tools.mjs` runs 30 rows as root and as `ben` (uid 1001, in his own 0700 home). Binaryen and the link flags are the same as in 132.0.0-7, so 132.0.0-7 passes every row. The proofs are an older release where one differs, and broken inputs everywhere else.

**132.0.0-6 fails the symlink rows.** `tools.mjs --expect old` runs it whenever a pull request builds this package. As root and as ben, exactly the 8 `follows 40 symlinks, not 41` rows fail, one per tool, and the other 22 pass:

```text
wasm-opt -O1 ../bn-links/l40.wasm -o linked: rc=1 | Fatal: Failed opening '../bn-links/l40.wasm'
```

On 132.0.0-7 the same command fails with `passed on 132.0.0-7, so the row proves nothing there`.

**Broken inputs, in every run.** After a row passes, it runs again on each input below and must fail with the message shown:

| row | broken input | the row says |
|---|---|---|
| wasm-metadce drops an unreachable export | a graph that also reaches `mul` | `out.wasm exports add mul` |
| wasm-ctor-eval bakes a global | a constructor that first calls an import | `get() is 1 before any constructor ran` |
| wasm2js emits the exports | a module that doesn't export `mul` | `out.mjs exports add, not add mul` |
| wasm-split splits a module | `--split-funcs=add` | `mul is still in the primary module` |
| wasm-emscripten-finalize legalizes an i64 export | `--bigint` | `neg still takes an i64` |
| each of the 8 tools rejects invalid input | a valid module | `rc=0` |
| each of the 8 tools follows 40 symlinks, not 41 | 41 links where 40 should open; 40 where 41 should fail | `Failed opening '../bn-links/l41…'`; `rc=0` |
| each of the 8 tools gets its environment from `env -i` | the variable set to 0; the variable set only in the environment that `env -i` clears | `BINARYEN_PASS_DEBUG=1 did not reach wasm-opt` |
| every tool's output belongs to the user who ran it | the tools run by the other user | `wasm-opt.out belongs to 0:0` |

**Broken glue, by hand.** 132.0.0-7 with one edit in all 8 glues, on slicc-kernel 1.110.7:

| edit | rows that fail, as root and as ben |
|---|---|
| slicc-env.js's `ENV[x] !== undefined` → `false` | the 8 environment rows |
| libfs's `nlinks <= 40` → `nlinks <= 41` | the 8 symlink rows, at 41 links |

**What stays a link check in `node-entry.mjs`:**

- the credential library (see 132.0.0-3 above). `tools.mjs --expect old` on 132.0.0-2 passes the owner row too;
- slicc-env.js in place of Emscripten's `USER=web_user` placeholders. No binaryen tool reads `USER`, `LOGNAME`, `HOME` or `PATH` (`HOME` only appears in that same unused lookup).
