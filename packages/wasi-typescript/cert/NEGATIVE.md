# Negative proof (wasi-typescript)

## 7.1.2-1: TypeScript 7.1, golang.org/x/text v0.44.0

**Date:** 2026-12-24. CI runs both specs on the published 7.0.2-3:

- `modules.mjs` fails with `tsc.wasm links golang.org/x/text v0.38.0, older
  than v0.39.0`. v0.39.0 has the fix of CVE-2026-56852.
- `typescript71.mjs` fails at its first row, with `Property 'getOrInsert' does
  not exist on type 'Map<string, number>'`: 7.0's default target is es2025.

`tsc --noEmit` with type errors exits 2 since 7.1 (7.0.2: 1), as TypeScript 5
does, so `checklist.mjs` and `users.mjs` expect 2.

## 7.0.2-2: users enforce (#819)

**Date:** 2026-10-17. 7.0.2-2 is a CI rebuild of 7.0.2-1 (#864) with the
same source, Go and flags; the cert now boots slicc-kernel 1.102.6 (was
1.23.0) with `"users": "enforce"` and adds `cert/users.mjs`. The published
7.0.2-1 passes both specs there (the command is unchanged), so the
negatives are the setup the spec guards against and an empty wasm:

- `cert/users.mjs` on 7.0.2-1 with `--users off` (how ladder-pr ran the
  cert before this change: as root, no permission checks) → FAIL, 8 cases:
  alice type-checks bob's project including his 0600 file (rc 0), emits
  into `/home/bob/proj/out`, every output is `0:0`, and bob checks alice's
  0700 home.
- `prove-negative.mjs --users enforce` (empty `bin/tsc.wasm`) → FAIL,
  2 of 2 specs (`checklist.mjs`, `users.mjs`).

Under enforce, tsc reports an unreadable file as missing (it never prints
its contents) and an unwritable output with the kernel's EACCES:

```text
../bob/proj/src/index.ts(1,21): error TS2307: Cannot find module './secret' or its corresponding type declarations.
error TS5033: Could not write file '/home/bob/proj/out/index.js': mkdir /home/bob/proj/out: Permission denied.
error TS5058: The specified path does not exist: '/home/alice/proj'.
```

## 7.0.2-1

**Date:** 2026-10-09 (7.0.2-1)
No SLICC patches on this package.

## Empty wasm

`bin/tsc.wasm` replaced with an empty file (what `prove-negative.mjs` does),
`cert/checklist.mjs` on slicc-kernel 1.23.0's Node entry → FAIL
(`CompileError: WebAssembly.compile(): BufferSource argument is empty`).

## Wrong-output cases (in-spec)

`cert/checklist.mjs` asserts the exact `--version` line, an empty `--noEmit`
run on a clean project, the emitted JS and declarations, and, after one return
type changes, the exact cross-file diagnostics (file, line, column, code) with
tsc's exit statuses: 2 for errors, with or without --noEmit, and 1 for a
missing project (TS5058). A tsc that ignored the type error,
stopped at the first file, or reported success with errors fails these
asserts.

## 7.1.2-2: relative names (2027-01-01)

The Go toolchain gets wasm-go's two patches before the build: `syscall-wasip1-file-names.patch`, with which relative names follow the folder the program runs in, and Go's own fix for a nil interface as a map key. tsc has code of its own for WASI that takes the working directory from `PWD`; `wasip1-working-directory.patch` asks Go instead. `cert/names.mjs` tests `--noEmit` of a file and `-p .` under `env -C`, and a name in `/` that starts like a folder there. It needs `/proc/self/cwd`, which slicc-kernel has since 1.196.0. On older kernels names are found as before.

**NEGATIVE:** the published 7.1.2-1 fails it on slicc-kernel 1.232.9.
