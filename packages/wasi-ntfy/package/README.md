# @ai-ecoverse/wasi-ntfy

The [ntfy](https://ntfy.sh) 2.32.0 client as a WASI preview1 command for
SLICC: `ntfy`, with `ntfy publish` (`pub`) and `ntfy subscribe` (`sub`). It is
seven's replacement for six's webhooks. A webhook, a phone or another agent
publishes to a topic, and `ntfy sub <topic> '<command>'` runs the command in
seven for each message. The connection is outbound only, because a tab can't
listen. It works against [ntfy.sh](https://ntfy.sh), any ntfy server, and the
ntfy gateway at `https://ntfy.sliccy.ai` (ai-ecoverse/sliccy-ai, "The ntfy
gateway").

On `@ai-ecoverse/slicc-kernel` ≥ 1.125.4, `host/ntfy-host.mjs` (loaded through
`slicc.commands.ntfy.imports`) sends ntfy's HTTP requests through the kernel's
network (`net-request`, `net-read`) and starts the commands `ntfy sub` runs.

`bin/ntfy.wasm` is built by homescoop from ntfy's source (tag v2.32.0, commit
`9d0b6d9`). It uses Go 1.27.1 with `GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0
-trimpath -tags noserver`, which is upstream's `make cli-client` build: the
client only, with no server, no SQLite and no web app. Three patches are
applied (see [Patches](#patches)), so this isn't an upstream ntfy release.
The build is reproducible.

## Seven usage

On seven, `slicc ntfy setup` gives `ntfy` its token for the gateway
(`@ai-ecoverse/wasi-slicc` 1.96.0 or later; slicc-cli's
[Webhooks with ntfy](https://github.com/ai-ecoverse/slicc-cli#webhooks-with-ntfy)).
SLICC gets the calling kernel user its own `tk_` token (`subscribe`,
`publish` and `hooks`), and `slicc` writes `default-host`
(`https://ntfy.sliccy.ai`) and `default-token` into
`~/.config/ntfy/client.yml` (`$XDG_CONFIG_HOME/ntfy/client.yml` when that
is set) with mode 0600. The file's other settings stay as they are. It never
prints the token, and `--rotate` replaces it; hooks keep working.
`slicc ntfy hook add <name>` makes a webhook URL and prints only the URL.
The hook's messages arrive on the topic `<name>` (or `--topic`). With
`--secret` or `--secret-file`, the gateway checks the sender's GitHub,
Stripe, Standard Webhooks, Slack or GitLab signature, and the hook's
messages have `"verified": true` in `NTFY_RAW`. `slicc ntfy hook list` and
`slicc ntfy hook rm <name>` manage the hooks. `slicc` asks SLICC through the
kernel's link facade, which only root and `sudo` members may use.

```sh
slicc ntfy setup
echo "$secret" | slicc ntfy hook add github --secret-file -   # give the URL to GitHub
```

Don't keep a token for `ntfy.sliccy.ai` in seven's vault. The gateway is a
protected origin in slicc-browsers' catalog, so the vault doesn't fill a
placeholder sent there, and a vault token passed as `NTFY_TOKEN` or
`--token` doesn't work. Use the `client.yml` token from `slicc ntfy setup`.

After setup, `ntfy` needs no URL or token. Subscribe, and turn every message
into a `webhook` lick for the cone (the lick needs
`~/.slicc/webhooks/<source>.json`):

```sh
mkdir -p ~/.slicc/webhooks
echo '{"target":"cone","message":"GitHub event"}' > ~/.slicc/webhooks/github.json
ntfy sub github 'agent send cone --lick=webhook --source github "$NTFY_RAW"'
```

Publish:

```sh
ntfy pub --title 'Build' alerts 'deploy finished'
echo 'from stdin' | ntfy pub alerts
```

Poll once and exit, instead of streaming:

```sh
ntfy sub --poll --since 10m github
```

To keep a subscriber running across reloads, add its topic and command to
`client.yml` under `subscribe:` (setup wrote `default-host` and
`default-token`):

```yaml
default-host: https://ntfy.sliccy.ai
default-token: tk_…
subscribe:
  - topic: github
    command: 'agent send cone --lick=webhook --source github "$NTFY_RAW"'
```

Then start `ntfy sub --from-config` from the kernel's crontab with
`@reboot`, which runs it each time seven boots:

```sh
(crontab -l 2>/dev/null; echo '@reboot ntfy sub --from-config') | crontab -
```

With `--from-config`, an auth error on any one subscription ends the
command, and so does a topic ntfy refuses. Each entry is a stream of its
own, and the gateway takes 8 per token; for several topics in one stream,
give the entry a URL (`topic: https://ntfy.sliccy.ai/github,alerts`), not a
bare `github,alerts`.

The command runs as `sh -c '<command>'`, once per message, in order, one at a
time. Its stdin, stdout and stderr are ntfy's own. It gets ntfy's own
environment plus `NTFY_ID`, `NTFY_TIME`, `NTFY_TOPIC`, `NTFY_MESSAGE`,
`NTFY_TITLE`, `NTFY_PRIORITY`, `NTFY_TAGS` and `NTFY_RAW`, with upstream's
short aliases (`$m`, `$t`, `$raw`, …). `NTFY_RAW` is the message's JSON line
as the server sent it, so the fields the gateway adds (`headers`, `verified`,
`hook`, `attachment.url` for bodies it stores as attachments) reach the
command. `NTFY_TITLE`, `NTFY_MESSAGE`, `NTFY_TAGS`, `NTFY_PRIORITY` and
`NTFY_TOPIC` are also flags of `ntfy pub`, so a command that publishes again
should `unset ${!NTFY_*}` first. Otherwise its `ntfy pub` takes the incoming
message's topic and fields.

The command runs as the user who started `ntfy sub`, with that user's
privileges, files and environment. Treat everything in a message (`NTFY_*`)
as untrusted input: anyone who can publish to the topic, or post to a hook
URL of it, chooses those values. They arrive as data in the environment, so a
message's `$(…)` or backticks are not run unless the command itself `eval`s
them. Quote them (`"$NTFY_MESSAGE"`), and never paste them into a shell
command line. `--token` is not passed to the command's environment;
`NTFY_TOKEN` is, if you set it in ntfy's own.

A phone's ntfy app, another device or another program gets its own `tk_`
token from the gateway's owner, who mints one per consumer (`scopes`:
`subscribe`, `publish`, `hooks`; optional `topics`). For another ntfy
server, such as ntfy.sh, pass that server's token as `NTFY_TOKEN` or
`--token`, with the server in the topic's URL
(`ntfy sub https://ntfy.sh/<topic> '<command>'`). Prefer `NTFY_TOKEN` or
`--token` over `?auth=`, which puts the token in URLs.

`ntfy` sends `default-token` (or `default-user` and `default-password`) only
to the server in `default-host`: the same scheme, host and port. The host's
case and a trailing dot don't matter, and no port means 443 for `https` (80
for `http`). After `slicc ntfy setup`, `ntfy pub https://ntfy.sh/x hi` sends
no token, and neither does a request to `https://ntfy.sliccy.ai:8443`,
`http://ntfy.sliccy.ai` or `https://ntfy.sliccy.ai.example.com`. Credentials
you give with `--token`, `NTFY_TOKEN`, `--user` or `NTFY_USER`, or in a
`subscribe:` entry's own `token`, or `user` and `password`, go to whatever
server the command names. Without `default-host` in `client.yml`, the
defaults are sent nowhere. Upstream sends them to every server (patched).

## The gateway's contract

| The gateway | What the client does |
| --- | --- |
| `tk_` tokens are scoped. A subscribe-only token's publish gets 403; no token or a forged one gets 401. | `ntfy pub` prints the server's error and exits 1 (upstream). `ntfy sub` exits 1 on 401 or 403 instead of retrying every 10 s (patched). A `default-token` in `client.yml` is sent only to `default-host`, so the gateway's token never reaches another server (patched). |
| 429 with `retry-after: 60` past 10 claims a minute per IP, or 300 messages or deliveries a minute per home. | `ntfy sub` waits for the longer of `Retry-After` and its usual 10 s before it reconnects. `ntfy pub` waits `Retry-After` and sends the message (or the `--file` upload) again, at most twice. It fails at once, naming the wait, when the wait is over 5 minutes or the body can't be sent again (`--file -`) (patched). |
| At most 8 open streams per token. A subscriber more than 1 MiB behind is dropped. | After any drop, `ntfy sub` reconnects after 10 s with `since=<last message id>` and skips a repeat of that message, so nothing is lost or run twice. Before the first message it resumes from the time of the stream's `open` event (patched). A ninth stream is refused by the gateway. One stream can carry several topics, given as a URL: `ntfy sub https://ntfy.sliccy.ai/a,b '<command>'`, or `topic: https://ntfy.sliccy.ai/a,b` in `client.yml`. ntfy refuses a bare `a,b` (`invalid topic name`), and in a `client.yml` entry that ends `--from-config` for every entry. Each `--from-config` entry is a stream of its own. |
| A JSON publish (`POST /`) is capped at 1 MiB. | The CLI never sends a JSON publish; it posts the message to `/<topic>`. A message over 1 MiB, from arguments, `--message` or stdin, is refused before any request (`message is over the 1 MiB limit (1048576 bytes); send it as an attachment with --file instead`). Upstream cut stdin at 1 MiB without a word (patched). `--file` uploads aren't capped by the client; the gateway takes bodies up to 25 MiB. |
| Message lines stay under 60 KiB; larger bodies become `attachment`s. | Lines up to 4 MiB are read (upstream: 64 KiB) (patched). |
| Revoking a token answers `{ revoked, hooks }` and ends its streams. | That's the owner's API, not the CLI's. A `ntfy sub` on the revoked token reconnects, gets 401 and exits 1. |

## Patches

- `0001-wasip1-slicc-host.patch`: the wasip1 build files upstream lacks
  (`cmd/*_unix.go` and `client/config_unix.go` exclude wasip1), and
  `slicchost`, which talks to `host/ntfy-host.mjs` through the `ntfy_host`
  imports. `http.DefaultTransport` sends requests there and reads each
  response chunk as it arrives. Before each blocking read it yields to the
  other goroutines, so a message's command runs as soon as its line arrives,
  not when the next one does (wasip1 Go has one thread, and a host call
  blocks all of it). The `ntfy sub` command and `pub --wait-cmd` run through
  the host's spawn. `--wait-pid` fails with a clear error.
- `0002-gateway-contract.patch`: resuming with `since=`, `Retry-After`, auth
  errors ending `ntfy sub`, the 1 MiB refusal and the longer line limit
  described above. Upstream's own reconnect waits 10 s and resubscribes with
  the original options ("may lose messages").
- `0003-default-credentials-host.patch`: `default-token`, `default-user` and
  `default-password` go only to `default-host`, as described above, and
  nowhere when `client.yml` has no `default-host` (upstream then sent them to
  `https://ntfy.sh`). Each `--from-config --poll` entry also gets its own
  options: upstream added every entry's credentials to one shared list, so a
  later entry without its own, and the topic on the command line, sent an
  earlier entry's token or password to their servers.

## What does not work

- In a runtime without this host module, every request fails with
  `this runtime cannot start commands or open network connections for ntfy (it needs slicc-kernel with @ai-ecoverse/wasi-ntfy's host module)`.
- `ntfy serve` and the server's admin commands (`user`, `access`, `token`,
  `tier`, `webpush`): this is the client build.
- Desktop notifications. `ntfy sub` without a command prints each message's
  JSON line, as upstream does on Linux.
- `ntfy pub --wait-pid`: there's no process table to watch.
- A password prompt (`--user name` without `:password`) needs a terminal.
  Pass `--user name:password` or a token.

## Licence

ntfy is dual-licensed, Apache-2.0 or GPL-2.0-only, at your choice. This
package is distributed under both, like upstream (`LICENSE`, `LICENSE.GPLv2`).
Homescoop's patches are under the same terms. `THIRD-PARTY-NOTICES.md` lists
the Go runtime and every module `ntfy.wasm` links, with their licences.
