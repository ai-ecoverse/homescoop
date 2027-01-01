# Negative proof (wasi-tsrs)

## 0.18.0-1

**Date:** 2026-10-20. slicc-kernel 1.132.1's Node entry, `users: enforce`,
`cert/*.mjs` against the locally built `package.tgz`. All three specs pass.
Recorded failures:

- **Empty wasm** (`bin/tsrs.wasm` emptied, what `prove-negative.mjs` does):
  `checklist.mjs` and `users.mjs` FAIL
  (`CompileError: WebAssembly.compile(): BufferSource argument is empty`).
- **Upstream's module** (`tsrs.wasm` from `@tsrs/wasm@0.18.0-ts7.1.0-dev.20260929`
  in place of ours): `checklist.mjs` FAIL
  (`tsrs: no WASI command (it exports no _start)`). `users.mjs` FAIL
  (rc 126). It is a reactor for a JS host, which is why this package
  builds its own `_start` command.
- **`cert/users.mjs` with users `off`**: FAIL. Alice type-checks bob's
  project, including his 0600 file (rc 0).

`notices.mjs` reads only `THIRD-PARTY-NOTICES.md`, so it passes in all three
cases above.

Under enforce, tsrs reports an unreadable file as missing (it never prints
its contents). It reports each output it can't write with Rust's `io::Error`
text (WASI errno 2 is EACCES):

```text
../bob/proj/src/index.ts(1,21): error TS2307: Cannot find module './secret' or its corresponding type declarations.
error TS5033: Could not write file '/home/bob/proj/out/index.js': Permission denied (os error 2).
error TS5058: The specified path does not exist: '/home/alice/proj'.
```

## Wrong-output cases (in-spec)

`cert/checklist.mjs` asserts the following:

- the exact `--version` line;
- an empty `--noEmit` run on a clean project;
- the emitted JS and declarations;
- after one return type changes, the exact cross-file diagnostics (file,
  line, column, code);
- the exit statuses that go with them.

Those statuses are TypeScript 7.1's, which native tsrs 0.18.0 shares. Errors
exit 2 with or without `--noEmit`; wasi-typescript's 7.0.2 exits 1 for
`--noEmit`. A missing project exits 1 (TS5058). A compiler that ignored the
type error, stopped at the first file, or reported success with errors
fails these asserts.

## 0.18.0-2: nested expressions (homescoop#1498, 2026-10-21)

Not a fix: the limit is documented and guarded. 0.18.0-1 type-checks up to about 815 `+` terms and 571 nested parentheses on slicc-kernel 1.134.3 (bisected), then exits 70 with `RangeError: Maximum call stack size exceeded`.

The recursion is upstream tsrs's (parser and checker), not homescoop's command crate. It runs on V8's native stack for the kernel's worker, not on the 80 MiB wasm shadow stack. Local builds at `-Os` (upstream's), `-O3`, `-Oz` and without wasm-opt reached 815–831 terms and 571–846 parentheses, so frame size isn't the lever. A deeper limit needs either a larger native stack where the kernel runs the process (asked of the Kernel Coordinator), or iterative binary-expression handling upstream. `cert/depth.mjs` passes on 0.18.0-1 too: it pins the current depth and the error, so a regression to a shallower limit or a hang fails.

## 0.20.0-1: upstream system API and recipe-derived version

On 2026-11-02, ladder-build run 41450698783 at ad986fc32bbcbc0a0f4109b4b2ee0524ae1a148a failed both host-build and rebuild with E0425: `sys::osSys` does not exist. Upstream tag v0.20.0 (d197eeea709616d61930c2bd5eac048471e404b8) exports `sys::OsSys`; its native CLI uses that type for the leaked system reference too. The command crate now follows that API.

The version assertion in `cert/checklist.mjs` reads the upstream version from the recipe and requires it in the compiler's version line. The previous published `@ai-ecoverse/wasi-tsrs@0.18.0-2` was downloaded from npm and its actual `tsrs.wasm --version` output was captured through Node WASI. It exited 0 and reported `tsrs 0.18.0-ts7.1.0-dev.20260929`; feeding that result to the committed checklist failed its version assertion (`ERR_ASSERTION`, operator `match`) against this recipe. NEGATIVE: PASS. The remaining project, emit, diagnostic and permission checks still run in CI.

## 0.25.0-2: /name and name are different files (slicc-kernel#2704, 2026-12-22)

- **What was wrong:** wasi-libc and Rust's std drop the leading slash, so the published 0.25.0-1 compiles the working directory's `x.ts` for `tsrs /x.ts` and writes the result beside it. `--outDir /out` lands in the working directory too. The command crate also took `PWD` unchecked, so a stale one made tsrs work in the folder it names.
- **The change:** tsrs.wasm links a wasi-libc with homescoop's path lookup (`scripts/wasi-libc-paths.sh`), whose getcwd names the real working directory, `main()` no longer changes to `PWD`, and the command has `"preopenRoot": true`.
- **Negative:** 0.25.0-1 fails `cert/root-names.mjs` with 37 of 104 rows wrong (slicc-kernel 1.195.3, users enforced): 28 reads, 2 with a stale `PWD`, 4 writes and 3 where `/tsconfig.json` isn't found. 0.25.0-2 passes all 104 on 1.195.3 and 1.208.0.
- **The kernel floor:** `>=1.195.3`, the package's first, and the cert runs on it. It is the first kernel that applies `"preopenRoot"` however tsrs is started and that asks for search permission on a folder before it follows `..` out of it. Kernels before 1.30.0 ignore `"preopenRoot"`, and 0.25.0-2 would be worse there than 0.25.0-1.

## 7.1.0-1: TypeScript 7.1.2, --showConfig, and builds that reuse their work (2027-01-01)

- **`--showConfig` is new:** the published 0.25.0-2 fails `cert/project.mjs` at that row: exit 5, `error: --showConfig is not supported by tsrs.` It passes the `tsrs -b` rows before it.
- **`.tsbuildinfo`:** since 7.1.0-rc.1, tsrs reuses the file only if the same tsrs build wrote it, and a build that can't name its commit reuses none. A source archive has no Git data. So a first local build of 7.1.0, without the commit, failed `cert/project.mjs` at the second `tsrs -b`: `'lib/tsconfig.json' is out of date because tsrs version '7.1.0+ts.715a8bf8d11b.unknown' names no commit, so buildinfo files are never reused`. `build.sh` now takes the commit from GitHub's archive, and fails if tsrs.wasm doesn't name it.
- **Compared with 0.25.0-2 and with native tsrs 7.1.0** in 33 commands (slicc-kernel 1.232.11): apart from the version line, `--showConfig` and the build times, the output and the exit status are those of 0.25.0-2. Native tsrs gives the same exit statuses, except for `--api`, which this command doesn't have.

## Upstream: an unreadable source file is left out without a message

`cert/unreadable.mjs` pins what tsrs does today, and passes on 0.25.0-1 as well. Native tsrs (`@tsrs/darwin-arm64` 0.25.0-ts7.1.0-beta), run on macOS with the file at mode 000, does the same: exit 0 and no output when the file is named or matched by `include`, no `.js` for it with `--outDir`, and TS2307 when it is imported. TypeScript 6.0.3's `tsc` exits 2 with TS6053 for the first two. homescoop doesn't patch it; the README says so.
