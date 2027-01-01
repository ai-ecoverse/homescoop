# Negative proof (wasi-yq)

## 4.54.1-1

**Date:** 2026-10-26. slicc-kernel 1.167.3 (the cert kernel), users
`enforce`, against the `package.tgz` that `scripts/host-run.sh wasi-yq`
built (sha256 `13980157…24bf1`, the same from two WORK directories). All
three specs pass there and on 1.132.1 (the `engines` floor). Recorded
failures:

- **Empty wasm** (`prove-negative.mjs`): `checklist.mjs` and `users.mjs`
  FAIL (`WebAssembly.compile(): BufferSource argument is empty`).
  `notices.mjs` reads only files, so it passes.
- **The 0.0.0 placeholder** (`@ai-ecoverse/wasi-yq@0.0.0`, package.json
  and README only): all three specs FAIL. `checklist.mjs` and `users.mjs`
  get `yq: command not found` (rc 127) for every case, `notices.mjs` and
  the tarball-notices check find no `THIRD-PARTY-NOTICES.md`.

## Wrong-output cases (in-spec)

Every case in `cert/checklist.mjs` is compared byte for byte (the 4 MB
cases by sha256 and size) with what a native `yq` built from the same
commit writes: stdout, stderr, the exit status, and for `-i` the edited
file and the temp files left behind. `build.sh` checks the committed
goldens with that native build. A yq that differs in any byte (another
implementation such as just-bash's JavaScript `yq`, other defaults, lost
comments, a different error text or exit status, truncation of a large
file) fails it. The one allowed difference is Go wasip1's errno text
(`No such file or directory`, `Permission denied`), listed in
`test/wasip1.mjs`.

## 4.54.2-1: version from recipe.yaml (homescoop#2061; 2026-11-13)

Renovate bumped mikefarah/yq to 4.54.2 (#2061). The refresh left the
4.54.1 commit pin; host-build failed closed on the tag check. This
release pins tag `v4.54.2` (`a433067`), refreshes goldens (failed `-i`
cleans its temp since 4.54.2; bad-YAML stderr from go-yaml), and updates
notices for the modules Go 1.27.3's `go list -deps` links (still
`go-textseg/v17`; utfbom, go-json, go.yaml.in/yaml/v4, x/net and x/text
bump).

- **No version in the spec:** `checklist.mjs` reads yq's version from
  recipe.yaml (`cert/lib/version.mjs`) for `yq --version`, so a Renovate
  bump needs no cert edit for that row (as rsync did in homescoop#2028
  and cmake in #1981). `scripts/test/wasi-yq-cert-version.test.mjs`
  fails on 4.54.1-1's `checklist.mjs`, which pins
  `version v4.54.1`. In the same test a wrong expected version (4.54.1,
  4.54.20, 4.54.2.0, 5.54.2) fails the check.
- **NEGATIVE:** the published 4.54.1-1 fails the new row at
  `yq --version names yq version v4.54.2, recipe.yaml's version: yq
  (https://github.com/mikefarah/yq/) version v4.54.1\n` (slicc-kernel
  1.167.3, users enforce). It also fails `notices.mjs` (intro line and
  the bumped module headings) and the goldens for `bad expression in
  place` (`left` 1→0) and `bad yaml` stderr.

## 4.55.1-1: the version golden from recipe.yaml, more formats (homescoop#2663, #1906; 2026-12-20)

Renovate bumped mikefarah/yq to 4.55.1 (#2663). Its refresh re-pinned the
commit, tree and sha256, but host-build failed on native-goldens (`1
differences in 41 cases`): `test/fixtures/expected.json` still held
`version v4.54.3`. The other 40 goldens are unchanged in 4.55.1 (upstream
adds `startswith`/`endswith` and bumps modules). This release:

- **No version in the goldens:** the `version` case's golden is
  `versionStdout()` from recipe.yaml (`cert/lib/version.mjs`), so
  `native-goldens.mjs --write` leaves it out of `expected.json` and a
  version-only bump passes native-goldens and the cert with no fixture
  edit. `scripts/test/wasi-yq-goldens.test.mjs` fails on 4.54.3-1's
  goldens (`expected.json` pins `version v4.54.3`, and its `version` case
  reads that pin, not recipe.yaml).
- **Coverage rows (#1906):** 18 goldens for INI, CSV/TSV, properties
  (`-i` keeping a comment), HCL and Lua in and out, `load()`, `load()` with
  `--security-disable-file-ops`, `env()` with `--security-disable-env-ops`
  and `system()` off by default. The checklist also asserts that the three
  security goldens are refusals (rc 1, nothing on stdout, the refusal on
  stderr) and that `load()` reads the second file. These rows record
  behaviour 4.54.3-1 already had, so the published 4.54.3-1 likely passes
  them too: a native yq 4.54.3 matches all 18, and so does 4.54.3-1's
  `yq.wasm` under Node's WASI (not slicc-kernel), by hand on 2026-12-20.
  They are coverage, not a fix.
- **NEGATIVE:** the published 4.54.3-1 fails the `version` row
  (`yq (https://github.com/mikefarah/yq/) version v4.54.3` against
  recipe.yaml's `v4.55.1`) and `notices.mjs` (the intro line and the
  headings of the seven bumped modules: orderedmap v1.9.0, properties
  v1.19.0, pflag v1.1.0, go-cty v1.20.0, go.yaml.in/yaml/v4 v4.0.0, x/net
  v0.65.0, x/text v0.45.0).

## 4.55.1-3: relative names (2027-01-01)

The Go toolchain gets wasm-go's two patches before the build: `syscall-wasip1-file-names.patch`, with which relative names follow the folder the program runs in, and Go's own fix for a nil interface as a map key. `cert/names.mjs` tests `yq -i` and a read under `env -C`, and a name in `/` that starts like a folder there. It needs `/proc/self/cwd`, which slicc-kernel has since 1.196.0. On older kernels names are found as before.

**NEGATIVE:** the published 4.55.1-2 fails it on slicc-kernel 1.232.9.
