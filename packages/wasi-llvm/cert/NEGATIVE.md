
## 21.1.8-2: LLVM Support's notices (homescoop#1046, 2026-10-19)

The published 21.1.8-1 against 21.1.8-2's `cert/check.mjs` (local, macOS, wasi-sdk 34): **FAIL, 1 check.** Its `lib/libLLVMSupport.a` carries `regcomp.c.o`, `blake3.c.o` and `xxhash.cpp.o`, but the package ships only `LICENSE` (LLVM's LICENSE.TXT): there's no `THIRD-PARTY-NOTICES.md` and no `share/licenses/llvm-support`. Every other check passes as before, including the IRBuilder, codegen and `lld::wasm::link` smoke. `check-package-meta.mjs`'s LLVM Support guard (#1155) refuses the same archive without the notices.

## 22.1.8-1: LLVM 22 for Zig 0.17 (homescoop#2930, 2026-12-22)

The published 21.1.8-2 against 22.1.8-1's `cert/check.mjs` (local, macOS, wasi-sdk 34): **FAIL, 4 checks.** Two are the version. The other two are what Zig 0.17's C++ glue needs and LLVM 21 doesn't have: `lib/libclangOptions.a`, and the headers `clang/Options/Options.h` and `llvm/Support/IOSandbox.h`.

`patches/0001` has one new hunk: `mapped_file_region::willNeedImpl`, new in LLVM 22, does nothing on WASI, as `dontNeedImpl` already did. Without it, linking `smoke.cpp` fails with `undefined symbol: posix_madvise` (`Path.cpp.o`).
