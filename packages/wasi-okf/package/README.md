# `@ai-ecoverse/wasi-okf`

[okf](https://github.com/okfcli/okf) 0.7.0, the Open Knowledge Format CLI,
built for WASI preview1 so it runs in slicc-kernel. An OKF bundle is a
folder of Markdown files with YAML front matter; okf creates, validates,
lints, indexes, searches and graphs one, and prints JSON on stdout.

```bash
pnpm add -g @ai-ecoverse/wasi-okf
okf init ~/kb
okf validate ~/kb
okf search ~/kb --tag analytics
```

To write a new concept, start from a draft and see which types and tags
your bundle already uses:

```bash
okf template --type Table    # a draft to fill in (the "markdown" field)
okf describe ~/kb            # how many concepts per type, tag, status and trust
okf schema concept           # the fields a concept can have
okf schema rules             # what validate and lint check, some with a hint
```

To find what needs attention, and to see what `okf index` would do before
it replaces an `index.md` you edited by hand:

```bash
okf search ~/kb --status draft          # or stable, deprecated
okf search ~/kb --stale                 # past their stale_after date
okf validate ~/kb --strict-citations    # also warn about footnotes without a source
okf index ~/kb --dry-run                # lists the files, writes nothing
```

Exit codes are upstream's: 0 success, 1 validation error (or a warning
whose rule you name with `validate` or `lint --promote <rule-id>`), 2 I/O
error, 3 internal error, 4 usage error.

## Build

`build.sh` runs `scripts/build-wasip1-go-command.sh`: upstream's tag
v0.7.0 (commit ee8524d), unpatched, built with Go 1.27.5,
`GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 -trimpath -buildvcs=false` and
`-ldflags='-s -w -buildid= -X main.version=0.7.0'`. `okf version` prints
0.7.0; the commit and date that upstream's release builds also stamp are
left out so the build is reproducible.

The command sets `"preopenRoot": true` (slicc-kernel 1.30.0 and later), so
a bundle anywhere, a working directory of `/`, and a missing path give the
answers they give on Linux. Without it, Go reports a missing top-level path
as `Bad file number` (slicc-kernel#1868).

## Licence

okf is Apache-2.0 (`LICENSE`). `okf.wasm` statically links the Go runtime
(BSD-3-Clause) and go.yaml.in/yaml/v4 (Apache-2.0, with MIT for its
libyaml-derived files); their licences are in `THIRD-PARTY-NOTICES.md`.
