# Negative proof (wasi-html-to-markdown)

## 2.5.2-1

**Date:** 2026-10-25. slicc-kernel 1.167.2 (the cert kernel), users
`enforce`, against the `package.tgz` that `scripts/host-run.sh
wasi-html-to-markdown` built (sha256 `177a3034…7548`, the same from two
WORK directories). All three specs pass there and on 1.132.1 (the `engines` floor). Recorded failures:

- **Empty wasm** (`prove-negative.mjs`): `checklist.mjs` and `users.mjs`
  FAIL (`WebAssembly.compile(): BufferSource argument is empty`).
  `notices.mjs` reads only files, so it passes.
- **The 0.0.0 placeholder** (`@ai-ecoverse/wasi-html-to-markdown@0.0.0`,
  package.json and README only): all three specs FAIL. `checklist.mjs` and
  `users.mjs` get `html-to-markdown: command not found` (rc 127),
  `notices.mjs` finds no `THIRD-PARTY-NOTICES.md`.
- **Without 0001** the CLI does not build for `wasip1`:

  ```text
  # github.com/muesli/termenv
  vendor/github.com/muesli/termenv/output.go:143:17: o.foregroundColor undefined
  vendor/github.com/muesli/termenv/output.go:162:17: o.backgroundColor undefined
  vendor/github.com/muesli/termenv/termenv.go:45:16: output.ColorProfile undefined
  ```

- **termenv's js/plan9/aix fallback built for wasip1 instead of 0001**
  (what wasi-gh does): `checklist.mjs` FAIL at the first error case. That
  fallback always reports ANSI256, so an error into a pipe carries colour
  codes that native `html2markdown` doesn't write:

  ```text
  + '\x1B[41;97merror:\x1B[0m \x1B[31munknown arguments: tty.html\x1B[0m\n' +
  - 'error: unknown arguments: tty.html\n' +
  ```

## 2.5.2-2: version rows from recipe.yaml, build.date checked, EACCES (homescoop#2666, #1902; 2026-12-20)

A Renovate bump of html-to-markdown (v2.5.3 is tagged upstream) moves
`version`, and the refresh re-pins `source.url`, `commit`, `tree` and
`sha256`, but it would have gone red twice: `checklist.mjs` held the
`--version` output as a literal (`GitVersion:  2.5.2`, `290df46…`,
`2026-06-07T12:48:53Z`), and `build.date` was neither refreshed nor
checked, so the bump would also have built a binary reporting 2.5.2's
date. This release changes no bytes of `html2markdown.wasm`:

- **Version rows from recipe.yaml:** `cert/lib/version.mjs` builds the
  expected `--version` output from `version`, `source.commit` and
  `build.date`. `scripts/test/wasi-html-to-markdown-cert-version.test.mjs`
  fails on 2.5.2-1's spec (`checklist.mjs` and `meta.json` pin
  `290df46…` and `2026-06-07T12:48:53Z`), and shows that 2.5.2-1's
  `--version` output fails the row once recipe.yaml names v2.5.3
  (`9bb19d5…`, `2026-12-19T18:02:49Z`) or only some of those.
- **build.date checked:** `build.sh` runs `test/build-date.mjs`, which
  fetches the pinned commit (depth 1, no trees) and fails unless
  `build.date` is its committer date, before anything is built. Against
  upstream on 2026-12-20: `290df46` with `2026-06-07T12:48:53Z` passes;
  v2.5.3's `9bb19d5` with that date fails (`the committer date of
  9bb19d5… is 2026-12-19T18:02:49Z`). 2.5.2-1's `build.sh` has no such
  check (the scripts/test case above fails on it). `refresh-recipe-sha.mjs`
  now writes the new commit's committer date when it re-pins the tag
  (`scripts/test/recipe-sha-tag.test.mjs`).
- **users row expects EACCES (#1902):** the cert kernel is now 1.205.5
  (>= 1.167.4, slicc-kernel#1696), so bob's `--output` into alice's 0700
  home must fail with `mkdir /home/alice/web: Permission denied`, not
  just rc 1; nothing is written, as before. Before 1.167.4 the kernel
  answered that `mkdir` with `File exists` (#1902), which fails the row.
  The error comes from the kernel, not from `html2markdown.wasm`, so this
  row tightens the spec rather than fixing the package.

## 2.5.3-1: golang.org/x/net v0.65.0 (2026-12-24)

2.5.2-3 links golang.org/x/net v0.55.0, before the fixes of CVE-2026-78661 and
CVE-2026-97045 (both in v0.62.0). Upstream's 2.5.3 moves it to v0.65.0 and
changes no code of the converter.

- **Negative:** `notices.mjs` reads the module versions out of
  `html2markdown.wasm`. CI runs it on the published 2.5.2-3, where it fails
  with `html2markdown.wasm links golang.org/x/net v0.55.0, older than v0.64.0`.
- **Same Markdown:** the goldens in `test/fixtures` are the ones of 2.5.2.
  `build.sh` and `checklist.mjs` compare 2.5.3 with them byte for byte.

## 2.6.0-1: html-to-markdown 2.6.0 (GHSA-mp3f-9hf2-3vrm; 2026-12-30)

2.5.3-1 is affected by GHSA-mp3f-9hf2-3vrm (denial of service when converting
malicious HTML), fixed in 2.6.0. CI runs both new specs on the published
2.5.3-1:

- **The limit:** `limit.mjs` fails there with `a document one byte over 50 MB
  is refused`, because 2.5.3 converts it. The document is harmless: one
  paragraph and one long script.
- **What is new in 2.6.0:** `features.mjs` fails there on all six rows.

## Wrong-output cases (in-spec)

Every conversion in `cert/checklist.mjs` and `cert/users.mjs` is compared
byte for byte (or by sha256 for the 3 MB page) with what a native
`html2markdown` built from the same commit writes, and `build.sh` checks
the committed goldens with that native build. A converter that differs in
any byte (another library, other defaults, a table plugin on by default, a
lost trailing newline, truncation of a large input) fails them.
