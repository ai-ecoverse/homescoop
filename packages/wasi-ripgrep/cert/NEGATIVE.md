# Negative proof (wasi-ripgrep)

## 16.0.0-2: `/name` and `name` (slicc-kernel#2704, 2026-12-22)

wasi-libc drops the leading slash before it chooses a preopened folder, so `/name` and `name` were the same file. The published 16.0.0-1 fails 34 of `cert/root-names.mjs`'s 120 rows (slicc-kernel 1.132.1, users enforce, run on `createNodeKernel()`; `cert/meta.json` `negatives` runs it in the browser). None of the 34 is with `/` as the working directory. As root and as a user, in `/rgnames/sub`, which has its own `tmp/`:

| Command | 16.0.0-1 | Expected |
| --- | --- | --- |
| `rg marker tmp/rgt.txt` | `/tmp/rgt.txt`'s text | the working directory's |
| `rg marker /rgboth.txt` | the working directory's text | the root's |
| `rg marker /rghere.txt` (not in `/`) | the working directory's text, rc 0 | No such file or directory, rc 2 |
| `rg marker /rgroot.txt` (only in `/`) | No such file or directory, rc 2 | its text |
| `rg marker /rgsecret.txt` (root's, 0600), as a user | the working directory's text | Permission denied, rc 2 |
| `rg marker` | also the files that `/rgnames/.ignore` and `/.ignore` name, and `/tmp`'s text as `tmp/rgt.txt` | neither |
| `rg --files --max-depth=1 /` | the working directory's files | the root's |

`"preopenRoot": true` is needed too. With it taken out of 16.0.0-2's manifest, `test/node-kernel.mjs` gets `Capabilities insufficient (os error 76)`, rc 2, for `/rgboth.txt`, `/` and `/tmp/../rgboth.txt`, and `/.ignore` doesn't apply.

### Old kernels

slicc-kernel 1.34.1 is the oldest kernel that can start this package, not a promise that it follows today's path or user rules. 1.195.3 is the earliest one that passes all controls. Before that, the kernel itself resolves some names with `..` differently, and 16.0.0-1 gets the same names wrong. Five rows on 1.34.1 change from one wrong file to another:

| slicc-kernel | Name | Result | 16.0.0-1 |
| --- | --- | --- | --- |
| before 1.195.3 | `/locked/../name`, where the user may not search `/locked` (0700) | reads `/name`, if the user may read that file; should be Permission denied (slicc-kernel#1975) | the same |
| 1.34.1 | `/tmp/link/../name`, `/link/../name` through a symlink | the file beside the link, not beside its target | the same |
| 1.34.1 | `/tmp/file/../name`, `/tmp/missing/../name` | `/tmp/name`; should be Not a directory and No such file | the same |
| 1.34.1 | `/file/../name` and `/missing/../name`, each run in a nested and in a top-level folder: **4 changed rows** | the root's `name`; should be Not a directory and No such file | the working directory's `name`, wrong too |
| 1.34.1 | `link/../name`, `link` a symlink in a nested working directory: **1 changed row** | the working directory's `name`; should be the one beside the link's target | the root's `name`, wrong too |

1.34.1 has no users, so no permission is involved there. In 445 rows on 1.34.1, 1.132.1 and 1.209.2, no name went from Permission denied to readable, and none that 16.0.0-1 got right is wrong now.

`cert/locked-parent.mjs` pins the first row, as root and as a user: Permission denied on 1.209.2. On the cert kernel, 1.132.1, it records the known result and doesn't count it as a passed permission check. Its other rows check that the folder's own files stay closed to the user. 16.0.0-1 fails it at its first row, `/lockbeside.txt` read from `/lockwalk/sub`.

### Inherited descriptors

The kernel gives a WASI program's folders the descriptors from 3 up, so `rg x /dev/fd/3 3<file` finds a folder there, in 16.0.0-1 too. `"preopenRoot": true` takes the next two numbers as well: with 13 folders, `rg x /dev/fd/16 16<file` and `17<file` worked in 16.0.0-1 and find a folder now. Higher numbers, `<(command)` (63), `-f -` and `< file` work as before (checked by hand on 1.132.1 and 1.209.2).

## users: enforce and cert/users.mjs (homescoop#819, 2026-12-21)

The cert now boots its kernel with `"users": "enforce"`. The published 16.0.0-1 (tarball sha256 `16a7c697…`) passes the whole cert that way on the cert kernel, slicc-kernel 1.132.1 (`scripts/browser-cert/run.mjs`, headless Chromium): `checklist.mjs`, `notices.mjs` and `users.mjs`. `users.mjs` passes on the dev pin, 1.205.9, too, and on the published 15.2.0-5. It adds coverage, so the published version passes it. How it fails:

- **With `--users off`**, the first check fails, because the kernel makes cone's home 0755, not 0700:

  ```text
  AssertionError [ERR_ASSERTION]: cone's home is 0700 and its files are cone's
  + '755 1000:1000 .\n644 1000:1000 notes/a.txt\n600 1000:1000 priv.txt\n'
  - '700 1000:1000 .\n644 1000:1000 notes/a.txt\n600 1000:1000 priv.txt\n'
  ```

  With that line set aside (a scratch copy), ctwo reads cone's 0600 file:

  ```text
  AssertionError [ERR_ASSERTION]: ctwo: rg beta /home/cone/priv.txt: stdout (stderr=)
  + 'secret beta\n'
  - ''
  ```

- **The expected output is native ripgrep 16.0.0's.** It was built from the recipe's `.crate` (sha256 `bc0622e5…`) with Rust 1.98.1 and run on macOS as a user, with `-j1`, since this build always runs one thread (`patches/ripgrep-wasi-threads.patch`). With chmod 000 standing in for the other user's files and root's 0700 directory, and with `/private/etc/master.passwd` (root, 0600) and `/var/root` (root, 0750), it prints `rg: <path>: Permission denied (os error 13)` for an unreadable file in a readable directory, and `rg: <path>: IO error for operation on <path>: Permission denied (os error 13)` for an unreadable directory or a file inside one, rc 2. In a tree with both, `--sort=path` prints the readable match and the two errors in path order, rc 2. WASI's EACCES is `os error 2`. ripgrep's parallel walker, which this build never takes, says `rg: <dir>: Permission denied` for an unreadable directory.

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
