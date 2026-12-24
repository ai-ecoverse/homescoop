# @ai-ecoverse/wasi-gh

[GitHub CLI](https://cli.github.com) 2.108.0 as a WASI preview1 command for
SLICC: `gh`. On `@ai-ecoverse/slicc-kernel` ≥ 1.30.0, `host/gh-host.mjs`
(loaded through `slicc.commands.gh.imports`) sends its HTTP requests and
starts the commands it runs. The `gh` command sets `"preopenRoot": true`, so
the kernel preopens `/` and gh can walk up from a repository to find `.git`.

`bin/gh.wasm` is built by homescoop from gh's source (v2.108.0, commit
`2f28d66`) with Go 1.27.5 (`GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 -trimpath`),
`patches/0001-wasip1-slicc-host.patch`,
`patches/0002-wasip1-gh-browser.patch`,
`patches/0003-wasip1-slim-for-dynamic-workers.patch`,
`patches/0004-wasip1-http-timeouts.patch` and
`patches/0005-wasip1-run-extensions.patch`, then `wasm-opt -Oz`,
so it is not an upstream gh release. The patches stub terminals
for wasip1, take file locks through slicc-kernel, copy text through `pbcopy` or `xclip` when one of those is
on `PATH`, route `http.DefaultTransport` (what go-gh uses) and commands
started through gh's `internal/run` helper to the host module, and leave out
the commands listed below.

On slicc-kernel's Cloudflare kernel (`createCloudflareKernel`), gh runs in a
Dynamic Worker, and the kernel calls the host module's `createAsyncImports`,
whose `gh_host.call` is async, so JSPI suspends gh.wasm while a request is
answered. That needs slicc-kernel ≥ 1.187.0, which loads imports modules
in Dynamic Workers.
A Dynamic Worker takes at most 64 MiB of code; gh.wasm is about 50 MB, and
`build.sh` fails a build over 62 MiB. HTTP still goes through the kernel's
network, so the embedder's transport sees every request (and the
`Authorization: token …` that `GH_TOKEN` gives), and can put a real token in
place of a placeholder.

In seven, use `GH_TOKEN` from the vault. `gh auth login` stores a
plain-text token under `GH_CONFIG_DIR`, which is not how seven keeps
secrets. That login expires, and gh renews it by itself; `--no-expiring`
stores a lasting token instead. `gh auth logout` also revokes the token at
GitHub, unless you pass `--no-revoke`. Outside seven, authenticate with `GH_TOKEN` or `GITHUB_TOKEN`,
or with that token file. The keyring is not available on wasip1.

Commands that run `git`
need [`@ai-ecoverse/wasm-git`](https://www.npmjs.com/package/@ai-ecoverse/wasm-git)
installed in the same kernel.

MIT; see `LICENSE` and `THIRD-PARTY-NOTICES.md`.

## What works

On slicc-kernel, with the host module:

- `gh version` and `gh --version`
- `gh help` and the help text of a subcommand
- `gh api`, including an absolute `http:` or `https:` URL. Requests go through
  the kernel's network (`net-request`), so `https://api.github.com` works when
  the kernel has a network transport and `GH_TOKEN` is set
- `GH_BROWSER` (or `BROWSER`). `gh auth login --web` runs that command with
  the device URL, including when stdin is a pipe (`yes | gh auth login -w`).
  `@ai-ecoverse/slicc-cdp`'s `playwright-cli open` is the command that opens
  a tab when the kernel has a CDP host on port 9222
- copying and pasting text when `pbcopy`/`pbpaste`, `xclip`, `xsel`, or
  `wl-copy`/`wl-paste` is on `PATH`. `gh auth login -c` runs the first of
  `pbcopy`, `xclip -in -selection clipboard`, `xsel --input --clipboard`,
  and `wl-copy` that exists. A missing command is skipped. A non-zero exit
  is clipboard unavailable, and login still prints the one-time code.
  Paste uses `pbpaste`, `xclip -out -selection clipboard`,
  `xsel --output --clipboard`, or `wl-paste --no-newline`. The copy is text
- local git operations gh performs itself (`git rev-parse`, reading remotes)
  when `git` is `@ai-ecoverse/wasm-git`. The process stdin is inherited by
  that git, so an interactive shell is not read to EOF before git starts
- script extensions: `gh extension install`, `list` and `upgrade`, and running
  them. An extension gets gh's environment without `GH_TOKEN`, `GITHUB_TOKEN`,
  `GH_ENTERPRISE_TOKEN` and `GITHUB_ENTERPRISE_TOKEN`

## What does not work

- In a runtime without this host module, HTTP and commands fail with
  `this runtime cannot start commands or open network connections for gh (it needs slicc-kernel with @ai-ecoverse/wasi-gh's host module)`.
- Interactive prompts, the bubbletea and tcell screens, and a pager.
  wasip1 has no terminal ioctls here. `gh auth login -w -p https` skips
  those prompts. Without a clipboard command on `PATH`, `-c` prints the
  one-time code after the copy fails.
- The OS keyring. A successful `gh auth login` stores the token in plain
  text under `GH_CONFIG_DIR`. Pass `GH_TOKEN` to skip login.
- SSH, and extensions that are native binaries.
- Not in this build (`patches/0003`): `gh attestation`, `gh release verify`
  and `verify-asset`, `gh codespace`, `gh copilot`, `gh preview` and
  `gh send-telemetry`. They need sigstore and TUF, SSH and gRPC, or a
  native binary, and without them gh.wasm is 49 MB (after `wasm-opt -Oz`),
  small enough for a Cloudflare Dynamic Worker.
- A git credential helper that has to start `gh` again from inside
  `@ai-ecoverse/wasm-git`. Cloning a private repository over HTTPS needs git's
  own credentials, or a public URL.
- Telemetry. gh tries to spawn itself to send it and ignores the failure.
