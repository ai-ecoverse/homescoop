# Negative proof (wasm-go-std-wasip1)

**Date:** 2026-10-16, on slicc-kernel 1.102.6 (the root package.json pin), users enforce. This is the package's first cert (homescoop#426). The build is this recipe's, with Go 1.26.5 from `scripts/install-go.sh`.

`prove-negative.mjs` can't corrupt this package: there's no command wasm, since the tools and archives aren't `slicc.commands`. Instead, the build's tarball with `goroot/pkg/wasip1_wasm/fmt.a` removed fails `cert/hello.mjs`:

```
browser-cert: FAIL packages/wasm-go-std-wasip1/cert/hello.mjs
AssertionError [ERR_ASSERTION]: compile: hello.go:4:2: could not import fmt (open : Invalid argument)
```

## The spec isn't vacuous

`hello.mjs` builds an importcfg from every archive `find` lists in the std package. As `cone`, it compiles `hello.go` (fmt and os) with wasm-go's `compile`, then links it with `link`:
- wasip1: the binary runs in the kernel and must print `hello from go 42 <argc>`;
- linux/amd64: the output must be a 64-bit little-endian ELF over 1 MB.

wasm-go's spec also checks `compile`, `link` and `asm -V` for `version go1.26.5`.

## 1.27.2-1: the version label (homescoop#746; 2026-10-17)

Runs: slicc-kernel 1.110.1, users enforce, `scripts/browser-cert/run.mjs`. The wasm-go next to it is 1.27.2-1, this PR's build, as the cert installs it.

- **The published 1.26.5-1** fails `hello.mjs`. Its `slicc.go.version` doesn't match the toolchain's `goroot/VERSION`, so seven's go driver would pair a 1.27.2 compile with 1.26.5 archives:
  ```
  browser-cert: FAIL packages/wasm-go-std-wasip1/cert/hello.mjs
  AssertionError [ERR_ASSERTION]: package.json slicc.go.version is the wasm-go toolchain version it pairs with (homescoop#746)
  + 'go1.26.5'
  - 'go1.27.2'
  ```
- **1.27.2-1 as Renovate's #742 first built it** (`slicc.go.version` still `go1.26.5`) fails `hello.mjs` the same way. This PR's 1.27.2-1 passes.

## 1.27.2-2: Go's PATENTS (homescoop#897; 2026-10-20)

`cert/licence.mjs` against the published @ai-ecoverse/wasm-go-std-wasip1@1.27.2-1: FAIL, `PATENTS is not in the package`, and `files[]` doesn't list it. -1 staged Go's `LICENSE` alone. -2 copies `PATENTS` from the pinned `go1.27.2.src.tar.gz` too.

## 1.27.5-2: a nil interface map key (homescoop#2610; 2026-12-19)

Go issue 83042 is in the runtime, so it reaches every program users build, not only wasm-go's `compile`. wasm maps use 32-bit hashes, but `interhash` and `nilinterhash` return the full 64-bit seed for a nil interface. Once a map with interface keys has more than one table (over 1024 entries), a nil key indexes past the directory. wasm-go 1.27.5-2 carries Go's fix (f2858e6, Go 1.28) for the tree its tools are built from. Until this release, the std archives programs link were built without it.

Runs: slicc-kernel 1.110.1 (this cert's kernel), users enforce, `scripts/browser-cert/run.mjs --spec nilkey.mjs --spec hello.mjs` by hand on this Mac, with the published wasm-go 1.27.5-2 (npm integrity `sha512-05e5heBy…`) as the cert installs it.

- **The published 1.27.5-1** (npm integrity `sha512-qf+jQ7hz…`): `hello.mjs` passes. In `nilkey.mjs`, `go build` links the program, and its first nil key traps:
  ```
  browser-cert: FAIL packages/wasm-go-std-wasip1/cert/nilkey.mjs
  AssertionError [ERR_ASSERTION]: a nil any key in a map past one table hashes inside the directory (Go issue 83042): rc=134

  nilkey: wasm trap: memory access out of bounds
  ```
- **This PR's 1.27.5-2**: `build.sh` applies wasm-go's `runtime-nil-interface-hash.patch` to the Go tree the archives are compiled from, and CI's cert runs `nilkey.mjs` on the real build.

The spec runs the `any` and `error` cases separately, so each hunk is pinned. The same program, built by host go 1.27.4 for wasip1 and run in wasmtime 48, traps in both cases without the patch. With only the `nilinterhash` hunk (a `-overlay` of `runtime/alg.go`), `any` passes and `error` still traps. With both hunks, both cases print what the spec expects.

## 1.27.5-3: file names in the programs you build (2027-01-01)

`build.sh` applies wasm-go's `syscall-wasip1-file-names.patch` to the tree the archives are compiled from. A granted folder matches a name only as a whole, and relative names follow the folder the program runs in.

- **The published 1.27.5-2**, slicc-kernel 1.232.9, users enforced: `cert/names.mjs` fails with 44 of 228 rows wrong, before it comes to its last 15.
- **1.27.5-3** passes all 243, on slicc-kernel 1.196.0 too. 1.195.3 has no `/proc/self/cwd`, and there relative names are found as before.
- **Other hosts:** the same program, built with and without the patch, ran on Node's WASI and on wasmtime 48 with five sets of granted folders and four values of `PWD`, 40 runs. The results differ in two names: `/tmpx`, which was `/tmp/x` where `/tmp` is granted by itself, and `../x` where `.` is granted and `PWD` isn't set, which was `x` and now fails. `.x` does the same there. Neither test folder had a `proc`; on a Linux host that grants `.` and `/proc`, relative names follow the real working directory as they do in SLICC.
- **Imports:** every program now imports `path_readlink`.
