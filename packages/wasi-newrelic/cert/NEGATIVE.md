# Negative proof (wasi-newrelic)

## 0.117.1-1: the version and User-Agent from recipe.yaml

**Date:** 2026-12-01

`checklist.mjs` and `test/e2e/newrelic.test.mjs` now take the expected
`newrelic version` line and the NerdGraph User-Agent from `recipe.yaml`
(`cert/lib/version.mjs`: `newrelic version <version>\n` and
`newrelic-cli/<version> (https://github.com/newrelic/newrelic-cli)`, both
compared with `assert.equal`), so a Renovate bump needs no spec edit.
`newrelic version` names no commit, so the specs check none. The rest of
the API-key rows is unchanged: one POST to
`https://api.newrelic.com/graphql`, the key as `Api-Key`, the query, and
no other request.

Upstream v0.117.0..v0.117.1 (05ba094..68884ea) changes only
`CHANGELOG.md` and the Scoop manifest `newrelic-cli.json`: no Go code,
`go.mod` or `go.sum`. So there is no new command, network or file access,
or credential path, and 0003 needs no new refusal.

CI's 0.117.1-1 build of Renovate's head (run 46612409324,
`host-wasi-newrelic-pr2279` package.tgz sha256
`b694b2c9ec136650a560162c7913deaf649787635fe198e7199ecca243a207e5`,
newrelic.wasm sha256
`8f7c547d8725632339f46574f50e936ce34ef6a4972736fe147060d34624d109`)
fails main's hard-coded 0.117.0 rows, in the cert and in the e2e test:

```text
browser-cert: FAIL packages/wasi-newrelic/cert/checklist.mjs
+ 'newrelic version 0.117.1\n'
- 'newrelic version 0.117.0\n'
✖ newrelic version and --help run without the network
✖ NEW_RELIC_API_KEY reaches api.newrelic.com/graphql as Api-Key, in one request (sync host)
  + 'newrelic-cli/0.117.1 (https://github.com/newrelic/newrelic-cli)'
  - 'newrelic-cli/0.117.0 (https://github.com/newrelic/newrelic-cli)'
✖ NEW_RELIC_API_KEY reaches api.newrelic.com/graphql as Api-Key, in one request (async host)
```

Run locally with `test/e2e/newrelic.test.mjs` as changed here (Node entry,
slicc-kernel 1.191.4), that build passes all 9 tests. The previously
published `@ai-ecoverse/wasi-newrelic@0.117.0-1` (newrelic.wasm sha256
`29cb5c1ad4bed048e904c00d36bc98cd3c9066ba14cd8541627422095fc24814`)
fails 3 of the 9, the same rows `checklist.mjs` checks:

```text
✖ newrelic version and --help run without the network
  + 'newrelic version 0.117.0\n'
  - 'newrelic version 0.117.1\n'
✖ NEW_RELIC_API_KEY reaches api.newrelic.com/graphql as Api-Key, in one request (sync host)
  + 'newrelic-cli/0.117.0 (https://github.com/newrelic/newrelic-cli)'
  - 'newrelic-cli/0.117.1 (https://github.com/newrelic/newrelic-cli)'
✖ NEW_RELIC_API_KEY reaches api.newrelic.com/graphql as Api-Key, in one request (async host)
```

With `recipe.yaml` set to `0.117.10`, the 0.117.1 build fails the same 3
(`- 'newrelic version 0.117.10\n'`), so there is no prefix match.

`scripts/test/wasi-newrelic-cert-version.test.mjs` fails 3 of its 12 tests
on Renovate's head: `cert/checklist.mjs pins the upstream` (newrelic
version's text, a User-Agent version, `0.117.`), the notes naming
`newrelic-cli v0.117.0`, and the API-key rows not checking
`userAgent()`. Its negatives cover a wrong version (`0.117.10` for
`0.117.1` among them), a missing, doubled or extra line, a wrong
User-Agent, and a recipe with no version, commit or tag.

## 0.117.0-1: the three patches

**Date:** 2026-11-20

Each build below is the pinned source `newrelic/newrelic-cli@05ba094109ac9db08c72c6e13f213ee8c58f0959`
(v0.117.0), vendored as `build.sh` does it, with one patch left out, built
with Go 1.27.4 (`GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 go build -mod=vendor
-trimpath -buildvcs=false` and the recipe's ldflags), packed with this
`package/` and run through `scripts/browser-cert/run.mjs` on the cert kernel
(slicc-kernel 1.191.4, users enforce). With all three patches every spec
passes (`cert-run: PASS wasi-newrelic pass`).

### Without `0001-wasip1-build.patch`

The build fails, so there is no newrelic.wasm:

```text
# github.com/AlecAivazis/survey/v2/terminal
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:26:17: undefined: syscall.Termios
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:48:43: undefined: syscall.SYS_IOCTL
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:48:81: undefined: ioctlReadTermios
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:53:29: undefined: syscall.ECHO
…
# github.com/sirupsen/logrus
vendor/github.com/sirupsen/logrus/terminal_check_notappengine.go:13:10: undefined: isTerminal
# mvdan.cc/sh/v3/interp
vendor/mvdan.cc/sh/v3/interp/os_unix.go:19:14: undefined: unix.Mkfifo
```

With the build files only, and not `survey.Ask`'s wasip1 refusal (the first
build of this recipe), `newrelic profile add --profile p2 --apiKey … --region US
--licenseKey L` in seven's terminal (slicc-kernel 1.191.2) printed
`? Account ID:`, asked the terminal for the cursor position, and hung; the
terminal's answer sat in the cooked line (`^[[69;42R`) until ^C. The
prompt case in config.mjs checks that this build fails at once instead,
with no question and no `ESC [6n` written.

### Without `0002-wasip1-slicc-host.patch`

It builds (and imports no `newrelic_host`). Go's own transport tries the
kernel's proxy, which wasip1 cannot dial, and newrelic-client-go retries it
three times. The config directory and credentials.json keep the kernel's
default modes. checklist.mjs, config.mjs and z-missing-host.mjs fail:

```text
browser-cert: FAIL packages/wasi-newrelic/cert/checklist.mjs
AssertionError [ERR_ASSERTION]: level=fatal msg="POST https://api.newrelic.com/graphql giving up after 4 attempt(s): Post \"https://api.newrelic.com/graphql\": proxyconnect tcp: dial tcp 127.0.0.1:3128: address 127.0.0.1:3128: connect: Connection refused"
browser-cert: FAIL packages/wasi-newrelic/cert/config.mjs
+ '755 1000 /home/cone/.newrelic\n' +
+   '644 1000 /home/cone/.newrelic/credentials.json\n'
- '700 1000 /home/cone/.newrelic\n' +
-   '600 1000 /home/cone/.newrelic/credentials.json\n'
browser-cert: ok packages/wasi-newrelic/cert/unavailable.mjs
browser-cert: FAIL packages/wasi-newrelic/cert/z-missing-host.mjs
AssertionError [ERR_ASSERTION]: The input did not match the regular expression /needs slicc-kernel with @ai-ecoverse\/wasi-newrelic's host module/.
cert-run: FAIL wasi-newrelic fail
```

### Without `0003-wasip1-unavailable-commands.patch`

`newrelic install` asks NerdGraph for the account's license key (an
`apiAccess.keySearch` query) and, since the stub has no answer for it,
retries for upstream's five minutes, so the page call times out.
z-missing-host.mjs then sees that install's requests still arriving.
checklist.mjs and config.mjs pass:

```text
browser-cert: ok packages/wasi-newrelic/cert/checklist.mjs
browser-cert: ok packages/wasi-newrelic/cert/config.mjs
browser-cert: FAIL packages/wasi-newrelic/cert/unavailable.mjs (crash at ?)
Error: Runtime.evaluate: no answer in 120000 ms
browser-cert: FAIL packages/wasi-newrelic/cert/z-missing-host.mjs
+ [ { body: '{"query":"query($query: ApiAccessKeySearchQuery!, $cursor: String) {…', key: 'NRAK-SEALEDPLACEHOLDER000000000', method: 'POST', url: 'https://api.newrelic.com/graphql' }, …
cert-run: FAIL wasi-newrelic fail
```

The same build's `newrelic diagnose run` and `diagnose lint` (Node entry,
slicc-kernel 1.191.4) create `~/.newrelic/bin` and stop on the platform:

```text
level=info msg="nrdiag binary not found in /home/app/.newrelic/bin/nrdiag"
level=info msg="Determining OS..."
level=fatal msg="unknown operating system: wasip1"
```
