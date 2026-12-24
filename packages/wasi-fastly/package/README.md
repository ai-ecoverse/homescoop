# @ai-ecoverse/wasi-fastly

The [Fastly CLI](https://www.fastly.com/documentation/reference/cli/) 18.0.0
as a WASI preview1 command for SLICC: `fastly`. On
`@ai-ecoverse/slicc-kernel` ≥ 1.187.0, `host/fastly-host.mjs` (loaded
through `slicc.commands.fastly.imports`) sends its HTTP requests through the
kernel's network and sets the modes of its config files.

`bin/fastly.wasm` is built by homescoop from Fastly's source (v18.0.0,
commit `5a3dca3`) with Go 1.27.5 (`GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0
-trimpath`) and upstream's release ldflags, then `wasm-opt -Oz`, so it is not
an upstream release. The patches:

- `patches/0001-wasip1-build.patch`: wasip1 files for the two modules that
  don't build for it (go-ps and otiai10/copy).
- `patches/0002-wasip1-slicc-host.patch`: HTTP through the host module
  (`http.DefaultTransport`, and go-fastly's client on wasip1), modes for the
  config directory, `config.toml` and `errors.log`, and a piped token for
  `fastly auth login`.
- `patches/0003-wasip1-unavailable-commands.patch`: the commands listed
  under *What does not work* stop with their reason. There is no update
  check and no build-data notice.
- `patches/0004-lazy-oidc-metadata.patch`: a command with an API token makes
  no request to `accounts.fastly.com` before its own. Upstream fetches the
  OpenID Connect metadata before every such command.
- `patches/0005-wasip1-sso-paste-redirect.patch`: SSO login by pasting the
  browser's redirect, and no SSO login inside another command (see *SSO*).

On slicc-kernel's Cloudflare kernel (`createCloudflareKernel`), fastly runs in
a Dynamic Worker, and the kernel calls the host module's
`createAsyncImports`, whose `fastly_host.call` is async, so JSPI suspends
fastly.wasm while a request is answered. A Dynamic Worker takes at most
64 MiB of code. fastly.wasm is about 51 MB, and `build.sh` fails a build
over 62 MiB.

Apache-2.0; see `LICENSE` and `THIRD-PARTY-NOTICES.md`.

## Moving from 17 to 18

Only the `fastly ai-runtime-control` commands change:

- **`key rotate` without `--expires-at` gives a key that never expires**, even
  if the old key had an expiry date. 17 refused to run without the option.
- `key list` and `session list` no longer have `--limit`. They always list
  everything.
- The tables of `session list`, `usage-metrics list` and `provider-connection
  list` have new columns. Check scripts that read columns by position.

## Authentication

Use an API token. Create one at
<https://manage.fastly.com/account/personal/tokens>, then do one of these:

- set `FASTLY_API_TOKEN` (in seven, from the vault). Every request carries
  it as `Fastly-Key`, and the embedder's transport sees that header, so it
  can put a real token in place of a placeholder;
- `fastly auth add <name> --api-token <token>`;
- `fastly auth login`, then paste the token. wasip1 can't turn off the
  terminal's echo, so the pasted token is shown as you type it. A piped
  token (`printf '%s\n' "$TOKEN" | fastly auth login`) works too.

A stored token goes into `~/.config/fastly/config.toml`
(`$XDG_CONFIG_HOME/fastly/config.toml` when that is set), in plain text,
mode 0600 in a 0700 directory, so other users of the kernel can't read it.
`errors.log` next to it records each failing command line, `--token`
included, and is 0600 too.

### SSO

`fastly auth login --sso --token <name>` (and `fastly sso`, `fastly profile
create --sso`) can't listen on `http://localhost:8080/callback`: that is the
sandbox's loopback, and the browser that finishes the login is yours. It
prints the authorization URL instead, opens nothing, and reads one line from
stdin: the address the browser was sent back to, or only its `code`. Open
the URL, sign in, and paste what the address bar shows after the redirect
(the page itself fails to load, which is expected):

```sh
fastly auth login --sso --token work    # prints the URL, waits for the paste
```

From a script, `printf '%s\n' "$REDIRECT" | fastly auth login --sso --token
work` works the same way, for instance with the URL read from a browser tab
that `playwright-cli` opened. Don't take the redirect from a tab list: it
redacts query values to `…`, and the CLI refuses a redacted code.

The rest is upstream's: the PKCE (Proof Key for Code Exchange) verifier stays
in the process, the JWT (JSON Web Token) is validated, `/login-enhanced`
returns the Fastly API token, and the token, the refresh token and their
expiry go into `config.toml`. Later commands renew the token with the
refresh token, so you sign in again only when it has expired.
`fastly auth login --sso` without a terminal needs the redirect on stdin;
there is no confirmation prompt on this build.

Only `fastly auth login --sso`, `fastly sso` and `fastly profile
create/update --sso` read a redirect from stdin. Upstream signs in again
inside any command whose stored SSO token can no longer be renewed (its
refresh token has expired or was rejected), and here that would read the
command's own stdin: in `producer | fastly service create ...` the
producer's first line. On this build that command stops instead, at a
terminal too, before it reads stdin or asks the token endpoint for anything,
and says what to run:

```text
ERROR: Your auth token has expired and needs re-authentication. The Fastly CLI for slicc does not sign in with SSO inside another command, because it would read the browser's redirect from that command's input.

Log in again with 'fastly auth login --sso --token work', then run the command again.
```

## What works

On slicc-kernel, with the host module:

- `fastly version`, `fastly --help` and the help of every command;
- the commands that call the Fastly API: `service` (with its backends, VCL
  and versions), `domain`, `dns`, `tls-*`, `kv-store`, `config-store`,
  `secret-store`, `stats`, `whoami`, `auth` and the rest. Requests go to `https://api.fastly.com` through the
  kernel's network;
- `fastly log-tail`, which prints each batch as it arrives;
- `fastly vcl check` and `fastly vcl run`: they send the VCL to Fastly's
  Fiddle sandbox (`https://fiddle.fastly.dev`), which needs no API token,
  and none is sent there. `~/.config/fastly/vcl-sandbox.json` keeps the
  sandbox's id and cache bucket, so the next run updates the same sandbox.
  The cert covers both against a stand-in for the sandbox;
- `--json` output, and prompts answered from stdin (`-y`, `-i` or a pipe).

## What does not work

- In a runtime without the host module, API calls fail with
  `this runtime cannot open network connections for fastly (it needs slicc-kernel with @ai-ecoverse/wasi-fastly's host module)`.
  `fastly version` and `--help` still run.
- Building Compute packages: `fastly compute build`, `compute publish` and
  `compute hash-files` without `--package` run the project's language
  toolchain and wasm-tools, which are native programs. Build where the
  toolchain is installed, then deploy here with
  `fastly compute deploy --package pkg/<name>.tar.gz`.
- `fastly compute serve` (Viceroy, a native program, on a local port),
  `compute init` (git and the starter kit's scripts) and
  `compute install-tools` (it downloads Viceroy).
- `fastly vcl serve`: it publishes the VCL to a Fiddle sandbox and then
  serves it on a local port, which a slicc command can't open. Use
  `fastly vcl check` here, and `vcl serve` where it can listen.
- `fastly update` and `fastly install`: they replace the binary. Install
  another version of this package instead.
- Opening a browser: SSO prints its URL for you to open.
- A hidden prompt for the token: there are no terminal ioctls on wasip1.
