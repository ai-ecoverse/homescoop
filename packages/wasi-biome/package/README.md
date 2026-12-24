# @ai-ecoverse/wasi-biome

[Biome](https://biomejs.dev) 2.6, the formatter and linter, as a WASI preview1
command for SLICC: `biome`.

```sh
biome check .
biome format --write .
biome lint src
```

`bin/biome.wasm` is Biome's CLI (`biome_cli`) built by homescoop from
biomejs/biome 2.6.11 for `wasm32-wasip1-threads`, with the toolchain Biome
pins. `@biomejs/wasm-web` is a library for a JavaScript host, not a CLI, and
Biome publishes no WASI build.

What differs from native Biome (`0001-wasi-cli.patch` in the recipe):

- There is no Biome daemon or language server: they need sockets and child
  processes. `start`, `lsp-proxy` and `--use-server` refuse with a message.
- `--watch` needs file system events and refuses with a message.
- `biome upgrade` is not available; upgrade the package instead.
- The cache directory is `$TMPDIR` or `/tmp` (WASI has no temp dir).

Biome works in the process's working directory, so relative paths and
`extends` (shared configs such as `@ai-ecoverse/slicc-shared-web/biome`
from the project's `node_modules`) resolve from it. `PWD` names it only
when it is that directory; a stale one, as Node's `spawn` with `cwd`
leaves it, is ignored. Biome also reads a `/biome.json`, as in any parent
folder, and skips one you may not read without a message.

Certified: `check`, `ci`, `format` (files and stdin) and `lint`, including
type-aware rules across files, `.gitignore`, and configuration errors.

Since 2.6.3 Biome prints the command summary to stderr, not stdout.

2.6.4-1 and earlier take `PWD` as it is: run with a `cwd` but a stale
`PWD` (Node's `spawnSync('biome', …, { cwd })`), they look for files in
`PWD` ("No files were processed in the specified paths"). 2.6.4-2 fixes it.

2.5.15-1 hangs on `--watch` and `__run_server` (Ctrl-C recovers it);
2.5.15-2 refuses them with a message.

## npm's @biomejs/biome and biome-jsh

A project's `node_modules/.bin/biome` is npm's JavaScript launcher
(`@biomejs/biome`). Under SLICC's `node` it sees `process.platform` linux and
`arch` x64 and resolves `@biomejs/cli-linux-x64/biome`, Biome's native ELF.
With pnpm that optional package isn't installed (`Cannot find module
'@biomejs/cli-linux-x64/biome'`); where it is, spawning the ELF fails with
`Exec format error`. So `npm run lint` and `npx biome` fail although the
`biome` command works.

The launcher takes `BIOME_BINARY` before anything else. Point it at this
package's command, as an absolute path outside `node_modules/.bin`:

```sh
export BIOME_BINARY=/usr/bin/biome   # or $(command -v biome) outside node_modules/.bin
npx biome ci .
npm run lint
```

`@ai-ecoverse/biome-jsh` runs `node_modules/.bin/biome` (or `$BIOME_BIN`), so
`BIOME_BINARY` reaches it through the environment; `BIOME_BIN=/usr/bin/biome`
makes it spawn the command directly.

Set it only in SLICC. On a real host or CI runner the native binary is the
right one, and `BIOME_BINARY` would hide it. Guard it, for instance in
`~/.profile`:

```sh
[ "$(uname -m)" = wasm32 ] && export BIOME_BINARY=/usr/bin/biome
```

`cert/npm-launcher.mjs` certifies the launcher (2.6.11's, verbatim): without
`BIOME_BINARY` it fails, with it `--version` names this Biome and `ci` exits 0
on a clean project and 1 on an unformatted file. biome-jsh is not certified here.

MIT OR Apache-2.0; see `LICENSE`.
