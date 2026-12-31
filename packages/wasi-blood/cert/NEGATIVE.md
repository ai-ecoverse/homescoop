# Negative proof (wasi-blood)

## 0.0.28-1 (2026-12-30)

Run on slicc-kernel 1.232.1's Node entry, users `enforce`, with the package
built from this recipe. All three specs and `test/global-install.mjs` pass.

- **Empty `bin/blood.wasm`:** `cert/checklist.mjs` and `cert/users.mjs` FAIL
  (rc 126).
- **An earlier build of this package, before its first release:**
  `cert/checklist.mjs` FAILS at `blood --version` (rc 134, `wasm trap:
  unreachable`). `src/ir-fixup.mjs` had left one declaration with the wrong
  return type, and LLVM turns a call through such a declaration into a trap
  without a word. `ir-fixup.mjs` now counts that declaration, and `build.sh`
  stops when an object has such a trap.
- **In the specs:** `cert/checklist.mjs` wants exact output from programs that
  blood compiled. A wrong assertion must fail `blood test` and be named, and
  a type error must fail `blood check`. `cert/users.mjs` wants a refusal, and
  no output file, where a user may not read the source or write the target.
