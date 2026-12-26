# Negative proof (wasi-ftlc)

## 0.4.23-1 (2026-12-26)

Run on slicc-kernel 1.224.1's Node entry, users `enforce`. All three specs
pass there, in the sync and the async process host, and on 1.196.0, the
`engines` floor.

- **Without `0001-wasi-the-real-working-directory-and-root.patch`:**
  `cert/root-names.mjs` FAILS, 43 of 72 rows wrong. In `/ftlcnames/sub`,
  `ftlc /ftlcn.c` compiles the working directory's file (9, want 7), with
  `PWD=/tmp` `ftlc ftlcn.c` compiles `/tmp`'s (13, want 9), and a program that
  ftlc compiled opens the same wrong files. `cert/checklist.mjs` passes, since
  bash keeps `PWD` right and it names nothing in `/`.
- **In the specs:** `cert/checklist.mjs` wants exact output and exit statuses
  from compiled programs, and an undeclared name must be an error with its
  line and column, exit 1 and no output file.
