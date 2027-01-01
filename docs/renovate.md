# Renovate — upstream recipe bumps

Renovate (`renovate.json`) watches `packages/*/recipe.yaml` via a regex
manager. Each recipe pins its upstream with a comment:

```yaml
# renovate: datasource=github-releases depName=madler/zlib extractVersion=^v(?<version>.*)$
version: "1.3.1"
```

When upstream cuts a release, Renovate opens a PR labeled `homescoop-recipe`
(no automerge). CI:

1. **The PR's `ladder-build` run** host-builds each touched `packages/<name>`
   (no publish), certifies it and has Claude and Codex review it; `ci`, the
   required check, needs both approvals.
2. **The push to `main`** publishes each touched package from that run's
   artifact (OIDC, the same workflow file). `package.json` must already
   match the new recipe version (the `recipe-sha` job below checks that);
   the publish fails on a mismatch instead of syncing.

The `recipe-sha` job runs `refresh-recipe-sha.mjs` and
`sync-package-version.mjs --write` (which also rewrites the old upstream
version in `description`, the recipe `summary` and `package/README.md`, and
sets `homescoop.source`, `<owner/repo>@<commit>` where a `package.json` keeps
one, to the recipe's `source.commit`, #2230)
and `readme-table.mjs --write` in its checkout, and **only checks**: CI
never pushes to a pull request (a `github-actions[bot]` push leaves the new
head's runs waiting for "Approve and run"). A stale branch fails with one
machine-readable line per package,
`recipe-sha: FAIL <pkg>: needs refresh: node scripts/refresh-recipe-sha.mjs <pkg> && node scripts/sync-package-version.mjs <pkg> --write && node scripts/readme-table.mjs --write`,
plus `recipe-sha: FAIL README.md: needs refresh: node scripts/readme-table.mjs --write`
when only the root table is stale. Anyone can run the printed command and
push. A refreshed PR then carries the new version everywhere;
`check-package-meta.mjs` fails the build when any text still names the old one
(docs/versioning.md, "Upstream versions in text"), or when `homescoop.source`
names another commit than `source.commit`, and so does
`scripts/test/homescoop-source.test.mjs` in the test job.

### The refresh

For Renovate PRs no person or agent has to act on those lines:
[`scripts/renovate-refresh.mjs`](../scripts/renovate-refresh.mjs) does it, in
`ladder-build.yml`'s `renovate-refresh` job. In a PR run the job starts as soon
as `recipe-sha` fails on a same-repo `renovate/` head and refreshes that PR; the
hourly scheduled run picks up any PR that missed it (a push refused while the
PR was queued, say). The job checks out main and runs main's scripts, never the
head's, and isn't in `ci`'s needs.

It pushes with a token of the **renovate-refresh GitHub App**
(`actions/create-github-app-token`: `vars.RENOVATE_REFRESH_APP_ID` and
`secrets.RENOVATE_REFRESH_APP_KEY`; contents, pull requests and workflows write,
on this repository only; workflows because a rebase onto main can carry
`.github/workflows` changes). A `GITHUB_TOKEN` push starts no runs, and the
Mend-hosted Renovate app runs no `postUpgradeTasks`; an App's push gets its own
`pull_request` run, which cancels the run that pushed it (its review included).
Without the variable and the secret the job prints a notice and does nothing.
Before it, the refresh waited for the coordinator agent, and bumps stalled for
days when it was down (#2083, #2085 and #2087 in November 2026).

It picks an open PR by Renovate (not a draft, not from a fork, on a
`renovate/` branch) that changes only a package's `recipe.yaml`, `build.sh`,
`Cargo.toml` and `Cargo.lock`, whose commits
are all Renovate's and whose `recipe-sha` check failed on that head. For each,
in a temporary worktree, it rebases onto main (so the branch's own scripts,
which the `recipe-sha` job runs, are main's), runs the printed command for each
touched recipe with `RECIPE_SHA_BASE=origin/main`, then
`scripts/refresh-cert-version.mjs <pkg>` (below) (and, for an unkernel bump,
`scripts/refresh-unkernel-meta.mjs`, for an azure-cli bump,
`scripts/refresh-azure-cli-lock.mjs`, for a bump of tls-engine or
wasix-openssl-cli, `scripts/refresh-cacert-meta.mjs`, for a Go bump,
`scripts/refresh-go-meta.mjs`, and first of all, for a bundled source,
`scripts/refresh-source-meta.mjs`, all below), then for a package with a
`package/SOURCES.md`, `scripts/refresh-sources-md.mjs` (below), and commits only
`packages/<pkg>/recipe.yaml`, `package/package.json`, `package/README.md` and
`README.md` (for unkernel's three recipes also `packages/unkernel/cert/meta.json`
and the images' `package/LICENSE`; for azure-cli also
`packages/azure-cli/wheels.lock`; where there is one, `package/SOURCES.md`; for a
bundled source also `build.sh` and the package's own `README.md`; and the specs, tests and `cert/meta.json` that
named the old version) as `renovate-refresh@homescoop.invalid` (in `gitIgnoredAuthors`, so
Renovate keeps rebasing the branch; a Renovate rebase drops the commit and the
next run writes it again). It pushes with `--force-with-lease` against the head
it read, so a push that races Renovate or a queued PR is refused and retried
later.

Anything that isn't mechanical stays with a person or the coordinator: a draft
(a held bump such as #1932), a head with any commit not by Renovate (hand work
or an earlier refresh), a rebase conflict, a refresh that fails (patches that no
longer apply show up later, in host-build; here: a tag that moved, bytes that
changed under an unchanged URL, a missing download), or a change outside those
files. A failed refresh gets one PR comment per head
(`<!-- homescoop:renovate-refresh -->`, the reason and the log's tail) and
nothing is pushed. Run it by hand (with git and `gh` that can push) with
`node scripts/renovate-refresh.mjs [--pr <n>] [--dry-run]`;
`scripts/test/renovate-refresh.test.mjs` covers the choice and a refresh
against a local origin.

**An upstream bump on a repack recipe rebuilds it (#2469).** A recipe with
`repack.from` reuses that version's published bytes, and
`refresh-recipe-sha.mjs` never fetches or rewrites a repack's source (#730).
So before #2469 a bump of such a recipe kept the old upstream's
`source.sha256` and a `repack.from` that named it, and only the package
version moved (py-bcrypt 5.0.0 → 5.1.0, #2468). Now, when a touched recipe has
`repack.from` and its `version:`, its Go or a bundled source differs from
main's, the refresh first drops
the `repack:` block, along with the comment lines right above it. The sha256
refresh and the version sync then run as they do for any other recipe, and the
PR builds from source. The refresh drops a repack only when it's README-only:
the block holds nothing but `from` and `files: [README.md]`, or no `files`. A
block with `patches`, `fields`, `inputs_changed` or any other file may carry
something a rebuild doesn't ship. For those, and for a block that can't be cut
out of `recipe.yaml` without changing any other field, the refresh writes
nothing and leaves a needs-a-hand comment that names the keys. A repack recipe
where all three match main's is a packaging-only `-N` and is left as it is.

Manual publish of a merged recipe whose push published nothing: `gh workflow run ladder-build.yml -f packages=zlib`.

Renovate only rewrites `version:` lines. Recipe `source.url` (and
`sources.*.url`) must use `{{version}}` / `{{major}}` / `{{minor}}`
placeholders so the tarball URL tracks the bump (libxml2's GNOME path is
`{{major}}.{{minor}}/libxml2-{{version}}.tar.xz`; libpng stays on the
`libpng16/{{version}}` series). Do not hardcode `SRC_DIR` / `TARBALL`
versions in `build.sh` — `homescoop_load_recipe` sets them from the
recipe.

**Commit-pinned sources follow a tag.** A source pinned to a GitHub commit
archive (`archive/<40-hex>.tar.gz` with `commit:` and `tree:`, such as
wasi-yq and wasi-html-to-markdown) can't put `{{version}}` in its URL. It
names the upstream tag instead, as a template:

```yaml
source:
  url: "https://github.com/mikefarah/yq/archive/f2944b82….tar.gz"
  sha256: "…"
  tag: "v{{version}}"
  commit: "f2944b82…"
  tree: "dfe36c54…"
```

A recipe without `tag:` whose `version:` moves while `source.url` stays fails
the refresh, because it would build the old source under the new version
(#2800).

`refresh-recipe-sha.mjs` fetches that tag (`git:`, or the repo in the URL) and,
when it names another commit than the one pinned, re-pins first: the commit in
`url:` and `commit:`, `tree:` (the commit's tree) and the short commit in
`package/README.md`, printing
`recipe-sha: REPIN <pkg> <tag> <old>→<new>`; the sha256 refresh then sees a
changed URL and checks the archive against the new tree. So the printed
refresh command is all a Renovate bump of such a recipe needs (before, each
one needed the commit re-pinned by hand: #2061, #2088). It re-pins only a
commit carried over from the base, and only for a new tag: a tag the base
pinned to another commit has moved upstream, which fails and writes nothing. `--check` re-pins nothing and fails on a stale pin. `about.notes` is
not rewritten; update its version and commit by hand.

**A source can follow the commit in npm's version.** v86's npm tarball calls
itself `0.5.498+g9b419d2`, and upstream has no tags. An entry of `sources:` with
`commit_from: npm` is pinned to the commit that the version in `source.url`'s
tarball names. On a bump `refresh-recipe-sha.mjs` reads that version, looks the
commit up on upstream's branches and moves `url:`, `commit:`, `tree:` and
`sha256:`, and the commit in `package/package.json`, under the same rules as
`tag:`. A tarball that names no commit, or one upstream doesn't have, fails and
writes nothing.

**npm tarball sources pin npm's integrity too.** A source on an npm registry
tarball (`https://registry.npmjs.org/<name>/-/<name>-<version>.tgz`, such as
unkernel's) may pin `integrity:`, npm's `dist.integrity`, next to its sha256
(unkernel's build.sh checks both). When the pinned integrity doesn't match the
tarball it downloads, `refresh-recipe-sha.mjs` reads npm's version document
(`https://registry.npmjs.org/<name>/<version>`) and writes its
`dist.integrity` in place, keeping the line's comment and layout, but only when
the downloaded tarball hashes to it. Otherwise it fails with both values and
writes nothing, as it does when the document is missing, names another
version or has no sha256/sha384/sha512 integrity. `--check` and
`--verify-repack` fail on a stale integrity and never rewrite it. A source
without `integrity:`, and any source that isn't an npm registry tarball, is
left as it was. Before #2409 the refresh rewrote only sha256, so every unkernel
bump arrived with the old version's integrity and failed in host-build (#2407).

**The version in a package's own tests moves too (#2813).** Many specs name
their package's upstream version (`/^file-5\.46$/m`), so a bump used to fail
its cert until someone edited the spec. `node scripts/refresh-cert-version.mjs <pkg>`
(through `gate.mjs`, `cert-version: PASS`) takes the old version from
`RECIPE_SHA_BASE` (`origin/main` by default) and the new one from the recipe,
and writes the new one in `cert/` and `test/` scripts, after the tool's name in
`test/fixtures/`, and in the `cert/meta.json` checklist lines that say what a
command prints. The
cert still proves the version: it passes only if the program prints the one
the recipe asks for. For a bump by hand, run it after the version sync.

It replaces only the whole version, never part of a longer number, a date, a
size or a hash. It prints one line for each mention it moved, and one for each
it left, with the reason: a comment, prose about another build ("as native
tree 2.3.2 prints"), a place where it isn't sure the number is the version, or
an entry in `scripts/cert-version-exceptions.json`. When it changes nothing
although the version is there, its last line says so. `X.Y.Z-N` releases,
`negatives` and `NEGATIVE.md` are history and stay. `--list` prints every line
that would move. `scripts/test/cert-version.test.mjs` tries a bump of every
recipe, and fails for a mention the refresh can't move.

These six need an edit by hand as well, because the same check also has a value
that isn't the version:

| package | what to edit |
| --- | --- |
| js-v86 | `cert/checklist.mjs`, and its line in `cert/meta.json`: the short commit in `copy/v86@…` is the new `sources.upstream.commit` |
| llvm-emscripten | `test/check.mjs`: `source.commit`, in the `llvm_commit` check and in `clang --version`; the short commit in two `cert/meta.json` lines |
| screen | `cert/checklist.mjs`, and its line in `cert/meta.json`: the "build on" date is the recipe's `source.epoch` in UTC, the newest file's time in the tarball. screen prints the month where the minutes belong (15:42:28 in May is `15:05:28`) |
| wasi-gh | `cert/checklist.mjs` and `test/e2e/gh.test.mjs`: the release date is the recipe's `build.date` |
| wasix-php | `cert/checklist.mjs`, and its line in `cert/meta.json`: "built:" is the time of `main/php_version.h` in the tarball, in UTC, and Zend Engine's version (4.5.13 in PHP 8.5.13); `cert/licence.mjs`: the first eight digits of `source.sha256` |
| wasix-python | `cert/cpython-3153.mjs`: the version as numbers (`[3, 15, 3]` and `micro`), and the pip and expat versions the release bundles |

**webpki-roots in wasix-websocat has its own refresh.** It is the list of
certificate authorities websocat trusts, and a release that removes one has no
advisory. Renovate moves its version in `Cargo.lock`. The refresh then runs
`scripts/refresh-webpki-roots.mjs`, which writes the crate's checksum and the
date in the README, both from crates.io, and the package gets its next `-N`. The
WASIX forks in that lockfile (tokio, mio, ring, libc, socket2) stay manual.

**An unkernel bump refreshes the release's metadata too.** wasm-unkernel,
slicc-alpine and slicc-debian carry values from the unkernel release itself,
which their builds check (`packages/unkernel/build.sh`,
`scripts/unkernel-rootfs.sh`) but nothing wrote, so before #2410 every bump
needed a commit by hand (#2407's a88a263c). When a refresh touches any of the
three recipes, `renovate-refresh.mjs` runs `node scripts/refresh-unkernel-meta.mjs`
(through `gate.mjs`, so a run without an `unkernel-meta: PASS` line fails) after
the sha256 and version refresh. It downloads the npm tarball, `distros.json`
and both images (about 80 MB) and checks them as the builds do: the tarball
against the recipe's sha256 and `source.integrity`, and its `package.json`
against ours (name, version, licence, exports, types); `distros.json` against
its pin; each image against its recipe's pin and its `distros.json` entry (size
and sha256). Then it writes:

When `packages/slicc-alpine/updates.json` or `packages/slicc-debian/updates.json`
exists, that package installs the distribution's newer packages in unkernel's
image. The updates belong to one image: when a bump brings another, the refresh
and the build stop and name the file. Remove it if the new image has those
updates, or pin the ones the new image needs.

- wasm-unkernel: `homescoop.source` (`unkernel@<version>`), `homescoop.integrity`
  (the recipe's `source.integrity`) and `slicc.unkernel` (`{ abi, base, release }`
  from `distros.json`) in `package.json`; the README's `unkernel@<version>` and
  its `slicc.unkernel` block; the version and base in `cert/meta.json`'s checklist;
- slicc-alpine and slicc-debian: `homescoop.source` and `slicc.rootfs`
  (`{ distro, image, abi, base, id, size, sha256 }`) in `package.json`; the
  README's `slicc.rootfs` block and image size line; the release tag in `LICENSE`.

Anything it can't vouch for fails closed, writes nothing and gets the PR the
needs-a-hand comment: a failed download, bytes that don't match a pin or
`distros.json`, the three recipes at different versions, an `abi` that moved
(slicc-linux has to move with it), an image whose distro version moved (the
summaries, READMEs and certs name it), upstream exports that moved, or a file not laid out as it expects. It leaves `cert/NEGATIVE.md` (a
cert's negative proof is a person's) and the image's unpacked size in the
README ("216 MB of files", which needs erofs-utils) alone. A second run changes
nothing. `scripts/test/unkernel-meta-refresh.test.mjs` replays the
0.2.0-261127-3b71fa5 → 0.2.0-261128-df6d726 bump from fixtures (Renovate's
commit, the refresh's and a88a263c, with small stand-in images): the refresh
writes exactly a88a263c's metadata.

**An azure-cli bump regenerates `wheels.lock` too.** azure-cli's build installs
the closure `packages/azure-cli/wheels.lock` pins, and its `build.sh` refuses a
lock made for another release, from other requirements bytes or for other
py-* pins, so before #2453 every bump arrived red until someone ran
`src/lock.py` by hand (#2452's c5cf8f5d). When a refresh touches
`packages/azure-cli/recipe.yaml`, or the `@ai-ecoverse/py-*` pins in
`packages/azure-cli/package/package.json` end up other than main's,
`renovate-refresh.mjs` runs `node scripts/refresh-azure-cli-lock.mjs` (through
`gate.mjs`, so a run without an `azure-cli-lock: PASS` line fails) after the
sha256 and version refresh. The hook runs
`python3 -I packages/azure-cli/src/lock.py --no-build`:

- with uv 0.6.6 only, the uv the lock is made with. The job installs it from
  uv's release tarball, checked against a pinned sha256 before it is unpacked;
  any other uv (or none) fails the refresh.
- with `--no-build` on uv's command line, so uv builds no sdist and no
  package's build backend runs in a job that holds the App's write token. A
  shim ahead of the real uv on lock.py's `PATH` refuses any uv call without
  `--no-build`, or with `--build`. With `--no-build` uv uses a version only if
  it has a wheel uv could install for CPython 3.15 on Linux, even where it
  would only have read another wheel's metadata: 2.94.0's closure resolves to
  the same lock byte for byte; 2.93.0's would not have (PyYAML 6.0.3 had no
  3.15 wheel). Such a bump stays with a person, who can run `lock.py` without
  the flag.
- in a fresh uv cache, with `UV_NO_CONFIG=1` and `UV_PYTHON_DOWNLOADS=never`,
  and with no `UV_*`, `PIP_*` or `PYTHON*` variable and no token from the
  caller (`GH_TOKEN`, the App's, stays with `renovate-refresh.mjs`).

`lock.py` gives uv an `--exclude-newer` one millisecond after the newest pinned
file's upload. uv takes only files uploaded before that time, to the
millisecond, so with the upload time itself it left out the release's newest
file (azure-cli-core's wheel) and selected the sdist, reading the left-out
wheel's metadata; with `--no-build` that fails. The header still records the
upload time.

The lock lock.py writes must name the recipe's release, its requirements
sha256 and every py-* pin in `package.json`, as `build.sh` checks. Anything
else fails closed: lock.py refusing the closure (a new native package, a
closure that doesn't accept the py-* pins, a dependency with no usable wheel),
a download that fails, or a lock that doesn't match. `wheels.lock` is left as
it was, nothing is pushed, and the PR gets the needs-a-hand comment. Renovate
never moves the py-* pins (re-pins in shipped manifests are off), so today an
azure-cli recipe bump is what runs it; a refresh of another recipe that moved
them would hand, since only azure-cli's refresh may write its files.
`scripts/test/azure-cli-lock-refresh.test.mjs` covers the refresh with a stub
lock.py and a stub uv, and runs the real lock.py against stubbed PyPI, npm and
uv, with no network.

**A Go bump rebuilds the program with it.** Each Go recipe pins `toolchain.go`
and the sha256 of two archives. When `toolchain.go` moves against main,
`refresh-recipe-sha.mjs` takes both sha256 from go.dev's release list, downloads
the archives, and writes the pins only if they match. `refresh-go-meta.mjs`
then gives the package its next `-N` (unless its upstream moved in the same PR)
and moves the Go version in the README, the recipe's notes, `cert/notices.mjs`
and `cert/meta.json`. `NEGATIVE.md` keeps the versions it recorded. A recipe with
a README-only `repack:` loses it, because the old bytes keep the old Go; any
other repack is left to a person. So a Go security release needs no hands:
Renovate opens it at once, and the refresh finishes it.
`scripts/test/go-toolchain-refresh.test.mjs` runs a bump end to end.

**A Zig bump brings the host compiler's checksums.** wasi-zig and wasi-zig-libc-src
build with the host Zig of the same version, pinned as `toolchain.zig_sha256_*`. When
`version:` moves, `refresh-recipe-sha.mjs` takes both sha256 from ziglang.org's
`index.json`, downloads the archives, and writes the pins only if they match (#2938).

**A bundled source's bump gets the next `-N` too.** When a source that Renovate
follows in `sources:` or `build.sh` moves against main (ncurses in less, PCRE2 in
grep, libgcrypt in wasix-gnupg), `refresh-source-meta.mjs` gives the package its
next `-N`, unless its upstream moved in the same PR. It moves the source's version
wherever the source's name stands right before it: in `recipe.yaml` (mirrors
too), `build.sh`, the READMEs and `package/package.json`,
and in `cert/` and `test/` by the rules of `refresh-cert-version.mjs`.
`refresh-recipe-sha.mjs` then fills in the sha256, also in `build.sh`.

- **It stops when a line is ambiguous,** names it in the needs-a-hand comment and
  writes nothing: a version without the source's name, one with a release date
  after it, or, outside `cert/`, one in a sentence about the past ("since ncurses
  6.5").
- **It leaves comments, patch file names and prose in `cert/` alone,** and lists
  them in the commit message for a person to read.

The CA roots have their own script (below). Rust, wasi-sdk and the year in
sqlite's URL still move by hand. `scripts/test/source-meta-refresh.test.mjs` runs
a bump of each form end to end.

**`package/SOURCES.md` says what a GPL program was built from, so it has to
match the recipe.** Seven packages ship one. For five of them `build.sh` writes the
published file from the recipe; wasix-m4 and boxedwine-fs publish the committed
one, and m4 1.4.21 was about to ship with 1.4.20's (#2880). On every bump,
`refresh-sources-md.mjs` moves the version, URL, sha256 and commit there, for the
main source, `sources:` and the pins in `build.sh`. It stops, and names the line, if
an old version has no name next to it, or if the result still disagrees with the
recipe. boxedwine-fs always stops: its table of parts changes with the zip.
`scripts/test/sources-md.test.mjs` fails while a `SOURCES.md` disagrees with its
recipe: a source that isn't listed, a sha256, URL, version or commit the recipe
doesn't have, or a version `build.sh` writes there by hand.

**A curl-cacert bump releases both packages that ship the roots.** tls-engine
and wasix-openssl-cli pin the same `sources.roots`, and their builds check the
date and sha256 in `package.json`, which nothing wrote before #2828. After the
sha256 refresh, `node scripts/refresh-cacert-meta.mjs` (through `gate.mjs`,
`cacert-meta: PASS`) writes the new date and sha256 to `slicc.tls.roots`,
`homescoop.roots`, both READMEs, `SOURCES.md` and the recipe's notes, and gives
each package its next `-N` (unless its upstream moved in the same PR). It fails
closed, and writes nothing, when the two recipes' roots differ or a file doesn't
name the old bundle. When the roots haven't moved it changes nothing. The
certs' real chains then show whether a root they end in is gone; that stays with
a person. `scripts/test/cacert-meta-refresh.test.mjs` runs a bump on the
packages' own files.

The PR run downloads the expanded URL and checks the PR branch's `sha256`
(see above), and also refreshes sha256 in the host-build checkout. A bump whose patches no
longer apply fails at `homescoop_apply_patches` with a patch error, not
a checksum error. It rewrites a sha256 only when the source URL changed
against the base; new bytes for an unchanged URL fail instead (#1267, see
[ladder-builds.md](ladder-builds.md#a-source-sha256-never-changes-silently-1267)).

Manual refresh:

```bash
node scripts/refresh-recipe-sha.mjs <package>
# or: npm run refresh-sha -- <package>
# --check: fail if the committed sha256 does not match the download
```

Recipe bumps automerge **only** for packages in
[`scripts/ci-certified.json`](../scripts/ci-certified.json) (full
`packages/<name>/cert/*.mjs` checklist + recorded negative proof; sync into
`renovate.json` via `node scripts/sync-ci-certified-renovate.mjs`). The list
only scopes automerge; the merge queue still requires `ci`, which needs both
reviewers' approval. Semver
**majors** and packages not on that list stay manual (`homescoop-major` /
`homescoop-recipe`). See [ci-cert.md](ci-cert.md).

Publish uses the exact PR artifact, from a green (built, certified and
reviewed) run at the merged head
([ladder-builds.md](ladder-builds.md#ci-one-workflow-ladder-buildyml)).

`build.sh` loads version/URL/sha via `homescoop_load_recipe`. Secondary
tarballs (ncurses, mbedtls, unzip) live under `sources:` in the same recipe.

Patches live beside the recipe as `packages/<name>/*.patch` (applied by
`homescoop_apply_patches`).

## Coverage

| package | upstream | notes |
| --- | --- | --- |
| aws-cli | `aws/aws-cli` | github-tags, `2.x` only (renovate.json: the repo tags v1 too); the recipe pins AWS's source distribution, and build.sh checks the recipe's wheels against its `system-sandbox-lock.txt`, so a bump that moves a dependency fails until the wheel `sources:` follow. urllib3 and docutils may be newer than the lock (`AHEAD` in build.sh), because AWS holds them at versions with known vulnerabilities; Renovate follows these two on PyPI, like the bundled sources below |
| azure-cli | PyPI `azure-cli` | `pypi`; the recipe pins upstream's `requirements.py3.Linux.txt` and `trim_sdk.py` at the release tag (the sha256 refresh fills both). A bump also needs `wheels.lock` rewritten by `src/lock.py` (uv and the network): build.sh refuses a lock made for another release, and the refresh runs it (`scripts/refresh-azure-cli-lock.mjs`, #2453, above). The native packages (cryptography, PyNaCl, bcrypt, pyOpenSSL, cffi, pycparser) are the `@ai-ecoverse/py-*` pins in its `package.json`, not PyPI files: the lock names them, so a bump fetches no wheel for them, and moving one of those pins needs `lock.py` again too. `can-launch-browser-wasi.patch` may need a refresh |
| bash | savannah `bash.git` | tags `bash-X.Y`; upstream's official patches have no tags, so the audit (below) reports them |
| cmake | `Kitware/CMake` | github-releases |
| coreutils | savannah `coreutils.git` | |
| binutils | `mirrors.kernel.org/gnu/binutils/` | `custom.binutils` (directory listing, with each tarball's date): tags are `binutils-2_47` |
| curl | `curl/curl`; its Mbed TLS is `Mbed-TLS/mbedtls` | `custom.curl` (GitHub's releases API): tags are `curl-X_Y_Z`; Mbed TLS (`sources.mbedtls`) is github-releases, `3.6.x` only (the LTS line), and a bump of it alone needs curl's next `-N` |
| diffutils | savannah `diffutils.git` | |
| file | `astron.com/pub/file/` | `custom.file` (directory listing): tags are `FILEX_Y` |
| freetype | gitlab.freedesktop.org `freetype/freetype` | `custom.freetype` (GitLab's tags API): tags are `VER-X-Y-Z` |
| gawk | savannah `gawk.git` | |
| gcloud-cli | `gs://cloud-sdk-release` | `custom.google-cloud-sdk` (Cloud Storage's listing of Google's release archive, with each upload's time); the recipe pins `components-v<version>.json`, and build.sh checks each component tarball against it |
| git | `kernel.org/pub/software/scm/git/` | `custom.git` (directory listing): git/git has tags but no releases, and a tag's date can be a week before the release |
| gmake | savannah `make.git` | |
| grep | savannah `grep.git` | |
| gzip | savannah `gzip.git` | |
| imagemagick | `ImageMagick/ImageMagick` | loose versioning |
| lcms2 | `mm2/Little-CMS` | tags `lcms2.*` |
| less | `gwsw/less` | github-tags, only `vNNN-rel` (released for general use), 713 or later |
| libjpeg-turbo | `libjpeg-turbo/libjpeg-turbo` | github-releases |
| libpng | `pnggroup/libpng` | github-tags; locked to 1.6.x |
| libtiff | `libsdl-org/libtiff` | github-tags (GitHub mirror) |
| libwebp | `webmproject/libwebp` | github-tags |
| libxml2 | `GNOME/libxml2` | github-tags |
| openjpeg | `uclouvain/openjpeg` | github-releases |
| patch | savannah `patch.git` | |
| picocom | gitlab `wsakernel/picocom` | gitlab-releases, tags `YYYY-MM`; npm gets `YYYY.M.0-N` (docs/versioning.md) |
| pkgconf | `pkgconf/pkgconf` | tags `pkgconf-*` |
| sed | savannah `sed.git` | |
| sqlite3 | `sqlite/sqlite` | tags `version-X.Y.Z` |
| tar | savannah `tar.git` | |
| tls-engine | `Mbed-TLS/mbedtls` | tags `mbedtls-X.Y.Z` |
| unkernel, slicc-alpine, slicc-debian | npm `unkernel` | `npm` (one depName, so one branch bumps all three): wasm-unkernel repackages the npm tarball, the images are the same release's GitHub assets, and their `slicc.rootfs` must match the new `distros.json` (abi, base, id, size, sha256), and the refresh writes those fields, wasm-unkernel's `source.integrity` (npm's sha512, #2409) and the rest of the release's metadata (`scripts/refresh-unkernel-meta.mjs`, #2410); each build fails closed until they match, and an abi or distro version change is left to a person |
| tzdata | `data.iana.org/time-zones/releases/` | `custom.tzdata` (directory listing, with each tarball's date; `versioning=loose`): releases are `2026f`; npm gets `2026.6.0-N` (docs/versioning.md) |
| wasix-openssl, wasix-openssl-cli | `openssl/openssl` | github-releases, tags `openssl-3.5.Z` (the 3.5 LTS line); one branch bumps both recipes. wasix-openssl-cli's roots follow `curl-cacert` with tls-engine's |
| wasi-fastly | `fastly/cli` | github-releases, tags `vX.Y.Z` (`extractVersion=^v(?<version>.*)$`); the source is the tag's commit archive (`tag: v{{version}}`), which the refresh re-pins |
| wasi-newrelic | `newrelic/newrelic-cli` | github-releases, tags `vX.Y.Z` (`extractVersion=^v(?<version>.*)$`); the source is the tag's commit archive (`tag: v{{version}}`), which the refresh re-pins |
| wasi-pnpm | `pnpm/pnpm` | github-releases, tags `v12.Y.Z` (pnpm 11 and 13 release from the same repository); the source is the tag's commit archive (`tag: v{{version}}`), which the refresh re-pins; no automerge: the patches need a rebase, and `wasi-pnpm-cargo-test.yml` and the cert need a reader |
| wasi-blood | `anomalyco/blood` | github-releases, tags `vX.Y.Z` (`extractVersion=^v(?<version>.*)$`); the native compiler that builds it is `sources.blood_*` of the same `{{version}}`, so the refresh moves its two sha256s too. The build fails when upstream's code no longer fits a rule in `src/port.mjs`: a person fixes the rule |
| wasi-ftlc | `rysana-os/ftlc` | github-releases, tags `X.Y.Z` |
| wasi-quickjs | `quickjs-ng/quickjs` | github-releases, tags `vX.Y.Z` (`extractVersion=^v(?<version>.*)$`) |
| wasi-llvm | `llvm/llvm-project` | github-releases, tags `llvmorg-X.Y.Z`, 22.x only until wasi-zig moves |
| wasi-typescript | `microsoft/TypeScript` | github-releases, tags `vX.Y.Z` (not `vX.Y-rc` or the VS Code extension's); the source is the tag's commit archive (`tag: v{{version}}`), which the refresh re-pins |
| wasi-zig | `ziglang.org/download/index.json` | `custom.zig`: Zig left GitHub after 0.15; no automerge |
| which | `mirrors.kernel.org/gnu/which/` | `custom.which` (directory listing): savannah has no tags |
| xxd | `vim/vim` | tags `vX.Y.Z` (vim patch level) |
| zlib | `madler/zlib` | github-releases |

**Recipes without a comment.** Adding a `# renovate:` line changes recipe.yaml
and so makes a package publishable. 31 older recipes, and the sources bundled
inside recipes (sqlite in wasix-python, ncurses in bash) or fetched by a
`build.sh`, are read by custom managers in `renovate.json` instead (`depType`
`recipe-source` and `bundled-source`). So are the toolchains whose library ends
up in a program (`depType: toolchain`): Go, Rust, wasi-sdk, and Emscripten in
`scripts/install-emsdk.sh`. Their pull requests name the package
("update dependency sqlite-amalgamation … in wasix-python"). They wait on the
dashboard, under "Pending Approval", until the coordinator ticks them, and don't
automerge. The coordinator turns both on per package, except for binaryen,
wasix-libc and emscripten majors. A new recipe gets a `# renovate:` line.

**Don't rely on Renovate for security updates of these sources.**
`osvVulnerabilityAlerts` opens a fix at once, without a tick or a wait, but only
where Renovate can look the package up in OSV: PyPI, crates.io, npm and Go
itself. Of the pins that wait for a tick, that is the eight `py-*` wheels, urllib3 and
docutils in aws-cli, and the Go that builds a program. For ruby, openssh, sqlite, Rust,
the C libraries and the rest it knows nothing. The audit (below) looks for their known
vulnerabilities every day.

**Rust crates.** Renovate updates a `Cargo.lock` by running cargo in the
repository, so every `path` dependency has to exist there. `build.sh` copies
`crates/` next to a program only for the build, so the package keeps a link:
`packages/wasi-dig/homescoop-crates/wasix-net` → `crates/wasix-net`. Without it
cargo fails, and the update stays on the dashboard with no pull request. A changed
`Cargo.lock` changes the program, so the `recipe-sha` check fails while the package
still has main's version, and the refresh then sets the next `-N`. Renovate follows
only the crates a `Cargo.toml` names, not the ones they bring in.
Retired recipes are in `ignorePaths`, because `enabled: false` in a rule doesn't
stop a security update. `scripts/test/renovate-cargo.test.mjs` checks both.

**Licence texts of our own libraries.** imagemagick and imagemagick-heif keep the
texts of the libraries they link in `packages/imagemagick/licenses`, named by
version. A builder adds the new text when moving the pin in `dependencies.build`;
the build stops without it. #2912 would have shipped a notice for a
libiconv that wasn't in the program. `scripts/test/own-library-notices.test.mjs`
fails when a notice and the pin disagree.

What can't be tracked, or moves with another package, is in `NOT_TRACKED` in
`scripts/renovate-audit.mjs`, each with its reason.
`scripts/test/renovate-audit.test.mjs` fails for a recipe, a bundled source, a
toolchain or a download in `build.sh` that is neither tracked nor on that list, and for an
entry nothing needs any more. Our own packages' tarballs aren't checked: the
builder moves those pins at the next `-N`.

slicc-box64 (Debian 13's `box64` and the amd64 cross libraries, five `.deb`s)
and wine64-fs (Kron4ek's Wine 10.0 build) have no Renovate pin: box64 moves
with Debian's archive, and Wine has to stay at 10 until a box64 runs Wine 11
in unkernel (the wine64-fs recipe). Each `.deb` has a snapshot.debian.org
mirror for when the pool drops it.

**Tags Renovate can't read.** `extractVersion` keeps only its `version`
group, so it can't turn `binutils-2_47`, `curl-8_22_0` or `VER-2-13-3` into
a version: a `major`/`minor`/`patch` pattern there drops every release, and
the pin never moves. Those recipes read a `customDatasources` entry in
`renovate.json` instead. Its `transformTemplates` (JSONata) turn the source, an
API's JSON or a directory listing, into tarball names with their release dates,
and an `extractVersion` on the tarball's name reads the version:

```yaml
# renovate: datasource=custom.binutils depName=binutils extractVersion=^binutils-(?<version>\d+\.\d+(?:\.\d+)?)\.tar\.xz$
version: "2.47"
```

`scripts/test/renovate-pins.test.mjs` checks every recipe's comment against
the manager's regex: the `version:` it captures, a `version` group in each
`extractVersion`, and a `customDatasources` entry for each `custom.*`.
`scripts/test/renovate-dates.test.mjs` runs each entry's transform on a
recorded sample of its source.

**Release dates.** An update waits 7 days after its release, 14 for a major
(the shared preset's `minimumReleaseAge`). Renovate holds an update without a
date under "Pending Status Checks" in the dashboard for good, so curl 8.23.0
never got a PR (#2787). So every datasource a recipe uses either gives dates
or is in `renovate.json`'s rule for datasources without them: `git-tags`, except on
gitlab.com, whose API gives dates. That rule opens the PR at once
(`minimumReleaseAgeBehaviour: timestamp-optional`) and never automerges it:
check the release's age by hand before queueing it.
`scripts/test/renovate-ranges.test.mjs` fails for a recipe whose datasource is
in neither group.

**The audit.** Renovate says nothing when it finds no releases for a pin, or
never a newer one: git 2.55.1, a security release, was missed that way
(#2800). Every morning `renovate-audit.yml` runs `scripts/renovate-audit.mjs`,
which looks every pin up with Renovate's own code and files one issue, or
updates it, when

- a lookup fails, finds no releases, or doesn't find the version we ship;
- Renovate reads that version as a prerelease, so it offers no newer one;
- the GitHub repository a pin reads is archived;
- a leftover branch blocks an update ("PR Edited (Blocked)" in the dashboard);
- bash has official patches that `packages/bash` doesn't name;
- a recipe, bundled source, toolchain or download is neither tracked nor in `NOT_TRACKED`;
- a program or library we ship has a known vulnerability ("Known vulnerabilities", below);
- a package still links an old release of one of our own libraries, and that release has one ("Our own libraries", below);
- an update has waited for a tick for more than 30 days;
- a crate in one of our own `Cargo.lock` files (`crates/`, and each recipe's that
  isn't retired) has a vulnerability OSV knows, also one that another crate brings
  in, which Renovate doesn't follow. Lockfiles inside upstream tarballs aren't
  read. If OSV doesn't answer, the lockfile is listed as not checked;
- an entry in `scripts/accepted-advisories.json` matches nothing any more. This counts when the entry's
  own package and its sources could be read, whatever else is not checked that day.

An advisory that our build can't reach goes into that file, with the lockfile,
the crate, its version as the lockfile has it, the ids and the reason. It is
accepted only for exactly these, so another version or a new advisory shows up
again. For a program or library, the entry names the package, the component as
the issue spells it, and the version, so a new version asks again. If the advisory
covers the new version too, the issue says for which version it was accepted: look
whether the reason still holds, and change the version of the entry.

While an open pull request changes the package's `recipe.yaml` or `Cargo.lock`, its
waiting updates and vulnerable crates are listed separately, with its number. The audit doesn't check that the pull request
carries the fix: if it merges without it, the update is back the next morning.

**Known vulnerabilities.** perl 5.42.3 was a security release, and nothing said so: Renovate
offered only 5.44.0, held back by its rate limit, and the audit asked only about
updates that waited for a tick. Now it asks about every version we ship, whatever Renovate
does, in three places, because each misses some: OSV, NVD, and Debian's
security tracker, which also counts what a program bundles. It names the newest release of our own series that
has the fix, even when a newer series is out.

OSV's records need some reading, so the audit fetches every record of a repository and
applies the version ranges itself:

- **"Last affected" without a fix** means the newest version on the day someone wrote the
  record. So a newer version of ours counts as affected until a source names a fix.
  poppler 26.12.0 had CVE-2026-131843, and OSV said "26.11.0". This doesn't apply when a
  newer version was already out that day, or when the record is over two years old.
- **An NVD record that names no version** matches every one. It is dropped when Debian got the
  fix with an upstream release that we are past (`9.4-1`, not `9.4-3`), and counts otherwise.
- **"The sources disagree"** means that OSV names a commit as the fix which is older than a
  version the same record calls affected. Read upstream's issue to find out who is right.
  Often it is the commit of an earlier, incomplete fix.

**"Fixed in"** is the first version that has the fix. "We would move to" beside it is the newest
release of our series, or the newest of all, when that is another version. If the sources name
different first versions, the latest counts. If none gives one, as with most of Debian's
entries, "fixed in" is the version we would move to, and an earlier one may have the fix too.

**Release notes.** No database listed our PHP 8.5.13 on the day 8.5.14 fixed 15
vulnerabilities, though PHP's ChangeLog named them all. So when there is a newer version of
something we ship, the audit also reads what upstream says about every version after ours,
and lists each CVE and GHSA number in it that isn't known yet (`scripts/release-notes.mjs`).

- It doesn't judge. A number that doesn't concern our build goes into
  `scripts/accepted-advisories.json`, with the reason. It leaves a number out only when a
  database clears our version, or when the notes of our own series up to our version name it.
- A release that says it fixes security problems without giving a number is listed with these
  words. To accept it, use `12.4.4 without a number` in place of the CVE.
- It reads the releases of the GitHub repository Renovate knows. `notes` in
  `scripts/advisory-sources.json` names something else where that isn't enough: a page with a
  `heading` that catches the version, a page per version (`{version}` in the `url`), a page of
  what is wrong with ours (`affected`, for curl), or the commits, for a project like vim. `only` picks the versions that count, and `none` gives the
  reason why there is nothing to read.
- A version without notes, a page that doesn't answer and `unread` are listed as not checked.

**Each project's own advisories.** Some projects publish an advisory only in their own GitHub
repository, and no database has it. html-to-markdown, fnox and Blood did. So the audit also asks
GitHub for the published advisories of every component with a repository there
(`scripts/github-advisories.mjs`): the one Renovate knows, those its OSV records name, and the
one a PyPI or npm package names as its source. It doesn't look up repositories of Rust crates and
Go modules.

- It counts when one of its version ranges covers ours and none of its fixed versions clears it.
  Drafts and withdrawn advisories don't count.
- Projects write these ranges by hand. One that the audit can't read, such as "current master", is
  listed as not checked. Read the advisory, and put its number into
  `scripts/accepted-advisories.json` if our version isn't affected.
- If GitHub doesn't answer for a repository, or no longer lists the advisory `known` names, the
  components are listed as not checked.
- An advisory can be accepted by its CVE or its GHSA number.
- `github` in `scripts/advisory-sources.json` has `known`, and `others`: components whose
  repository counts the versions of something else, with the reason.

**Our own libraries.** qpdf links `@ai-ecoverse/wasm-libjpeg-turbo` at the version its
`recipe.yaml` names, so a fix in the library reaches qpdf only when that pin moves. Renovate
doesn't move these pins, and the library's own recipe is up to date. So the audit also asks about
the version each package links: every `@ai-ecoverse/<library>@<version>` under
`dependencies`, and every tarball of ours under `source` and `sources`.

- What an old release consists of comes from this repository's history: its recipe and
  patches at the commit that released it. So cmake's old wasm-curl also counts with the Mbed TLS in it.
- A finding names the package that links the library, and is accepted under that package's name.
- A package that links what the library has today isn't asked about again. The library's own
  line names it, and an advisory accepted for the library covers it.
- An old release without a known fix is in one short list. That list alone doesn't keep the
  issue open or the job red. A fix is unknown when only upstream's changelog names it, or when
  NVD's record says no affected versions, as for libjpeg-turbo's CVE-2026-75466. So look at the
  changelog before you leave a library on that list.
- `NOT_LINKED` in `scripts/linked-libraries.mjs` names the pins of which nothing ships, such as
  headers, each with its reason. The versions a cert installs aren't read at all.

**C libraries inside Rust crates.** wasi-cargo had libgit2 1.9.4 for five months after 1.9.5 fixed
five vulnerabilities. It comes from the crate `libgit2-sys`, so no recipe names it. So the audit
downloads the published package of each recipe that builds Rust code, and reads which of these
libraries are in it (`scripts/crate-libraries.mjs`).

- The crates and their versions come from the package's notices and from file paths in the wasm.
  A library also has a `mark` under `crates` in `scripts/advisory-sources.json`: text that is in
  the wasm when the library is.
- The library's own version is in the wasm (`version`), behind the `+` of the crate's version, or
  in a header of the crate (`header`). wasi-cargo compiles a newer SQLite into `libsqlite3-sys`,
  so where the wasm has a version, `version` should read it.
- It asks about the library, and about the crate itself on crates.io. A CVE of the crate that the
  library's version already fixes is left out.
- Listed as not checked: a mark without a version, two different versions in the wasm and in the
  crate's name, a new `-sys` or `-src` crate that `crates`
  doesn't have, C code without a version of its own (`unversioned`), and the packages under
  `unseen`, with the reason.
- It reads what is on npm. A fix that has just been merged counts once it is published.

**Crates and Go modules.** Most of our Rust and Go programs use upstream's own lock file, which
isn't in this repository. So the audit takes the crates and modules from the same published
packages, and asks OSV about each.

- **Rust:** the crates that the notices or the file paths in the wasm name. wasi-rustc names none,
  so its line comes from rustc's dependency tree (`trees`) and says that the build may not have
  the crate. Advisories only for other processors are left out, and so is "unmaintained".
  Notices can name a crate that isn't linked. So when the wasm has function names, an advisory
  that lists functions counts only if the wasm has some function of that crate.
- **Go:** the modules in the notices. When Go's vulnerability database lists the affected functions,
  the advisory counts only if the wasm has one of them. Go's own copy of a module
  (`vendor/golang.org/x/net`) doesn't count: it belongs to the Go version.
- wasi-dig and wasix-websocat have their `Cargo.lock` here, so they are under "Rust crates" above.
- **To accept one**, use the crate or module as `component`.

**What a language brings in its own source.** Ruby 3.4.13 came with json 2.9.1, whose fix had been
in the gem for five months, and Ruby's release notes said nothing. So the audit also reads what
is inside our language packages (`scripts/language-parts.mjs`, and `languages` in
`scripts/advisory-sources.json`):

- **Ruby:** the gems whose gemspecs are in the package.
- **Python:** pip, what pip's wheel brings (its `vendor.txt`), and expat.
- **PHP:** PCRE2, uriparser, Lexbor and libmagic. Their versions come from PHP's source at our
  version (`source`, `pattern`), because the wasm doesn't always have them.
- **Perl:** the modules that the CPAN security feed knows, because OSV has no CPAN data. `modules`
  names the main module of a distribution whose name doesn't say it. If the feed knows fewer than
  `least` of our modules, that is listed as not checked.
- `none` lists what no database covers, with the reason. It is listed as not checked.

**Copies inside other packages.** `bundles` in `scripts/advisory-sources.json` works the same way
for libraries that upstream keeps in its own source, such as libarchive in CMake.

- A `version` is a pattern for the wasm, `notice` one for the package's notices, and `source` or
  `archive` is a file of upstream's source at our version.
- `python` names folders with Python modules. With a `group` they get one line for the folder:
  Google puts these copies into its CLI, and only a newer Google release changes them.
- `unread` is the list of the copies whose versions the audit doesn't read yet.

**Older packages of ours that a package installs.** aws-cli's newest release installed wasix-python
3.15.0-10 long after 3.15.3-10. So the audit also looks at every exact `@ai-ecoverse/` version in
the `dependencies` of a package that isn't our newest (`pinnedPackages` in
`scripts/linked-libraries.mjs`), and at the libraries that old release was linked with.

- It is a finding only when our newest release has the fix. All others are in the one line for old
  releases.
- Retired packages, and those that npm marks as deprecated, are left out.

**Linux systems inside our packages.** slicc-debian, slicc-alpine and others carry a whole Linux
with its own packages. They have a section of their own, with one line for each image
(`scripts/guest-images.mjs`, and `guests` in `scripts/advisory-sources.json`).

- The line gives the number of CVEs that the distribution has already fixed, by source package,
  and only the number of those without a fix. What Debian rates unimportant isn't counted.
- The packages come from the table in the published package's notices (`table` is the column with
  the source package), or from `packages`: a pattern for each version, in the notices or in the
  recipe (`recipe`).
- For the kernel it compares only the version with the newest one of its series.
- `offline` marks an image without a network. Its line doesn't keep the issue open or the job red.
- `unread` gives the reason why an image isn't checked.

**Two issues.** The audit's own issue lists only what someone can do today. It closes when that is
empty, and only its entries make the job red. What no release fixes yet is in "Known problems without
a released fix". The audit rewrites that list every day and never closes it, and a line
moves over by itself once there is a release with the fix.

`scripts/advisory-sources.json` says where each component is found. OSV's repository names are
case-sensitive, and a wrong one answers "no vulnerabilities". So each name comes with
an old version and a CVE that it must report. When it doesn't, or when a source
is down, the issue lists it as not checked. A source that only corrected
the versions of that CVE still counts, as long as its other tested CVEs match. `none` holds the components that no database has
an advisory for (GitHub is asked about them all the same), and `scripts/test/advisories.test.mjs` fails for one
that is in neither list.

- **A new component** needs an entry with a tested version for each source that knows it.
- **Left out:** CVEs that a `.patch` of the recipe names, what Debian rates unimportant, and
  OSV's own fuzzing reports (`OSV-…`).
- **Not seen:** the Alpine and Debian packages inside the slicc-alpine and
  slicc-debian images, slicc-box64's libraries, Wine, and what upstream tarballs
  bundle, unless the advisory names the program itself. A fix that only a changelog mentions isn't seen either.

The audit can't see an upstream that moved
away and left its old, unarchived repository with the version we ship. To run it
now: `gh workflow run renovate-audit.yml`. To fix a pin without touching its
recipe, which would make the package publishable, add a rule to `renovate.json`
that overrides its datasource, as for git.

Intentionally untracked: `ffmpeg` (retired), `zip` (Info-ZIP 3.0 frozen),
`magick-native` (removed — ABI mismatch with `@imagemagick/magick-wasm`;
npm name deprecated).

**Shipped manifests.** Renovate doesn't update `@ai-ecoverse/*`
dependencies in `packages/*/package/package.json`. A re-pin there changes a
shipped manifest without a new packaging revision, so `npm-parity` fails it
(#1702, #1703, #1707, #1708, #1709); the builder re-pins at the package's
next `-N`. Their other dependencies keep their ranges (`rangeStrategy:
replace`). The root `package.json` test pins (cert kernel, shared-web,
playwright) keep updating. `scripts/test/renovate-ranges.test.mjs` checks
both.

**Workflow actions.** Action and pin bumps in `.github/workflows/ladder-*.yml`
(the publish path) stay manual, with one exception: minors and patches of the
`ai-ecoverse/slicc-shared-web/.github/actions/memory-peak` steps in
`ladder-build.yml` automerge. Every memory-peak step is `if: always()` +
`continue-on-error: true` and only prints the memory peak (#1715, #1734,
#1742, #1745, #1753 were armed by hand). Renovate names those steps and the
`pipeline.yml` reusable-workflow pin both `ai-ecoverse/slicc-shared-web`; the
rule matches `depType: action` (a step), never `workflow` (the pipeline pin),
so the pipeline pin stays manual. `scripts/test/renovate-ranges.test.mjs` checks it.
The shared preset never offers a `slicc-shared-web` major, for the npm package
or the `pipeline.yml` pin, so a pipeline major moves by hand, with the root
`package.json`'s `@ai-ecoverse/slicc-shared-web` beside it (the test shards load
its `harness/shard.cjs`, which must be at the pipeline's version or later;
`scripts/test/pipeline-v3.test.mjs`). Minors and patches within the major keep
coming, and the memory-peak steps stay on their own 1.x line.
**The pipeline pin and the tooling move in one PR:** the `pipeline.yml` pin
(`depType: workflow`) and the root `@ai-ecoverse/slicc-shared-web`
devDependency share the group `slicc-shared-web` and the branch
`renovate/slicc-shared-web` ("chore(deps): update slicc-shared-web"), so the
pin is never built before the tooling it needs; as two PRs, the pin's was red
until a rebase after the tooling's merged (#2350/#2362, #2372, #2376, #2398).
That branch moves `ladder-build.yml`, so it doesn't automerge: each release's
tooling bump waits for the coordinator's arm with the pin. The memory-peak
steps keep `renovate/actions-slicc-shared-web` and their automerge, and the
`slicc-shared-web-cert` alias (1.x) is not in the rule.
Both `ai-ecoverse/**` workflow
pins wait the preset's 1 hour, not the 3 days of other actions: with
`internalChecksFilter: strict` the 3 days filtered out every slicc-shared-web
release (several a day), so the pipeline pin sat at v3.3.2 while the
devDependency was at 3.5.3, and drafts kept being reviewed (#2349, which needs
v3.4.0).

The Renovate GitHub App is installed org-wide on `ai-ecoverse`.
