# Negative proof (wasi-bat)

## 0.27.0-2: `/name` and `name` (slicc-kernel#2704, 2026-12-22)

wasi-libc drops the leading slash before it chooses a preopened folder, so `/name` and `name` were the same file. The published 0.27.0-1 fails 24 of `cert/root-names.mjs`'s 132 rows and 6 of `cert/root-writes.mjs`'s 8 (slicc-kernel 1.208.0, users enforce, run on `createNodeKernel()`; `cert/meta.json` `negatives` runs them in the browser). From a folder below `/`:

| Command | 0.27.0-1 | Expected |
| --- | --- | --- |
| `bat /name` | the working directory's text | the root's |
| `bat /name`, only in the working directory | its text, rc 0 | No such file or directory, rc 1 |
| `bat /name`, only in `/` | No such file or directory | its text |
| `bat /name` (root's, 0600), as a user | the working directory's text | Permission denied |
| `bat tmp/name` | `/tmp/name`'s text | the working directory's |
| `BAT_CONFIG_PATH=/name bat --generate-config-file`, `BAT_CACHE_PATH=/name bat cache --build` | written into the working directory, reported as `/name` | written to `/`; for a user, an error and no file |
| `BAT_CACHE_PATH=tmp/name bat cache --build` | written into `/tmp` | written into the working directory's `tmp` |

### Old kernels

slicc-kernel 1.34.1 is the oldest kernel that can start this package, not a promise that it follows today's path or user rules. 1.195.3 is the earliest one that passes all controls. The controls on 0.27.0-1 (with and without `"preopenRoot": true`, which changes no row there) and on 0.27.0-2:

| slicc-kernel | Rows | 0.27.0-1 wrong | 0.27.0-2 wrong | Right in 0.27.0-1, wrong in 0.27.0-2 |
| --- | --- | --- | --- | --- |
| 1.29.0 to 1.29.2 (below the floor) | 91 | 33 | 51 | **21** |
| 1.30.0 to 1.34.1 | 91 | 33 | 21 | 0 |
| 1.167.1, 1.195.2 | 180 | 36 | 6 | 0 |
| 1.195.3, 1.208.0 | 180 | 30 | 0 | 0 |

- **Why there is a floor:** kernels before 1.30.0 ignore `"preopenRoot"`. `bat /name` run from `/`, and names that leave a top-level folder through `..`, worked there in 0.27.0-1 and would fail with `Capabilities insufficient (os error 76)`.
- **Known result on 1.34.1, not a pass:** the kernel drops `x/..` before it looks at `x`, so 21 rows through a symlink, a file or a missing folder read the wrong file. 0.27.0-1 gets them wrong too. **Five change from one wrong file to another:** `/file/../name` and `/missing/../name`, each in a nested and in a top-level folder (the root's now, the working directory's before), and `link/../name` in a nested folder (the working directory's now, the root's before). 1.34.1 has no users.
- **Known result before 1.195.3, not a passed permission check:** a user may leave a folder it may not search through `..`, as in `/locked/../name` (slicc-kernel#1975): 6 rows on 1.167.1 and 1.195.2, the same in 0.27.0-1.
- **Intended:** as root, a config or cache named `/name` is now written to `/`. For a user it is refused, and nothing is written elsewhere.

In no row does a name go from Permission denied to readable.

## 0.27.0-1

**Date:** 2026-12-05. slicc-kernel 1.167.1 (the browser harness,
`scripts/browser-cert/run.mjs`), `users: enforce`, the four specs against a
locally built `package.tgz` of bat 0.27.0 and against the published
`@ai-ecoverse/wasi-bat@0.26.1-1` from npm. The 0.27.0 build passes all four
specs. Recorded failures:

- **Empty wasm** (`prove-negative.mjs`, the 0.27.0 build): all four specs
  FAIL, as for 0.26.1-1.

- **The published 0.26.1-1** fails three of the four specs. `users.mjs`
  passes: nothing it checks changed in 0.27.0.
  - `checklist.mjs`, the version row, which now reads the version from
    recipe.yaml:

    ```text
    AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
    + 'bat 0.26.1\n'
    - 'bat 0.27.0\n'
    ```

    With that row aside (a scratch copy whose recipe.yaml says 0.26.1), the
    `--decorations=auto` row fails, because 0.26.1 numbers the lines of
    `bat --color=always --style=numbers t.rs` on a pipe
    (`stdout="\u001b[38;5;246m   1\u001b[0m \u001b[38;5;81mfn…`). With that row
    aside too, the first-run cache row fails, because 0.26.1 does not build
    the cache by itself:

    ```text
    AssertionError [ERR_ASSERTION]: the first run builds the cache: rc=0 stdout="\u001b[38;5;231mhello world\u001b[0m\n" stderr=""
    ```

  - `notices.mjs`: `an Oniguruma section` (0.26.1-1 links onig_sys 69.9.1,
    not 69.9.3; console 0.16.0 and onig 6.5.1 differ too).
  - `syntax.mjs`: 0.26.1-1 never finishes 0.27.0's 207 syntax tests
    (`Runtime.evaluate: no answer in 120000 ms`, twice). It hangs on
    `Svelte/comment_after_expression.svelte`, the JavaScript and Svelte
    block-comment hang that bat 0.27.0 fixed. With that one file skipped,
    `12 of 206 differ from upstream's highlighted output`: COBOL (2), CUE,
    Caddyfile, the three Tcl and Expect shebang files and `XML/solution.slnx`
    are new in 0.27.0, and CSV (2), Kotlin and Rust (`async`, `await`)
    changed.

- **Without the spawn-failure hunk of
  `patches/bat-wasi-no-builtin-pager.patch`**: bat 0.27.0 warns on stderr
  when a pager doesn't start, and on WASI no pager ever starts. The paging
  rows of `checklist.mjs` FAIL, and with their stderr checks aside the pty
  rows FAIL too, because the warning is the first line on the terminal:

  ```text
  AssertionError [ERR_ASSERTION]: --paging=always: rc=0 stdout="fn main() {\n    println!(\"hi\");\n}\n" stderr="\u001b[33m[bat warning]\u001b[0m: Pager 'less' not found, outputting to stdout instead\n"
  AssertionError [ERR_ASSERTION]: pty 60: top rule
  + "[bat warning]: Pager 'less' not found, outputting to stdout instead"
  - '─────┬──────────────────────────────────────────────────────'
  ```

## 0.26.1-1

**Date:** 2026-10-25. slicc-kernel 1.167.1 (the browser harness,
`scripts/browser-cert/run.mjs`), `users: enforce`, `cert/*.mjs` against
locally built `package.tgz` files. The real build passes all four specs.
Recorded failures:

- **Empty wasm** (`prove-negative.mjs`): `checklist.mjs`, `notices.mjs` and
  `users.mjs` FAIL (`WebAssembly.compile(): BufferSource argument is
  empty`); `syntax.mjs` FAIL (`bat exited non-zero: rc=126`).

- **Without `patches/console-wasi-winsize.patch`** (console's WASI
  `terminal_size` is `None`, so bat takes 80 columns): `checklist.mjs` FAIL
  on the 60-column pty. The other three specs pass; they don't use a tty.

  ```text
  AssertionError [ERR_ASSERTION]: pty 60: top rule
  + '─────┬──────────────────────────────────────────────────────────────────────────'
  - '─────┬──────────────────────────────────────────────────────'
  ```

- **Without `patches/etcetera-wasi-home.patch`** (`std::env::home_dir()` is
  always `None` on WASI): every bat run, `--version` included, panics
  before it reads anything, so all four specs FAIL.

  ```text
  AssertionError [ERR_ASSERTION]: rc=134 stdout="" stderr="
  thread 'main' (1) panicked at src/bin/bat/directories.rs:51:40:
  Could not get home directory
  note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace
  bat: wasm trap: unreachable
  "
  ```

- **Without `patches/clircle-wasi.patch`**: the build fails, clircle has
  only Unix and Windows implementations.

  ```text
  error: Neither cfg(unix) nor cfg(windows) was true, aborting.
    --> clircle-0.6.1/src/lib.rs:55:9
  error: could not compile `clircle` (lib) due to 1 previous error
  ```

- **Without `patches/bat-wasi-no-builtin-pager.patch`**: the build fails.
  bat's `paging` feature, which its binary needs, pulls in minus and
  crossterm, and crossterm has no WASI backend.

  ```text
  error[E0432]: unresolved import `sys::position`
    --> crossterm-0.27.0/src/cursor.rs:52:9
  error[E0425]: cannot find function `enable_raw_mode` in module `sys`
     --> crossterm-0.27.0/src/terminal.rs:123:10
  error: could not compile `crossterm` (lib) due to 9 previous errors
  ```

- **With the first `patches/etcetera-wasi-home.patch`, which read only
  `$HOME`** (homescoop#1895, b4123c9d's build): `checklist.mjs` and
  `users.mjs` FAIL on the rows without `$HOME`. `env -u HOME bat
  --config-dir` and `HOME= bat t.rs` panic, where native bat falls back to
  the passwd entry. The patch now does the same, from `$USER` or `$LOGNAME`,
  and falls back to `/` without one.

  ```text
  AssertionError [ERR_ASSERTION]: no HOME: rc=134 stdout="" stderr="
  thread 'main' (1) panicked at src/bin/bat/directories.rs:51:40:
  Could not get home directory
  ...
  134 !== 0
  ```

## Wrong-output cases (in-spec)

`cert/checklist.mjs` asserts exact bytes, taken from native bat 0.27.0
(aarch64-apple-darwin, the same .crate and features): the highlighted
output of Rust, a Dockerfile and JSON in two themes, the full style's
header and grid at a given width, `-r`, `-H`, `-A`, and the output and
exit status around a missing file. `cert/syntax.mjs` compares 196 files
with upstream's own expected output. A build with a wrong regex engine, a
missing syntax, a theme change or a wrong width fails them.
