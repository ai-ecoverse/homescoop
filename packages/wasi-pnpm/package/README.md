# @ai-ecoverse/wasi-pnpm

[pnpm](https://pnpm.io) 12 for SLICC's WASI runtime (`@ai-ecoverse/slicc-kernel` ≥ 1.7.2):
commands `pnpm` and `pn`, plus `npm`, `npx` and `i`. Older kernels can lose a sync filesystem answer under
load, which makes pnpm hang or fail with os error 73.

`bin/pnpm.wasm` is built by homescoop from pnpm's source (v12.31.0, commit
`ba4752a`) with pnpm's own `pnpm/wasm/build.mjs` (Rust nightly-2026-08-27,
WASI SDK 34, WABT 1.0.42) and a few patches for SLICC, so it is not
byte-identical to `@pnpm/wasm` (MIT; see `LICENSE` and
`THIRD-PARTY-NOTICES.md`, see Notices). It imports three host modules besides
WASI; `host/pnpm-host.mjs` implements them on top of slicc-kernel, which loads it
through `slicc.commands.<name>.imports`:

- `pnpm_host`: HTTP through the kernel's network transport, `git` through
  `@ai-ecoverse/wasm-git` spawned by the kernel, and terminal prompts
  (interactive prompts are not supported; pass `--otp` for npm 2FA).
- `pnpm_fs`: exclusive creation with a mode, no-follow opens, `fchmod`, modes,
  advisory locks and private lock directories, over the kernel's filesystem.
- `pnpm_atomic`: atomic waits.

What needs what:

| | plain page (`fetchTransport()`, CORS) | CORS-free transport (slicc-node, the SLICC extension or app) |
| --- | --- | --- |
| installs from registry.npmjs.org | ✓ | ✓ |
| registries with auth tokens | ✗ | ✓ |
| `pnpm publish` (up to 64 MiB) | ✗, clear error | ✓ (auth from `.npmrc`, `--otp`) |
| git dependencies over the network (https, ssh) | ✗, clear error | ✓ with `@ai-ecoverse/wasm-git` and `@ai-ecoverse/wasm-tls-engine` installed and the kernel prepared |
| `git+file:` dependencies (a repository in the kernel's file system) | ✓ with `@ai-ecoverse/wasm-git` installed | ✓ with `@ai-ecoverse/wasm-git` installed |

OPFS has no hard links and keeps symlinks only in slicc-kernel's metadata, so
the package defaults to `node-linker=hoisted`, `package-import-method=copy` and
`ignore-scripts=true` (as `PNPM_CONFIG_*` variables in `slicc.env`), and asks
the kernel for up to 256 threads. Since 12.9.1-22, `package-import-method=auto`
(pnpm's own default) works too: it falls back to copying, as on Linux.

A `store-dir` under a top-level directory that doesn't exist yet when pnpm
starts, such as `/opt2/.store`, fails with "No such file or directory (os error
44)" (ai-ecoverse/slicc-kernel#2704). Create that directory first, or keep the
store under one that exists, such as your home.

`pnpm add -g` and the other `-g` commands read your own settings (your
`.npmrc`, `pnpm config set` and `PNPM_CONFIG_*` variables), not the
`pnpm-workspace.yaml` of the folder you run them in. A `pnpm-workspace.yaml` in
`/` counts only for a command that works on `/` itself.

`slicc.env` also points `PNPM_WASM_EXECUTABLE` at the package's own
`bin/pnpm.wasm`, which `pnpm add -g` / `pnpm remove -g` need to link global
bins. It sets `PNPM_CONFIG_UPDATE_NOTIFIER=false` too: pnpm's daily "Update
available!" check is a registry request with no use in slicc, where the
package, not pnpm itself, decides the version. As with every package env value,
a caller's own environment wins: `PNPM_CONFIG_UPDATE_NOTIFIER=true` brings the
check back. Since 12.30.1-1 the lowercase spelling wins too, such as
`pnpm_config_update_notifier=true`.

## After an update from 12.9.1-23 or older

pnpm goes on with the store, the lockfiles, `node_modules` and the global
packages the older version wrote. Only its copy of the registry's metadata
starts anew, so `pnpm install --offline` can fail with
`ERR_PNPM_NO_OFFLINE_META` until pnpm has been online once. Without a network,
`pnpm install --offline --frozen-lockfile --trust-lockfile` works at once. The
old copy stays in `~/.cache/pnpm/v11`; if you have resolved large projects,
`pnpm store prune` deletes it.

## A trap's frames (12.9.1-10)

`bin/pnpm.wasm.names` holds pnpm.wasm's function names: the Rust symbols
(v0-mangled, as `rustfilt` reads them) and the C ones, at pnpm.wasm's own
function indices. pnpm.wasm has no name section of its own. Up to 12.9.1-9 it
carried one with generated names only (`f4998`), so a trap named no function.
Run pnpm with `SLICC_WASM_BACKTRACE=1` in its environment: a trap such as
`pnpm: wasm trap in thread 4: memory access out of bounds` is then followed by
up to 40 frames, named from this file. Without the variable nothing reads the
file. It's 8.9 MB on disk. Names from one build don't fit another
(homescoop#1126).

## Updates in place

Adding or replacing a package in a hoisted `node_modules` never shows a reader
a half-there package, and a failed update leaves the old package whole. pnpm
stages the new copy in a sibling directory, renames the old one aside, renames
the new one in, and only then deletes the old one. Between the two renames the
directory is briefly absent. On slicc-kernel before 1.134.3 a directory
rename copies the tree, so an install there is slower. If the old copy can't
be deleted afterwards (say, it holds a read-only directory), it stays as a
`<name>_pacquet-stage_*` sibling, and pnpm names it:

```text
[WARN] The previous contents of "/home/bob/app/node_modules/big" could not be removed and were left at "/home/bob/app/node_modules/big_pacquet-stage_1_…_3": Permission denied (os error 2). A later pnpm install removes that directory once it can be deleted.
```

pnpm records it in `.pacquet-stage-leftovers` in the modules directory
(`node_modules`, or your `modulesDir`), and every later `pnpm install` (even
one that is otherwise "Already up to date") deletes it once it can, after
`chmod -R u+w node_modules` for instance; until then each install names it
again. Only what pnpm recorded is deleted, so a package that happens to be
named like a stage directory is safe, and so are the unrecorded siblings
12.9.1-20 and earlier left: delete those by hand
(`chmod -R u+w node_modules && rm -rf node_modules/*_pacquet-stage_*`,
once you've checked that none is a real package). Don't run two installs in
the same project at once. `--lockfile-only` and `--dry-run` don't touch
them.

## Modes and the umask (12.9.1-12)

pnpm reads the process's umask from the kernel, so `umask 077; pnpm install`
gives node_modules files 700/600 (bin targets get pnpm's `+x`), and 022 gives
755/644. Up to 12.9.1-11 the host always answered 022, and files came out
755/644 whatever the umask. The wasm port also makes fewer mode calls per
file it creates: each store shard's mode is looked up once, and a created
file's mode isn't checked and re-applied once the kernel has been seen to
apply creation modes (about a third of pnpm's own per-file OPFS calls in the
kernel's trace of an install).

## Kernel copies and initial memory (12.9.1-14)

On slicc-kernel 1.128.0 or later, pnpm imports each file with the kernel's
own copy (`ctx.fs.copyFile`): one kernel call per file, and no bytes through
pnpm's memory. Older kernels keep pnpm's own copy. pnpm.wasm starts with
256 MiB of memory (up to 1 GiB), not 4.3 MiB: growing shared memory while
pnpm's worker threads allocate trapped on CI's Linux Chromium
(`pnpm: wasm trap in thread N: memory access out of bounds`, homescoop#1127),
and a warm install now rarely grows at all.

## Projects and the pin (12.9.1-15)

A directory without a `package.json` of its own is its own project: `pnpm
add <pkg>` there creates `package.json` in it, as native pnpm does. pnpm
looks for the nearest ancestor with a project marker, and in slicc the root
holds the base set's `node_modules`, so up to 12.9.1-14 every such
directory resolved to `/` and the command failed with
`ERR_PNPM_PACKAGE_MANIFEST_IO_ERROR` (os error 44), leaving a
`/.tmpXXXXXX`. `/` is a project only when pnpm runs there. `pnpm init`
pins the running pnpm in `packageManager` and `devEngines`. This pnpm can't
switch to another version: in a project pinned to another pnpm 12 it says so
and goes on, and in one pinned to another major version it fails with
`ERR_PNPM_UNSUPPORTED_RUNTIME`, unless you set
`npm_config_manage_package_manager_versions=false`.

## The false trap (12.9.1-16)

Under load, pnpm could die with `pnpm: wasm trap in thread N: memory access
out of bounds` (homescoop#1127). V8 bounds-checks a thread's `memory.fill` and
`memory.copy` (memset, memcpy) against that thread's own view of the shared
memory, and that view can lag behind a `memory.grow` another thread just did.
It's a false trap: no wrong bytes are written, but the install aborts.
12.9.1-16's allocator refreshes the view (`memory.grow(0)`) before it hands
a thread memory above it. pnpm starts with 320 MiB of memory (since
12.9.1-17; 256 MiB in -14 to -16), above an agent install's measured peak
(280 MiB cold, 96 MiB warm), so it rarely grows at all.

## A project's commands (12.9.1-19)

`pnpm exec <bin>`, `pnpm <bin>` and `npx <bin>` run the project's own
`node_modules/.bin/<bin>`, from the project or any directory below it, as
they do elsewhere (homescoop#667). `npm run` and `pnpm run` also work in a
project with a `file:` dependency (homescoop#1247): pnpm's
`verify-deps-before-run` re-runs pnpm for an install first. Up to 12.9.1-18,
`host/pnpm-host.mjs` refused pnpm's spawns other than `sh` and `git`, so
these failed with "Lifecycle scripts cannot run in slicc yet". Now the host
starts pnpm as the `pnpm` command, and any other program as the file pnpm's
`PATH` finds (`node` stays refused: slicc has none). A bin that is a Node.js
script (`#!/usr/bin/env node`, most npm bins) fails with that reason (since
12.9.1-20, homescoop#1441; `npx` exits 126). Install-time lifecycle
scripts still stay off (`ignore-scripts=true`).

## A private registry and the pin

A project that pins pnpm (`packageManager: pnpm@…`, which `pnpm init`
writes) resolves pnpm's own package before any command runs (homescoop#1256).
This is upstream pnpm's behaviour. pnpm takes that registry only from the
user's own settings: `--registry`, `~/.npmrc`,
`pnpm config set registry <url>` or `pnpm_config_registry`. It doesn't take it
from the project's `.npmrc` or `npm_config_registry`, so a repository can't
choose where pnpm itself comes from. With only a private registry reachable, set it in one of
the user's places:

```sh
pnpm config set registry https://registry.example/
```

Otherwise the command fails with `ERR_PNPM_BAD_CONFIG_DEP` (registry.npmjs.org
unreachable).

## Notices

`THIRD-PARTY-NOTICES.md` holds upstream pnpm's notices (Yarn), then those
of everything `bin/pnpm.wasm` links: the crates of pnpm-cli's dependency
tree for `wasm32-wasip1-threads`, Rust's standard library and wasi-libc
(since 12.9.1-19, homescoop#1325).

## `npm`, `npx` and `i`

The package also provides `npm`, `npx` and `i` as small `#!/bin/sh` scripts
(`shims/`, slicc-kernel `script` commands; `/bin/sh` is `@ai-ecoverse/wasm-bash`)
that run pnpm, so the commands agents type every day work:

| Typed | Runs |
| --- | --- |
| `npm install` / `npm i` / `i` | `pnpm install` |
| `npm install <pkg…>` / `npm i <pkg…>` / `i <pkg…>` (`-g`, `-D`, `-O`, `-E`, `-P`) | `pnpm add <pkg…>` with the same flags |
| `npm ci` | `pnpm install --frozen-lockfile` |
| `npm uninstall` / `rm` / `remove` `<pkg…>` | `pnpm remove <pkg…>` |
| `npm run <script> [-- args]`, `npm test` / `start` / `stop` / `restart` | `pnpm run <script> [args]` |
| `npm update` / `ls` / `why` / `explain` | `pnpm update` / `list` / `why` |
| any other `npm <verb>` | `pnpm <verb>` |
| `npx <command> [args]` | the project's `node_modules/.bin/<command>` (the nearest one from the working directory up), else the installed command; a command that is neither is an error naming what to install (`npm i -g <pkg>`), nothing is downloaded on the fly |

`pnpm run` (and so `npm run`, `npm test`, `npm start`) runs package scripts
through the kernel's `sh` (`host/pnpm-host.mjs` answers pnpm's `shell.spawn`), and
`pnpm exec` runs the project's commands;
install-time lifecycle scripts stay off (`ignore-scripts=true`). A script's own
`pre` and `post` scripts still run with it. To skip those too, use
`--ignore-scripts`, `pnpm_config_ignore_scripts=true` or `ignoreScripts: true`
in `pnpm-workspace.yaml`. The same variable in capitals is what this package
sets itself, so it doesn't skip them.

pnpm skips releases less than a day old (`minimumReleaseAge`): an unpinned
install takes the newest version that is older than that.

- **`@ai-ecoverse/*` packages:** a user that slicc-kernel 1.216.0 or later
  creates gets a new release right away, unless its home already has a
  `~/.config/pnpm/config.yaml`. Users who already had that file, and root, wait
  a day for these packages too. To end that, run this once as that user (it
  replaces a `minimumReleaseAgeExclude` list that is already set there):

  ```sh
  pnpm config set --location=global --json minimumReleaseAgeExclude '["@ai-ecoverse/*"]'
  ```

- **A fresh release of any other package:** pin it, and add an option:

  ```sh
  npm install pkg@x.y.z --config.minimum-release-age-strict=false
  ```

  Root doesn't need the option. For other users pnpm refuses the pinned version
  without it, because slicc-kernel writes `minimumReleaseAge` to their
  `~/.config/pnpm/config.yaml`, and pnpm is strict about a value that is set.

`npm help`, `npm i --help` and npx's not-installed message show that command.
After an unpinned `npm i -g <pkg>` that did not get the registry's latest, npm
prints it on stderr with that version filled in (read from pnpm's own metadata
cache, no extra request).

`npm -v` and `npx -v` print pnpm's version, with a one-line note on stderr
that this is pnpm. `npm install --no-save` is refused (pnpm has no
equivalent), as is `npm install -g` without a package name.
