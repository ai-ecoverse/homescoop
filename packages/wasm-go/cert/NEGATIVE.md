# Negative proof (wasm-go)

**Date:** 2026-10-16, on slicc-kernel 1.102.6 (the root package.json pin), users enforce. This is the package's first cert (homescoop#426). The build is this recipe's, with Go 1.26.5 from `scripts/install-go.sh`.

`prove-negative.mjs` can't corrupt this package: there's no command wasm, since the tools and archives aren't `slicc.commands`. Instead, the build's tarball with `goroot/pkg/tool/wasip1_wasm/compile` emptied fails `cert/hello.mjs`:

```
browser-cert: FAIL packages/wasm-go/cert/hello.mjs
AssertionError [ERR_ASSERTION]: compile -V: /node_modules/@ai-ecoverse/wasm-go/goroot/pkg/tool/wasip1_wasm/compile: command not found
```

## The spec isn't vacuous

`hello.mjs` builds an importcfg from every archive `find` lists in the std package. As `cone`, it compiles `hello.go` (fmt and os) with wasm-go's `compile`, then links it with `link`:
- wasip1: the binary runs in the kernel and must print `hello from go 42 <argc>`;
- linux/amd64: the output must be a 64-bit little-endian ELF over 1 MB.

wasm-go's spec also checks `compile`, `link` and `asm -V` for `version go1.26.5`.

## 1.27.2-1: the version label and the assembler headers (homescoop#746, #747; 2026-10-17)

Runs: slicc-kernel 1.110.1, users enforce, `scripts/browser-cert/run.mjs`, the specs as in this PR. The wasm-go-std-wasip1 next to each wasm-go is the matching one.

- **The published 1.26.5-2**, with std 1.26.5-1: `hello.mjs` passes. `asm.mjs` fails, because the package has no `goroot/pkg/include`:
  ```
  browser-cert: FAIL packages/wasm-go/cert/asm.mjs
  AssertionError [ERR_ASSERTION]: goroot/pkg/include: find: '/node_modules/@ai-ecoverse/wasm-go/goroot/pkg/include': No such file or directory
  ```
- **1.27.2-1 as Renovate's #742 first built it**: this build, with `slicc.go.version` put back to `go1.26.5`. `asm.mjs` passes. `hello.mjs` fails:
  ```
  browser-cert: FAIL packages/wasm-go/cert/hello.mjs
  AssertionError [ERR_ASSERTION]: package.json slicc.go.version is goroot/VERSION (homescoop#746)
  ```
- **This PR's 1.27.2-1**, with std 1.27.2-1: both specs pass. `asm.mjs` checks four things. Without `-I` the assembler can't open `textflag.h`, which is upstream Go's behaviour too: `go build` passes `-I $GOROOT/pkg/include`. With `-I goroot/pkg/include`, `-gensymabis` and the object assemble. `compile -symabis` takes the declaration. The object is appended to main's archive, and the linked program prints `asm says 42`.

## 1.27.2-2: Go's PATENTS (homescoop#897; 2026-10-20)

`cert/licence.mjs` against the published @ai-ecoverse/wasm-go@1.27.2-1: FAIL, `PATENTS is not in the package`, and `files[]` doesn't list it. -1 staged Go's `LICENSE` alone. -2 copies `PATENTS` from the pinned `go1.27.2.src.tar.gz` too.

## 1.27.4-2: the `go` command (PR #2177; 2026-11-19)

Runs: PR #2177's CI at cb78a580, the cert job on the cert kernel slicc-kernel 1.191.2, users enforce, `scripts/browser-cert/run.mjs --spec go.mjs`. The wasm-go-std-wasip1 next to each wasm-go is the peer tarball.

- **The published 1.27.4-1** has no `slicc.commands`, so there is no `go`:
  ```
  browser-cert: FAIL packages/wasm-go/cert/go.mjs
  AssertionError [ERR_ASSERTION]: rc=127  go: command not found
  ```
- **This build with the PR's first driver** (`bin/go.mjs` replaced by bbfc9642's `src/go.mjs`, sha256 `623901656236dbb7…`): the archive cache ignored embedded file contents (#2180), so an edited asset is not compiled again:
  ```
  AssertionError [ERR_ASSERTION]: an edited embedded file is compiled again: rc=0 embed static/a.txt "hi\n" …
  ```
  The driver's other defects in that version (a module cache trusted without go.sum, module and import paths with `..`, unbounded zips, GOPRIVATE modules fetched through GOPROXY, `-asmflags` ignored, go.work ignored, no version check) fail `scripts/test/wasm-go-driver.test.mjs`: 11 of its 14 tests fail on bbfc9642's go.mjs.
- **This PR's 1.27.4-2**: go.mjs passes on 1.191.2 and on the `engines.slicc-kernel` floor, 1.88.0 (an `extra_kernels` run), the oldest kernel verified green; 1.86.0 and 1.87.0 were not tried. On 1.85.0, 1.80.0, 1.76.0 and 1.65.0 it fails with `go: cannot run asm: EACCES`: those kernels have no chmod (no `ctx.fs.chmod` for JS programs, no `kernel.chmod`; slicc-kernel#515 brought both in 1.86.0), so the tools keep the default modes and the driver cannot make what it links executable.

### The module cache is hashed again on use (homescoop#2181)

0dcc9075 compared only the h1 in `.slicc-ok` with go.sum, so files changed under a valid marker were compiled. With 0dcc9075's driver in this build, cert/go.mjs fails (slicc-kernel 1.191.2, users enforce, run by hand):

```
browser-cert: FAIL packages/wasm-go/cert/go.mjs
AssertionError [ERR_ASSERTION]: a modified file under a valid .slicc-ok is refused: rc=0
evil, slicc
```

With the fix it passes, and the driver tests for a modified, extra, new-directory and removed file fail on 0dcc9075.

## 1.27.5-2: vendor/modules.txt and the std hint (homescoop#2182; 2026-12-18)

The `go` command is our own JS driver (`bin/go.mjs`), since cmd/go can't drive the toolchain in WASI. Its vendor support read packages from `vendor/<import path>` and never ran cmd/go's `checkVendorConsistency`, so no homescoop patch or build flag turned the check off: the driver never had it. 1.27.5-2 ports it, with go's wording.

Runs: slicc-kernel 1.191.2 (the cert kernel), users enforce, `scripts/browser-cert/run.mjs --spec go.mjs` by hand on this Mac, with wasm-go-std-wasip1 1.27.5-1 beside each wasm-go.

- **The published 1.27.5-1** (npm integrity `sha512-OXR4JX3Z…`): a `go.mod` that requires example.test/Greet v1.1.0 over a `vendor/modules.txt` that lists v1.0.0 builds the stale vendored code and runs it:
  ```
  browser-cert: FAIL packages/wasm-go/cert/go.mjs
  AssertionError [ERR_ASSERTION]: a vendor/modules.txt that does not match go.mod stops the build: rc=0
  stale, vendor
  ```
- **This PR's 1.27.5-2** (1.27.5-1's tarball with this PR's `bin/go.mjs`, `package.json` and `README.md`, the only files build.sh stages differently; CI's cert runs the real build): go.mjs passes. The same tree stops with rc 1 and go's `go: inconsistent vendoring in /home/gopher/stale:` message, both mismatch lines and the `go mod vendor` hint. `GOOS=linux GOARCH=amd64 go build` with no linux-amd64 std installed says `install @ai-ecoverse/wasm-go-std-linux-amd64@~1.27.5-0 (any 1.27.5-N works)`. 1.27.5-1 said `install @ai-ecoverse/wasm-go-std-wasip1 of the same version`, which reads as 1.27.5-1's own npm version.

`scripts/test/wasm-go-driver.test.mjs` pins the rest against go 1.27.4's output: each inconsistency cmd/go reports, `## go` lines for `-lang`, a vendored module go.mod doesn't require, an unlisted vendored package, `-mod=mod` and `-mod=readonly` leaving `vendor/` out, and the std hint. Its four new tests fail on 1.27.5-1's `bin/go.mjs`, which is byte for byte main's `src/go.mjs` before this PR.

### The compile trap on large functions (homescoop#2193)

The trap reported on github.com/robertkrimen/otto v0.5.1 is in Go's runtime, not the kernel: wasmtime 48 traps the same way with 1.27.4-2's and 1.27.5-1's `compile`, and an unstripped go1.27.4 build names the frame, `runtime.mapaccess2` from `cmd/compile/internal/ssa.cse` (`f.auxmap[v.Aux]`). `-c=1` and `GOGC=off` change nothing. It is Go issue 83042: wasm maps use 32-bit hashes, but `interhash` and `nilinterhash` return the full 64-bit seed for a nil interface, so once a map with interface keys has more than one table (about 900 entries), a nil key indexes past the directory. otto's 8,300-line `newContext` has that many distinct Aux values. Go fixed it on master for Go 1.28 (f2858e6, runtime: trim nil interface hashes on wasm, two lines in runtime/alg.go); `runtime-nil-interface-hash.patch` is that change, applied to the tree the wasip1 tools are built from.

- **The published 1.27.5-1**, `cert/bigfunc.mjs` (one function with 1000 distinct string constants), slicc-kernel 1.191.2, users enforce:
  ```
  browser-cert: FAIL packages/wasm-go/cert/bigfunc.mjs
  AssertionError [ERR_ASSERTION]: compile hashes a nil Aux in a map past one table (Go issue 83042): rc=1
  # example.com/big
  /node_modules/@ai-ecoverse/wasm-go/goroot/pkg/tool/wasip1_wasm/compile: wasm trap: memory access out of bounds
  ```
- **With the patch** (a `compile` built from go1.27.5 with it, in 1.27.5-1's tarball with this PR's `bin/go.mjs`): all five specs pass, and bigfunc prints `1000 k999`. Under wasmtime the patched `compile` builds otto v0.5.1, and the program runs.

## 1.27.5-3: file names in compile, link and asm (2027-01-01)

`syscall-wasip1-file-names.patch` changes `syscall/fs_wasip1.go` in the tree the tools are built from. A granted folder matches a name only as a whole, and relative names follow the folder the program runs in.

- **The published 1.27.5-2** with the new std, slicc-kernel 1.232.9, users enforced: `cert/names.mjs` fails with 10 of 18 rows wrong, all in `compile` and `asm`. The `go` command is a JS program, and its rows were right before.
- **1.27.5-3** passes. The `go` command's floor stays at slicc-kernel 1.88.0, where `go.mjs` passes. The cert's kernel is 1.232.9, since relative names need `/proc/self/cwd`, which slicc-kernel has since 1.196.0. On older kernels the tools find relative names as before.
