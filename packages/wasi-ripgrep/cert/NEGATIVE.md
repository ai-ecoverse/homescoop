# Negative proof (wasi-ripgrep)

## 16.0.0-1

**Date:** 2026-12-07. slicc-kernel 1.132.1 (the browser harness,
`scripts/browser-cert/run.mjs`, the cert kernel in `cert/meta.json`), against
a local build of ripgrep 16.0.0 from this branch's `build.sh` and against the
published `@ai-ecoverse/wasi-ripgrep@15.2.0-5` from npm. The 16.0.0 build
passes `checklist.mjs` and `notices.mjs`. Recorded failures:

- **The published 15.2.0-5** fails `checklist.mjs` at the version row, which
  now reads the version from recipe.yaml:

  ```text
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  + 'ripgrep 15.2.0'
  - 'ripgrep 16.0.0'
  ```

  With that row aside (a scratch copy of the cert whose recipe.yaml says
  15.2.0), each new block fails in turn; each line below is the first
  failure once the blocks above it are set aside too:

  ```text
  AssertionError [ERR_ASSERTION]: --in rc=2 stdout="" stderr="rg: unrecognized flag --in\n"
  AssertionError [ERR_ASSERTION]: -G rc=2 stdout="" stderr="rg: unrecognized flag -G\n"
  AssertionError [ERR_ASSERTION]: -j4: rc=2 stdout="" stderr="rg: unsupported platform\nrg: No files were searched, which means ripgrep probably applied a filter you didn't expect.\nRunning with --debug will show why files are being skipped.\n"
  AssertionError [ERR_ASSERTION]: --files -j2: rc=134 stdout="" stderr="\nthread 'main' (1) panicked at /rustc/48a229ceaefd4985c50990b14116b6d856af0985/library/std/src/thread/functions.rs:131:29:\nfailed to spawn thread: Os { code: 58, kind: Unsupported, message: \"Not supported\" }\n...rg: wasm trap: unreachable\n"
  AssertionError [ERR_ASSERTION]: RIPGREP_THREADS=bogus rc=0 stdout="f.txt:beta\nsub/g.txt:beta two\n" stderr=""
  AssertionError [ERR_ASSERTION]: --max-bytes 8 rc=2 stdout="" stderr="rg: unrecognized flag --max-bytes\n"
  ```

  15.2.0 ignores RIPGREP_THREADS, so its `RIPGREP_THREADS=4`, `=0`,
  `=2 --files` and `=8` rows pass: only the bogus value tells it apart.

- **16.0.0 without `patches/ripgrep-wasi-threads.patch`**: ripgrep takes
  the parallel path for any thread count above 1, and on wasm32-wasip1 that
  path cannot work (ignore's parallel walker has no WASI `DirEntryRaw`, and
  std cannot spawn a thread). `checklist.mjs` fails at `-j4`, and with the
  `-j` and `--threads` rows aside, at the new environment variable:

  ```text
  AssertionError [ERR_ASSERTION]: -j4: rc=2 stdout="" stderr="rg: unsupported platform\nrg: No files were searched, which means ripgrep probably applied a filter you didn't expect.\nRunning with --debug will show why files are being skipped.\n"
  AssertionError [ERR_ASSERTION]: RIPGREP_THREADS=4: rc=2 stdout="" stderr="rg: unsupported platform\nrg: No files were searched, which means ripgrep probably applied a filter you didn't expect.\nRunning with --debug will show why files are being skipped.\n"
  ```

## Published 15.2.0-2 (no grep-cli patch)

**Date:** 2026-10-10

`cert/checklist.mjs` against `@ai-ecoverse/wasi-ripgrep@15.2.0-2` on
slicc-kernel 1.32.0 (Node entry) fails the first stdin case:
`printf 'a\nb\n' | rg b` searches the cwd instead of the pipe.

```text
AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
+ 'f.txt:beta\nsub/g.txt:beta two\n'
- 'b\n'
```

## 15.2.0-3 on a kernel without the null-stdin device

On slicc-kernel 1.32.0 (before slicc-kernel#209), an absent stdin is an empty
pipe (WASI filetype UNKNOWN), so rg reads it and the "no stdin" case fails:

```text
AssertionError [ERR_ASSERTION]: no stdin rc=1 stderr=
```

On 1.34.1 an absent stdin and `< /dev/null` are the null character device
(filetype 2), rg searches the cwd, and every case passes.

## THIRD-PARTY-NOTICES.md names the wrong wasi-sdk (15.2.0-4, homescoop#472)

`cert/notices.mjs` against the published `@ai-ecoverse/wasi-ripgrep@15.2.0-4` on
slicc-kernel 1.34.1:

```text
browser-cert: FAIL packages/wasi-ripgrep/cert/notices.mjs
AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
+   "## wasi-libc (wasi-sdk-31; Rust's self-contained wasm32-wasip1 libc)"
-   "## wasi-libc (wasi-sdk-33; Rust's self-contained wasm32-wasip1 libc)"
```

Rust 1.98.1 builds its self-contained wasm32-wasip1 libc with
`WASI_SDK_PATH=/tmp/wasi-sdk-33.0-x86_64-linux`. The four licence files are
the same at both tags, so only the heading and the URLs were wrong.
`scripts/check-rust-wasi-sdk.mjs` now checks the table against that
Dockerfile on every build.
