# Negative proof (wasi-ntfy)

**Date:** 2026-10-18. Kernel `@ai-ecoverse/slicc-kernel@1.125.4`, users
enforce, specs from this PR. Pinned source
`binwiederhier/ntfy@9d0b6d933d6a6ddc5265bfecadaec1fb1538d89b` (v2.32.0),
Go 1.27.1.

There is no earlier `@ai-ecoverse/wasi-ntfy` release (only the 0.0.0
placeholder that holds the name), so the negatives are builds without the
patches.

## Without either patch: no build

`GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 go build -trimpath -buildvcs=false
-tags noserver .` exits 1 and writes no `ntfy.wasm`. These are the errors
`0001-wasip1-slicc-host.patch` removes:

```text
# heckel.io/ntfy/v2/cmd
cmd/publish.go:87:5: undefined: clientCommandDescriptionSuffix
cmd/publish.go:301:6: undefined: processExists
cmd/publish.go:306:6: undefined: processExists
cmd/subscribe.go:82:5: undefined: clientCommandDescriptionSuffix
cmd/subscribe.go:260:92: undefined: scriptExt
cmd/subscribe.go:262:11: undefined: scriptHeader
cmd/subscribe.go:268:22: undefined: scriptLauncher
exit 1
```

## Without `0002-gateway-contract.patch`

The build used only `0001-wasip1-slicc-host.patch`, with the recipe's flags
(`ntfy.wasm` sha256
`825f44efddb9e9cf87198938ed3ed393925bd98975b0dfa0504f649e0c5e4eb0`). It was
packed into this package's tarball in place of the real `bin/ntfy.wasm` and
run through `node scripts/browser-cert/run.mjs --package wasi-ntfy --tarball
<that tgz>`, giving `cert-run: FAIL wasi-ntfy fail`. `checklist.mjs` and
`z-missing-host.mjs` pass, because they cover the first patch. Every spec
that maps to the second patch fails:

- `auth.mjs`: `ntfy sub` with a forged token doesn't stop. Upstream retries
  the 401 every 10 s until coreutils `timeout 90` ends it: `124 !== 1`, with
  nine `WARN ntfy.test/alerts Connection failed: {"code":40101,…}` lines,
  10 s apart.
- `ratelimit.mjs`: the publish answered 429 `retry-after: 3` isn't sent
  again. Upstream exits 1 with
  `{"code":42901,"http":429,"error":"limit reached: too many requests"}`
  (`1 !== 0`).
- `reconnect.mjs`: after each drop, upstream resubscribes with its original
  `since=all`, so the command runs for `m2` twice:

  ```text
  + 'm1 one\nm2 two\nm2 two\nm3 three\nm4 four\n'
  - 'm1 one\nm2 two\nm3 three\nm4 four\n'
  ```

  Without `--since`, upstream's reconnect asks for nothing it missed, so the
  messages published during the gap are lost.
- `size.mjs`: a 1 MiB + 1 byte stdin message is cut to 1 MiB without a word
  and published. The exit is 0, where the patched client refuses it
  (`actual: 0, expected: 0, operator: 'notStrictEqual'`).

## Without the yield in `slicchost` (part of 0001)

`test/e2e/ntfy.test.mjs` sends a message's next line only after that
message's command has acked with a nested `ntfy pub`. With the
`runtime.Gosched()` before each blocking `http.read` removed, the server
sees `GET /live/json` and never sees the ack. wasip1 Go runs one thread, and
the subscribe goroutine blocks in the host call before the main goroutine
can run the command, so the test hangs until it times out. With the yield,
the acks for `m1` and `m2` arrive about 100 ms apart, while the stream is
still open.

## The `--file` retry (Codex review of #1195)

`ratelimit.mjs` sends a `--file` upload that is answered 429 with
`retry-after: 2`. The first #1195 build (`ntfy.wasm` sha256 `3a8de95d…`)
passed the open file itself as the request body, and the first request closed
it, so the retry failed with `seek /home/cone/report.txt: file already
closed` and the spec failed. The current 0002 wraps a closable body for each
request. The upload is then sent again whole, and the spec passes.

## 2.32.0-2 against 2.32.0-1

2.32.0-2 changes only `README.md` and `package.json`. Every other file in
the tarball, `bin/ntfy.wasm` included (sha256 `16e635a0…`), is byte-identical
to the published 2.32.0-1. The new rows from #1196 (`options.mjs`,
`command-env.mjs`) are coverage of those same bytes, so they pass on
2.32.0-1 too. What the revision adds is the README's note that the command
runs with the user's privileges and that message fields are untrusted.
`readme.mjs` checks it: with the published `@ai-ecoverse/wasi-ntfy@2.32.0-1`
tarball (2026-10-19), `cert-run: FAIL` (`The input did not match the
regular expression /The command runs as the user who started \`ntfy sub\`,
with that user's\nprivileges/`). The 2.32.0-2 tarball passes all 9 specs.

## 2.32.0-3 against 2.32.0-2

2.32.0-3 changes only `README.md` and `package.json`, as 2.32.0-2 did; the
build is the same, so `bin/ntfy.wasm` is the published 2.32.0-2's (sha256
`16e635a0…`). The README's seven usage now starts with `slicc ntfy setup`
and `slicc ntfy hook add`, says that seven's vault doesn't fill a
placeholder for `ntfy.sliccy.ai`, names `@reboot ntfy sub --from-config`,
says that `default-token` goes to other servers too, and gives several
topics as a URL (`https://ntfy.sliccy.ai/a,b`): the gateway-contract row
said `a,b`, which ntfy refuses as a topic name, and a `client.yml` entry
with it ends `--from-config`. `other-server.mjs` and `topics.mjs` pin those
two claims on these bytes, so they pass on 2.32.0-2 as well.
`readme.mjs` checks the text: run with Node's `assert/strict` against the
README of the published `@ai-ecoverse/wasi-ntfy@2.32.0-2` tarball
(2026-12-19), it fails with `The input did not match the regular expression
/On seven, \`slicc ntfy setup\` gives \`ntfy\` its token/`; against this
README it passes.

## 2.32.0-4 against 2.32.0-3: default credentials only to `default-host`

2.32.0-4 adds `0003-default-credentials-host.patch`. Built by
`scripts/host-run.sh wasi-ntfy` (Go 1.27.1, macOS arm64, 2026-12-19),
`bin/ntfy.wasm` is sha256
`9a205a5e6ec3db91f69b9905bc6ed90184d965d78d48ffe2c7a01f5d956a7a36`. The same
build with only 0001 and 0002 gives `16e635a0…`, the `bin/ntfy.wasm` of
2.32.0-2 and 2.32.0-3, so a local build matches CI's. Two builds in
different directories gave the same `package.tgz`.

`cert/lib/hosts.mjs` holds 23 cases. `default-host.mjs` runs them in the
browser cert, and `test/e2e/default-host.test.mjs` runs them on the Node
entry with a transport that records each request as `ctx.serve` does. With
the published 2.32.0-2 (`npm pack @ai-ecoverse/wasi-ntfy@2.32.0-2`, tarball
sha256 `12267d14…`, the same `ntfy.wasm` as 2.32.0-3) in place of
`package/`, `node --test
e2e/default-host.test.mjs` passes 11 cases and fails 12. The 11 are what has
to keep working: the default host by topic, in capitals with a trailing dot
and with `:443`; `--token`, `NTFY_TOKEN` and `NTFY_USER` to another host;
`default-user` on the default host; `sub --poll` on the default host, and
with `--token` or `NTFY_TOKEN` to another host; a streaming `sub` on the
default host. Each of the 12 sends a credential where none may go:

- `pub` to `https://other.test`, `https://ntfy.test:8443`, `http://ntfy.test`
  and `https://ntfy.test.evil.test`, and `pub --wait-cmd` to
  `https://other.test`: `Bearer tk_certhome0gatewaydefault00000`, where `''`
  was expected.
- `pub` to `https://ntfy.test@evil.test/alerts`: the same token. The patched
  client sends only the URL's own user part (`Basic bnRmeS50ZXN0Og==`, that
  is `ntfy.test:`), as Go does for a URL with a user and no Authorization.
- `pub` with `default-user` to another host: `Basic cGhpbDpzM2NyZXQ=`
  (`phil:s3cret`).
- `pub alerts` with a `default-token` and no `default-host`: the token goes
  to `https://ntfy.sh/alerts`.
- `sub --poll` and a streaming `sub` to `https://other.test`: the token.
- `sub --from-config --poll https://fourth.test/cli`: the entry
  `https://third.test/logs`, which has no token of its own, gets the default
  token, and `https://fourth.test/cli` gets the entry before it's
  `Basic cGhpbDpzM2NyZXQ=`.
- `sub --from-config`, streaming: `https://third.test/logs` gets the default
  token.

Built with 0003 but without its `doPoll` hunk (`ntfy.wasm` sha256
`b5103ca1…`), only the `--from-config --poll` case fails:
`https://third.test/logs` gets the earlier entry's
`Bearer tk_certhome0entryowntoken000000`, and `https://fourth.test/cli`
gets `Basic cGhpbDpzM2NyZXQ=`.

`other-server.mjs` (2.32.0-3) pinned upstream's behaviour: its first step
expected the `default-token` at `https://other.test`. It now expects no
Authorization there, the same request as the `pub, another host` case, which
2.32.0-3's bytes fail as shown above.

`readme.mjs`'s four new checks, run with Node's `assert/strict` against
2.32.0-3's README (#2656), all fail. The first is `The input was expected to
not match the regular expression /to that server too/`, for its sentence
that `ntfy` sends the gateway's `default-token` to other servers too. The
other three are `The input did not match the regular expression`, starting
with
``/`ntfy` sends `default-token` \(or `default-user` and `default-password`\) only\s+to the server in `default-host`: the same scheme, host and port\./``.

## 2.32.0-5 against 2.32.0-4: the ntfy token is sealed

2.32.0-5 changes only `README.md` and `package.json`, as 2.32.0-3 did; the
build is the same, so `bin/ntfy.wasm` is the published 2.32.0-4's (sha256
`9a205a5e…`). Since slicc-bios v3.15.0, the token for `ntfy.sliccy.ai` is
sealed in seven's vault, so the README's seven usage no longer says that
the vault doesn't fill a placeholder sent there, and no longer says that
`slicc` writes the user's `tk_` token as `default-token`. It says that
SLICC seals the user's gateway token in the vault, that `slicc ntfy setup`
writes a sealed `fnox_proxy_…` placeholder as `default-token` (the
`client.yml` example shows `default-token: fnox_proxy_…`), that root adds
the vault policy setup prints, and that `ntfy`'s requests are refused and
`ntfy sub` keeps retrying while the vault is locked or that policy is
missing. `readme.mjs` checks this text, and that no sentence in Seven
usage says something writes a `tk_` token. Run with Node's `assert/strict`
against the README of the published
`@ai-ecoverse/wasi-ntfy@2.32.0-4` tarball (sha256 `8431429f…`, 2026-12-22),
it fails with `The input was expected to not match the regular expression
/the vault doesn't fill a\s+placeholder sent there/`; against this README it
passes.

## 2.38.4-1 against 2.32.0-6

ntfy's `client/` directory is byte for byte the same in v2.32.0 and v2.38.4,
and so are `cmd/publish.go` and `cmd/subscribe.go`, so the three patches apply
unchanged and no behaviour of `ntfy pub` or `ntfy sub` moves. The only row that
2.32.0-6 fails is the version in `checklist.mjs`, which CI checks through
`cert/meta.json`'s `negatives`.
