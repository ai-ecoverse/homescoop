# npm versioning

Each `@ai-ecoverse/wasm-*` package version tracks the matching
`packages/<name>/recipe.yaml` `version` (the upstream library release),
published as a **packaging revision** `X.Y.Z-N`.

| Situation | npm version |
| --- | --- |
| First publish of upstream X | `X-1` (e.g. `1.3.1-1`) — **never** a plain `X` |
| Packaging / rebuild fix, same upstream | `X-N` with N ≥ 2 (e.g. `1.3.1-2`) |
| New upstream | `Y-1` from the recipe (Renovate + sync) |
| Final release of an upstream whose prereleases we published | `X-stable.1`, then `X-stable.2` (e.g. websocat's `4.0.0-stable.1`) |

## Why never publish plain `X.Y.Z`

Semver treats `X.Y.Z-N` as a *prerelease* of `X.Y.Z`. A plain
`1.35.0` therefore **outranks** every `1.35.0-N`, so a range like
`^1.35.0-2` resolves to `1.35.0` (the oldest, broken build).

`ladder-build.yml` still publishes with `--tag latest` (or a wave recipe's
`npm-tag`, docs/ladder-builds.md) so the intended
revision is the default install target when no range is given — but
caret/tilde ranges and many lockfiles ignore `latest` and compare
semver. Plain versions break those.

Publish is gated: `sync-package-version.mjs --assert-publishable`,
`host-run.sh` before `npm pack`, and `ladder-build` before
`npm publish` all refuse a plain `X.Y.Z`.

Keep `package/package.json` `"version"` and optional `"homescoop.upstream"`
in sync when releasing. Recipe bumps from Renovate do not publish by
themselves — bump the npm version (`sync-package-version.mjs` → `X-1`
for a new upstream) and dispatch `ladder-build`.

If the upstream version has a dash of its own (ImageMagick's `7.1.2-34`),
the packaging revision becomes part of a single alphanumeric semver
identifier (`34-9`), and semver compares that as text: `7.1.2-34-10` sorts
**below** `7.1.2-34-9`, and npm-parity calls it behind. For a dashed upstream,
the revisions are therefore `-1` to `-9`, then `-9.1`, `-9.2`, … (a numeric
identifier after `34-9`, so they keep sorting), and the next upstream
restarts at `-1` (`7.1.2-35-1` sorts above every `7.1.2-34-9.N`).
`sync-package-version.mjs --check` accepts exactly that shape and refuses
`-10` and up, and npm-parity's suggested next revision follows it. npm also
has the older `7.1.2-31.1`.

A release whose prereleases we have published can't take `-1`: `4.0.0-1` sorts
**below** `4.0.0-alpha3-9`, because in a semver prerelease a number is lower than
text. It becomes `4.0.0-stable.1`, then `.2`, `.3` and so on, which sort above
alpha, beta and rc; the next upstream is back at `-1` (`4.0.1-1`).
`sync-package-version.mjs` picks it by itself when it moves from a prerelease, and
npm-parity refuses it when npm has no prerelease of that release (#2965).
A new prerelease that sorts below ours (`4.0.0-alpha10` after `alpha3`) is
refused by `sync-package-version.mjs`; its version needs a decision.

If upstream is two-component (e.g. GNU which `2.23`, lcms2 `2.17`),
`sync-package-version.mjs` **pads** to a three-part npm base (`2.23.0-1`).
Never publish `X.Y-N` — `npm pack` may accept it, but `npm publish` rejects
it as an invalid version (caught on which 2.23-1). Keep `homescoop.upstream`
as the true upstream string.

An IANA tz release (`2026f`: a year and a letter, tzdata's recipe) becomes
`<year>.<n>.0-N`, where `n` is the letter's place in the alphabet, the
numbering PyPI's tzdata uses: `2026f` is `2026.6.0-1`, and the next year
starts again at `.1.0`. After `z`, IANA would go on with `za`, `zb`, …; each
leading `z` adds 26 (`2026za` is `2026.27.0`), so the order holds.
`homescoop.upstream` stays `2026f`, and the texts name the release as IANA
does: sync rewrites `2026e` to `2026f` in them, and the drift check calls
another release of the same year or later stale (`npmify` in
`scripts/upstream-version-text.mjs`).

A year-month release (`2024-07`, picocom's recipe) becomes
`<year>.<month>.0-N`, so `2024-07` is `2024.7.0-1` and its dash never
reads as the packaging revision's. `homescoop.upstream` stays `2024-07`.

`host-run.sh` and the PR build validate the **packed** tarball with
`sync-package-version.mjs --assert-tarball` so non-semver versions fail in
CI before certification, not at publish.
The same check refuses tarballs that contain hard links or symlinks: `npm pack`
keeps them, but the registry rejects the publish (E415 "Hard link is not allowed").

## Upstream versions in text (#355)

The committed package is the published one: `package.json` `version`,
`homescoop.upstream`, `description`, the recipe `summary` and
`package/README.md` all name the recipe's upstream version. There are no
templates; the text is plain.

When the upstream moves, `sync-package-version.mjs <pkg> --write` sets
`version` / `homescoop.upstream` and replaces the previous upstream string
(the old `homescoop.upstream`) with the new one in those three texts:

- exact matches only: the old string must not touch a letter, digit, `.`
  or `-` continuation, so `4.9` leaves `4.9.0-3` alone and `2.5` leaves
  `2.5.15` alone;
- a sentence with a `historical` cue word ("since 3.53.4", "before …",
  "until …") keeps its version;
- a version right after a `lead` (another component: `slicc-kernel ≥ `,
  `CPython ` in `py-*`, `OpenSSL ` in wasix-python) is kept;
- the previous upstream's shorter prefixes (`8.22` of 8.22.0) become the
  new one's (`8.23`) under the same rules, as the check accepts them; a
  patch bump leaves `8.22` alone;
- each replacement and each kept match is logged to stderr.

A stale `homescoop.upstream` is repaired even when `version` already
matches the recipe. An allowed spelling (`10.6p2` for 10.6.0) or padding
(`3.0` for 3.0.0) is not a move: sync leaves it and the text alone.

`package.json` is edited in place (one line per field) rather than
re-serialised. `--from <old>` rewrites text from an explicit old version
when the version fields are already right (jq 1.8.1 → 1.8.2 text).

`check-package-meta.mjs <pkg>` (run by `host-run.sh`, so by the PR build and
ladder-build) fails on drift, and `check-package-meta.mjs --drift --all`
runs only that rule over every non-retired package:

- `version` is not `<recipe>-N` (two-part and `.postN` upstreams padded
  as above), or is a plain `X.Y.Z`;
- `homescoop.upstream` is not the recipe version (or an allowed spelling);
- description, summary or README names a version with the recipe
  version's major that is not the recipe version, an allowed spelling, a
  prefix of it (`2.5` for 2.5.15) or an `X.Y.Z-N` packaging revision, and
  is neither in a historical sentence nor after a lead. Other components'
  versions usually have another major, which keeps the allow-list short.

The allow-list is `scripts/package-meta-versions.json`:

```json
{
  "historical": ["since", "before", "until"],
  "leads": { "*": ["slicc-kernel ≥ "], "libheif": ["libde265 ", "dav1d "] },
  "spellings": { "wasix-openssh": { "10.6.0": "10.6p2" } }
}
```

`leads` are matched against the text just before the version, with
Markdown links reduced to their label. They hold no version, so they do
not go stale. A key is a package name, `*`, or a prefix ending in `*`
(`py-*`); a lead never belongs under a key that matches the package whose
upstream it names (`CPython ` is wasix-python's own version). `spellings` are keyed by the recipe version and lapse on
the next bump.

`node --test scripts/test/` runs the rewrite and the sync/check fixtures.

## Exact `@ai-ecoverse` pins

Every `@ai-ecoverse/*` entry in `dependencies`, `peerDependencies` and
`optionalDependencies` of `packages/*/package/package.json` is an **exact**
version: `"@ai-ecoverse/wasix-python": "3.14.2-11"`, never `^3.14.2-9`,
`~…`, `>=…`, `*` or `latest`. A range lets `pnpm add -g` / `npm i -g` pull
whatever is newest on the registry rather than the version this package was
certified with, and a global add cannot override transitive versions. Pin
the dependency version that is `latest` on npm **and** certified.

**The one range: a py-\*'s python** ([#702](https://github.com/ai-ecoverse/homescoop/issues/702), [#1939](https://github.com/ai-ecoverse/homescoop/issues/1939)).
An `@ai-ecoverse/py-*` package takes `@ai-ecoverse/wasix-python`, in
`dependencies` (not as a peer), as the **series range** of its floor:
`pythonSeries("3.15.0-1")` in `scripts/check-exact-pins.mjs`, the floor's
patch line followed by every later patch line of the minor series up to
`X.Y.29` (`SERIES_LAST`):

```
>=3.15.0-1 <3.15.1 || >=3.15.1-1 <3.15.2 || >=3.15.2-1 <3.15.3 || … || >=3.15.29-1 <3.15.30
```

An exact pin nested a second full python (about 115 MiB) under every py-\*
of a consumer on a newer python, and `_slicc_site.discover()` then refused
the py-\*, because its python wasn't the one running (#702). The patch-line
range that replaced it (`>=3.15.0-1 <3.15.1`) did the same on every CPython
patch release: with wasix-python 3.15.2-1 at `latest`, npm nested a 3.15.0-N
under each py-\* again (#1939). Our versions are semver prereleases, and npm
lets a prerelease match only a comparator set that names a prerelease of its
own `x.y.z`, so a minor-wide `>=3.15.0-1 <3.16.0` (or `~3.15.0-1`,
`<3.16.0-0`) still refuses 3.15.2-1; only a union of patch lines takes it.
The series stops at 3.16.0-1, whose `cp316` ABI the py-\* can't load.

The series rests on CPython's ABI promise within a minor release (no struct
layout or exported symbol of 3.15.0 changes in 3.15.2), and on the gate in
the one place that changes: a wasix-python release in the series is
certified with every published py-\* installed by its range (cert/meta.json
`noRepin: true`, so nothing is stood in) and `test/side-abi.mjs` checks every
side-module import against the new `python.wasm`. A wasix-python that breaks
a published py-\* fails its own cert and does not publish. So a CPython
patch bump needs no py-\* release.

The floor is the python the package is built against or certified with. A
py-\* with C extensions is certified on the floor and on the newest python,
and every py-\*'s tarball must resolve one python with stand-ins of the next
patch line and of `X.Y.29`
([ci-cert.md](ci-cert.md#py-python-range)). `PYTHON_SERIES_PENDING` lists
the packages that still take the patch-line range until their series
re-pin; they are reported, not failed. An entry that already takes the
series range is a notice, not a failure, so the re-pin releases never edit
`check-exact-pins.mjs`, which is on the publish path (#1712: a PR that
changes it releases nothing); a cleanup PR drops the entries once the wave
has published (empty since the 3.15.2 wave). A name that no package has
fails. The same series is allowed for wasm-emscripten,
aws-cli, azure-cli and gcloud-cli, which run on wasix-python
(`PYTHON_CONSUMERS`), and nowhere else. With an exact pin they stay on an old
Python and OpenSSL until their next release, and npm installs that Python next
to the current one.

A py-\* takes another py-\* as the patch-line range, e.g.
py-python-dateutil's `"@ai-ecoverse/py-six": ">=1.17.0-3 <1.17.1"`
(#625, with the #211 wave for the rest), so a newer release of a dependency
doesn't nest an old copy under each dependent.

**numpy: the same series.** A py-\* may take `@ai-ecoverse/py-numpy`, in
`dependencies`, as `pythonSeries("2.5.4-1")`: 2.5.4-1 and every later 2.5.x,
not 2.6. With the patch-line range, numpy 2.5.5 would nest a 2.5.4 under
contourpy, scipy, pandas and matplotlib until each is released again. numpy
keeps its C API and ABI within a minor release, so a numpy fix release needs
no new build of them; its own cert runs with them installed.
`scripts/test/numpy-series.test.mjs` fails when a package leaves out the
py-numpy of the checkout.

**Time zone data: py-tzdata's series** ([#2848](https://github.com/ai-ecoverse/homescoop/issues/2848)).
A patch-line range would hold every user of a py-\* on old time zones until
that py-\* is released again: py-pandas took py-tzdata as
`>=2026.4.0-5 <2026.4.1`, so 2026.6.0-1 reached none of them. A py-\* may
take `@ai-ecoverse/py-tzdata`, in `dependencies`, as
`tzdataSeries("2026.6.0-1")` in `scripts/check-exact-pins.mjs`: the floor's
release, then every later one of its year and all of the next year, up to
15 a year (`TZDATA_PER_YEAR`; the most IANA made in a year since 2010).

```
>=2026.6.0-1 <2026.6.1 || >=2026.7.0-1 <2026.7.1 || … || >=2027.15.0-1 <2027.15.1
```

Only a union takes them, for the reason above: `>=2026.6.0-1 <2028`,
`^2026.6.0-1` and `~2026` all refuse 2026.7.0-1. py-tzdata is data and a
one-line module, so a new release needs no new build or cert of its users.

**Autotools' perl: wasix-perl's series.** wasix-autoconf and wasix-automake
(`PERL_CONSUMERS`) take `@ai-ecoverse/wasix-perl`, in `dependencies`, as
`perlSeries("5.42.3-1")` in `scripts/check-exact-pins.mjs`: the floor's patch
line, the rest of its minor up to `.9` (`PERL_LAST`; no perl since 5.10 has gone
past `.5`), then every later stable minor in `PERL_MINORS`, today 5.44:

```
>=5.42.3-1 <5.42.4 || … || >=5.42.9-1 <5.42.10 || >=5.44.0-1 <5.44.1 || … || >=5.44.9-1 <5.44.10
```

With an exact pin, each install of autoconf brought the perl it was released
with, without perl's later security fixes. Both packages are Perl scripts, so
there is no ABI to match, and wasix-perl's own cert runs the published pair
before a new perl publishes. 5.46 is refused until it is tested: add it to
`PERL_MINORS` in a PR that releases nothing, then release both packages. A range
that stops at an earlier minor stays valid meanwhile, but
`scripts/browser-cert/perl-range.mjs`, the `ci` command of both certs, asks a
new release for the whole series. That script also checks that the package
resolves one perl with the lowest, the newest and stand-ins of later ones, and
runs the specs on the lowest.

Their `engines.slicc-kernel` is at least the highest floor among the perls the
range takes today ([ladder-builds.md](ladder-builds.md)). So a wasix-perl in the
series that needs a newer kernel waits until both have been released with that
floor.

**The one peer: `"*"`** ([bios#939](https://github.com/ai-ecoverse/slicc-bios/pull/939)).
A package that runs other `@ai-ecoverse` command packages at runtime (wasm-xz,
wasm-git) may list them in `peerDependencies` as exactly `"*"`. An exact
dependency nested an older wasm-coreutils in seven's base set, and an exact
peer fails with ERESOLVE. npm 11's arborist treats a `"*"` peer as satisfied
by prereleases, while any finite range excludes other `X.Y.Z-N` lines, so
only `"*"` dedupes against both 9.12.0-15 and a future 9.13.0-1. Only that
literal, only in `peerDependencies`: `dependencies` and
`optionalDependencies` stay exact, and a peer `">=1.0.0"`, `"^…"` or
`"latest"` fails. `diff-published.mjs` accepts an exact peer becoming `"*"`
in a packaging-only repack through the same `rangeAllowed`.

No other `@ai-ecoverse` pin may be a range.

`scripts/check-exact-pins.mjs` enforces it: the `exact-pins` job in
The PR build checks every package, and `host-run.sh` checks the package it
packs. Its `PENDING` set (empty now) is for a package whose exact-pin
re-release is still in flight; an entry that is already exact fails.

Moving a pin is a packaging-only release (`X-N+1`): set `repack.from` in
the recipe so the published tarball is reused byte for byte
([ladder-builds.md](ladder-builds.md#packaging-only-repack)).

## Deprecating old versions

After a security fix, deprecate the older versions with the script, never with a
bare `npm deprecate`
([#2947](https://github.com/ai-ecoverse/homescoop/issues/2947)):

```bash
npm ci
node scripts/deprecate-old-versions.mjs @ai-ecoverse/wasm-bash@5.3.0-29        # what it would do
node scripts/deprecate-old-versions.mjs @ai-ecoverse/wasm-bash@5.3.0-29 --yes
node scripts/deprecate-old-versions.mjs @ai-ecoverse/wasm-bash @ai-ecoverse/wasm-sed --placeholders --yes
```

Without `--yes` it only prints what it would do. Read that first, then run it
again with `--yes`.

pnpm passes over versions younger than a day and prefers one that isn't
deprecated. With a fix from today and every older version deprecated, only the
empty `0.0.0` was left, so `pnpm add @ai-ecoverse/wasm-git` installed that as
its bash. The script therefore waits until the fix is a day old, deprecates the
placeholders first, and afterwards checks with pnpm that the package and
everything of ours that depends on it still install; if not, it takes the change
back. It writes through `npm-2fa`, which only the maintainer's Mac has. Versions
in `scripts/deprecate-keep.json` are never touched.

## Cleaning up historical plain versions

Do **not** unpublish or deprecate from an agent session (npm 2FA). Lars
runs the cleanup. Generate the exact commands with:

```bash
node scripts/list-semver-cleanup.mjs          # print commands
node scripts/list-semver-cleanup.mjs --json   # machine-readable
```

See that script’s header for unpublish vs deprecate guidance.
