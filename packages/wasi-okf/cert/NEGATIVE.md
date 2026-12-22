# Negative proof (wasi-okf)

## 0.7.0-1

**Date:** 2026-12-22. The previous published version is
`@ai-ecoverse/wasi-okf@0.6.0-1` (`bin/okf.wasm` sha256 `769f8af7…`).
`cert/meta.json` `negatives` runs it in the browser in CI, and each new spec
fails at the row it is for. The control, the ladder-build tarball of this PR
(`bin/okf.wasm` sha256 `b2647540…`), passes them all.

- **`cert/backlinks.mjs`** → FAIL. 0.6.0's `graph` has the edges, so the
  graph row before it passes, but its `backlinks` reads only Markdown links
  and the `links` field:

  ```text
  backlinks of tables/users misses notes/source, which names it in sources[].resource
  ```

- **`cert/authoring.mjs`** → FAIL at its first row:
  `error[usage]: unknown command: template`.
- **`cert/index-dry-run.mjs`** → FAIL at its first preview:
  `error[usage]: unknown index flag: --dry-run`.

`cert/checklist.mjs` passes on 0.6.0-1: it now takes the version it expects
from the installed `package.json`, so an upstream bump alone no longer fails
it, and an `okf.wasm` that doesn't match its `package.json` still does.

## 0.6.0-1

**Date:** 2026-12-20. The previous published version is
`@ai-ecoverse/wasi-okf@0.5.2-1` (`package.tgz` sha256 `d1b1a9cb…`,
`bin/okf.wasm` sha256 `4e1ad5a4…`). The control, the ladder-pr tarball of
this PR (`bin/okf.wasm` sha256 `769f8af7…`, Go 1.27.5), passes all four
specs in the CI cert under `users: "enforce"`. The negatives below were
checked with upstream v0.5.2 and v0.6.0 built natively from the same
sources (the specs' commands, paths mapped to a temporary directory) and by
reading the published tarball's files.

- **The published 0.5.2-1:**
  - `cert/checklist.mjs` → FAIL at its first case: `okf version` prints
    `"version": "0.5.2"`, the spec wants 0.6.0.
  - `cert/promote.mjs` → FAIL at its first case: 0.5.2 has no `--promote`,
    so `okf validate <bundle> --promote okf/legacy/citations` exits 4, not 1:

    ```text
    error[usage]: unknown validate flag: --promote
    ```

  - `cert/notices.mjs` → FAIL at the headings: its `THIRD-PARTY-NOTICES.md`
    has `## Go go1.27.3 (runtime and standard library)` and
    `## gopkg.in/yaml.v3 v3.0.1`, not Go go1.27.5, go.yaml.in/yaml/v4 v4.0.0
    and the MIT section.
- **This PR's build without build.sh's MIT notice** (`build.sh` as it was,
  only `scripts/build-wasip1-go-command.sh`): `cert/notices.mjs` → FAIL at
  the headings. go.yaml.in/yaml/v4 ships only its Apache-2.0 `LICENSE` and a
  `NOTICE` that names its libyaml-derived files MIT, so the MIT permission
  text (`Permission is hereby granted, free of charge`) is nowhere in the
  file.
- **Go 1.27.3** (the recipe's pin before this PR, Renovate's head 757141b):
  no build. `go.mod` at v0.6.0 says `go 1.27.5`, and the build sets
  `GOTOOLCHAIN=local`:

  ```text
  go: go.mod requires go >= 1.27.5 (running go 1.27.3; GOTOOLCHAIN=local)
  ```

## 0.5.2-1

**Date:** 2026-11-19. slicc-kernel 1.191.2 (the cert kernel), its Node entry
(`createNodeKernel`, the same WASI runtime and preopens as the page),
`users: "enforce"` unless stated, with `@ai-ecoverse/wasm-bash@5.3.0-23` and
`@ai-ecoverse/wasm-coreutils@9.12.0-15` installed as in `cert/meta.json`.
The package is new, so there is no published predecessor. The negatives are
the nearest builds and setups the specs guard against. The control, the
ladder-pr tarball of this PR (`package.tgz` sha256 `d1b1a9cb…`,
`bin/okf.wasm` sha256 `4e1ad5a4…`), passes `cert/checklist.mjs` and
`cert/users.mjs` in the same runner, and in the browser cert on CI.

- **Built without `build.ldflags`** (the same recipe through
  `scripts/build-wasip1-go-command.sh` as it was before this PR, which
  passes only `-s -w -buildid=`; `bin/okf.wasm` sha256 `e573db3b…`):
  `cert/checklist.mjs` → FAIL at its first case. `okf version` exits 0 but
  prints upstream's default:

  ```text
  { "commit": "none", "date": "unknown", "name": "okf", "version": "dev" }
  ```

  `scripts/test/build-wasip1-go-command.test.mjs` is the committed negative
  for the script itself: on the script before this PR, the two expansion
  tests fail (`-X main.version=0.5.2` never reaches `go build`), and a
  variant that appends the field without expanding `{{version}}` fails too.
- **`"preopenRoot": true` removed** from the okf command (the CI tarball,
  package.json edited): `cert/checklist.mjs` → FAIL at the missing-path case,
  rc 2 as expected but with Go's EBADF instead of ENOENT (slicc-kernel#1868):

  ```text
  load bundle /nonexistent: stat bundle root: stat /nonexistent: Bad file number
  ```

- **`users: "off"`** (how a cert without users enforce would run it):
  `cert/users.mjs` → FAIL. bob's `okf index /home/alice/open` exits 0 and
  writes `/home/alice/open/index.md` and `datasets/index.md` into alice's
  0755 bundle.
- **Empty wasm** (what `prove-negative.mjs` does to `bin/okf.wasm`):
  `cert/checklist.mjs` and `cert/users.mjs` → FAIL, 2 of 2
  (`WebAssembly.compile(): BufferSource argument is empty`).

## Wrong-output cases (in-spec)

The checklist asserts the JSON okf prints, not just exit codes: the version,
the files `init` creates, validate's valid/errors/warnings (true, 0, 4 on
upstream's `testdata/valid`), the three concept ids, the `show` body, the
`search --tag ga4` hits, the two backlinks, 3 graph edges and 4 index files.
It also checks exit 1 with `okf/frontmatter/type-required` for a concept
without a type, exit 4 for an unknown command and exit 2 with ENOENT for a
missing path. Each value was also checked against the real `okf.wasm`
under wasmtime.
