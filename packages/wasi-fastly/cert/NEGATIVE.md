# Negative proof (wasi-fastly)

## Cert coverage: compute deploy --package, log-tail streaming, large replies (homescoop#2113, #2114)

**Date:** 2026-12-21

No release: `deploy.mjs`, `log-tail.mjs` and `large-replies.mjs` are new,
with `cert/lib/package.mjs` (a gzipped tar and its files hash, built in the
spec, and a multipart parser) and new answers in `cert/lib/stub.mjs`: a wasm
service `CO1Z0isxPaozGVKXdv0eC` with versions 3 and 4, its package, clone,
domain, activation and log stream, the notification relay, the request bytes
of a multipart body, and `service list` pages with a `Link` header. The
log-tail body is a `Uint8Array` whose `slice()` hands each 16 KiB piece to
the page's transport 500 ms after the program asks for it, so the response
stays open while fastly reads it.

Run locally with `scripts/browser-cert/run.mjs` (slicc-kernel 1.205.12,
slicc-shared-web 1.30.13, playwright-core 1.66.0, users enforce, wasm-bash
5.3.0-23, wasm-coreutils 9.12.0-15). The published
`@ai-ecoverse/wasi-fastly@17.3.0-1` (tarball sha256
`30c122d529c9bb27c573d935ea1c9d78547b83f1519b4f506d65a05bde24cef4`) passes
all eleven specs (`cert-run: PASS wasi-fastly pass`). The previous
`17.2.0-3` (sha256
`9889c019b214653026afa9b18d3026838aa3278af880a07901dc805738650e7e`) passes
`log-tail.mjs` and `large-replies.mjs`, and fails `deploy.mjs` only at the
User-Agent, `FastlyCLI/v17.2.0`: the transport is the same. So each row
below fails a broken build or a broken expectation instead, made in a
scratch copy and collected assertion by assertion.

17.3.0-1 repacked with `host/fastly-host.mjs` changed:

- `http` sends the request body through a UTF-8 string
  (`new TextEncoder().encode(new TextDecoder().decode(bytes))`):
  `deploy.mjs` fails `the uploaded package has the tarball's size`
  (`357859 !== 197004`) and `byte for byte`. The other specs pass.
- `http.read` stops after 64 KiB of a body: `large-replies.mjs` fails with
  `ERROR: unexpected EOF.` (rc 1, no JSON), and `log-tail.mjs` without
  `still reading the stream`: the body ends after 4 of its 13 pieces
  (`the body stayed open for 1539 ms`).
- `http.read` reads the whole body before it returns any of it:
  `log-tail.mjs` fails, because nothing is printed until the body has ended
  (no `still reading the stream`). `deploy.mjs` and `large-replies.mjs`
  pass.

`deploy.mjs` with the stub's answers swapped:

- the remote package given the local files hash on the first deploy: it
  prints `INFO: Skipping package deployment, local and service version are
  identical. (service CO1Z0isxPaozGVKXdv0eC, version 3)`, and the row fails
  at `✓ Uploading package`;
- the upload refused on the unchanged row: it uploads, and fails the
  `Skipping package deployment` match and `an unchanged package is not
  uploaded`;
- the files hash on the refused row: it skips, with no `✗ Uploading
  package` and no `400 Bad Request` error;
- the real package on the missing-package row: it deploys (rc 0), and fails
  the `error extracting package 'pkg/missing.tar.gz'` match and `a missing
  package makes no request`.

Not covered, by design: a run against a real Fastly account, with a token
from the sealed store, to confirm the `Fastly-Key` placeholder end to end.
It needs a person and a token, so it stays a manual check (#2113).

## 17.3.0-1: Fiddle's 1-based lint lines and `true` lint entries, backend create with `--ssl-enable-pq-kex`, re-auth refused at a terminal

**Date:** 2026-12-16

fastly 17.3.0 reads Fiddle's `lintStatus` line as 1-based (it printed
`line + 1` before) and takes `true` for a subroutine with no diagnostics
(it failed with `cannot unmarshal bool` before). The sandbox in
`cert/lib/stub.mjs` now answers a compile error on the file's second line
with `line: 2`, and `deliver: true, fetch: true` beside it, as Fiddle does.
`vcl.mjs` still wants `recv.vcl:2: error: Unknown variable: req.http.nope`,
now as the only diagnostic line and with no unmarshal error. `backend.mjs`
(new) runs `fastly service backend create --ssl-enable-pq-kex` with `true`,
`false`, `default` and a bad value; go-fastly 19.4 sends that request as
JSON. `sso-reauth.mjs` also runs `fastly service list` with an expired and a
rejected refresh token at a terminal (`ctx.pty`), which must refuse like the
piped runs.

Run locally with `scripts/browser-cert/run.mjs` (slicc-kernel 1.204.4,
slicc-shared-web 1.30.13, playwright-core 1.65.2, users enforce, wasm-bash
5.3.0-23, wasm-coreutils 9.12.0-15). CI's build of Renovate's head (run
49721067503, `host-wasi-fastly-pr2530` package.tgz sha256
`164ad77454725ce44501e24dfb9f7122b44484184b1be7c26933fe4e2b183106`,
fastly.wasm sha256
`1aa8107974c84106d4d53ea5dae4984418502d452215e65c1e3b3c6517579d44`)
passes all eight specs (`cert-run: PASS wasi-fastly pass`). Main's stub
(`line: 1`) fails it in CI's cert, with `recv.vcl:1: error: Unknown
variable: req.http.nope`.

The published `@ai-ecoverse/wasi-fastly@17.2.0-3` (tarball sha256
`9889c019b214653026afa9b18d3026838aa3278af880a07901dc805738650e7e`,
fastly.wasm sha256
`71915c8397488705af107e94916dfa98507570c7e7eab6bac899bfc79c8cb654`) fails
`backend.mjs`, `vcl.mjs` and, by its version, `checklist.mjs`:

```text
browser-cert: FAIL packages/wasi-fastly/cert/backend.mjs
ERROR: error parsing arguments: unknown long flag '--ssl-enable-pq-kex'.
1 !== 0
browser-cert: FAIL packages/wasi-fastly/cert/vcl.mjs
+ 'FastlyCLI/v17.2.0'
- 'FastlyCLI/v17.3.0'
```

`vcl.mjs` stops at the sandbox's User-Agent first. In a scratch copy
without that line, 17.2.0-3 fails on the `true` entries; with those also
taken out of the stub, on the line:

```text
The input did not match the regular expression /^recv\.vcl:2: error: Unknown variable: req\.http\.nope$/m. Input:
'ERROR: unexpected response from sandbox: json: cannot unmarshal bool into Go struct field envelope.lintStatus.deliver of type []fiddle.Diagnostic.\n'

The input did not match the regular expression /^recv\.vcl:2: error: Unknown variable: req\.http\.nope$/m. Input:
'recv.vcl:3: error: Unknown variable: req.http.nope\n'
```

The terminal rows pin 17.2.0-3's refusal, so 17.2.0-3 passes them. The
release before it, 17.2.0-2 (tarball sha256
`bc0b471d775c64239d83f53613d47df6741500f7a40378091c7553d0ec41652c`), asks
and waits there, in a scratch copy with only those rows:

```text
expired refresh token: fastly service list at a terminal: status null
IMPORTANT: Your auth token has expired and needs re-authentication. We need to open your browser to authenticate you.

Do you want to continue? [y/N]:
```

## 17.2.0-3: no SSO login inside another command

**Date:** 2026-12-03

`cert/sso-reauth.mjs` (new) and two new tests in `test/e2e/fastly.test.mjs`
log in with `fastly auth login --sso --token work` and a pasted redirect
against the stand-in identity provider (`cert/lib/idp.mjs`, now shared by
the cert and the e2e test), then make the stored token need a new login: the
access token expired and either the refresh token expired or one the token
endpoint rejects (`invalid_grant`). `fastly service list --json` must then
exit 1 with the refusal and `Log in again with 'fastly auth login --sso
--token work', then run the command again.`, read nothing from stdin, send
neither the piped line nor a code to the token endpoint (the rejected case
sends only its refresh), and leave `config.toml` as it was. That holds piped,
with `--auto-yes` and with `--non-interactive`, for a plain line and for a
valid redirect on stdin. In the cert, `bash -c 'fastly service list --json;
echo "fastly exited $?"; cat'` shows the piped line still unread. A valid
refresh token still renews the token with no prompt, stdin unread.

Run locally: `test/e2e/fastly.test.mjs` (slicc-kernel 1.189.2, Node entry),
and `cert/sso-reauth.mjs` and the other cert specs driven by a Node kernel
(slicc-kernel 1.200.13, users enforce, wasm-bash 5.3.0-23 and
wasm-coreutils 9.12.0-15, `cert/lib/stub.mjs` behind a transport like the
cert page's). The fixed build is this branch's patch series on
`fastly/cli@23a945d`, built locally without wasm-opt (fastly.wasm sha256
`ad8ff9da7a305d73f1b3cd01553f12c76bff4a58ef0a373e9bb8d6a953192c2a`): all 14
e2e tests and every cert spec pass. CI's browser cert runs them for real.

The published `@ai-ecoverse/wasi-fastly@17.2.0-2` (tarball sha256
`bc0b471d775c64239d83f53613d47df6741500f7a40378091c7553d0ec41652c`,
fastly.wasm sha256
`0889eab12d4a41dc5e55ea414675606bfebbd10e5148da461e9e226515fc5708`) fails
both new refusal tests of the 14 e2e tests, and `sso-reauth.mjs`:

```text
✖ service list with an expired refresh token refuses with the login to run, and reads nothing from its stdin
  AssertionError [ERR_ASSERTION]: service list  < piped-line-for-the-command: IMPORTANT: Your auth token has expired and needs re-authentication. We need to open your browser to authenticate you.
  Do you want to continue? [y/N]:
  0 !== 1
✖ service list with a rejected refresh token refuses with the login to run, and reads nothing from its stdin
  (the same)
cert-drive: FAIL cert/sso-reauth.mjs
AssertionError [ERR_ASSERTION]: expired refresh token: the piped line is left unread for cat: "IMPORTANT: Your auth token has expired and needs re-authentication. We need to open your browser to authenticate you.\n\nDo you want to continue? [y/N]: \nfastly exited 0\n"
```

With no flag, 17.2.0-2 reads the piped line as the answer to `Do you want
to continue?` and exits 0 without running the command. With `-y` or `-i` it
prints the authorization URL, reads the line as the redirect or code and
sends it to the token endpoint, then fails with an error about the code
exchange. A redirect on stdin completes a new login and the command. Each
row, from the e2e test's stand-in (the code verifier and challenge left out):

```text
expired: service list --json < piped-line-for-the-command: status 0
  IMPORTANT: Your auth token has expired and needs re-authentication. We need to open your browser to authenticate you. | Do you want to continue? [y/N]:
  GET https://accounts.fastly.com/realms/fastly/.well-known/openid-configuration
expired: service list --json --non-interactive < piped-line-for-the-command: status 1 (--auto-yes: the same)
  Open the following URL in your web browser so you may authenticate with Fastly: | https://accounts.fastly.com/realms/fastly/protocol/openid-connect/auth?… | Redirect URL or code:
  ERROR: failed to authorize: failed to exchange code for JWT: failed to exchange code for jwt (status: 400 Bad Request).
  Please re-run the command. If the problem persists, please file an issue: …
  GET https://accounts.fastly.com/realms/fastly/.well-known/openid-configuration
  POST https://accounts.fastly.com/realms/fastly/protocol/openid-connect/token grant_type=authorization_code&client_id=fastly-cli&code_verifier=…&code=piped-line-for-the-command&redirect_uri=http://localhost:8080/callback
expired: service list --json --auto-yes < http://localhost:8080/callback?code=the-code&session_state=s1: status 0
  Redirect URL or code: SUCCESS: Session token 'work' has been stored. …
  POST …/token grant_type=authorization_code … code=the-code, POST https://api.fastly.com/login-enhanced, GET https://api.fastly.com/service
rejected: the same rows, each after POST …/token grant_type=refresh_token&client_id=fastly-cli&refresh_token=refresh-revoked (invalid_grant)
```

The fixed build answers every row with exit 1 after the OpenID Connect
metadata request (and, in the rejected case, its refresh), and nothing else:

```text
ERROR: Your auth token has expired and needs re-authentication. The Fastly CLI for slicc does not sign in with SSO inside another command, because it would read the browser's redirect from that command's input.

Log in again with 'fastly auth login --sso --token work', then run the command again.
```

## 17.2.0-1: version and commit from recipe.yaml, vcl check/run, vcl serve refused

**Date:** 2026-11-25

`checklist.mjs` and `test/e2e/fastly.test.mjs` now take the version and
the short commit from `recipe.yaml` (`cert/lib/version.mjs`: `version`,
`source.commit`, `source.tag`), so a Renovate bump needs no spec edit.
`unavailable.mjs` and the e2e test refuse `fastly vcl serve` (new in
fastly 17.2.0; 0003 now lists it), and `vcl.mjs` covers `vcl check` and
`vcl run` against `fiddle.fastly.dev` with no token sent. These were run
locally with `test/e2e/fastly.test.mjs` as changed here (slicc-kernel
1.189.2, Node entry) and `cert/vcl.mjs` driven by the same Node kernel
(`id` and `stat` answered from the kernel's file system, no users), with
`cert/lib/stub.mjs` as the far end. CI's browser cert runs them for real.

The previously published `@ai-ecoverse/wasi-fastly@17.1.0-1` (fastly.wasm
sha256 `b159f3123f26e23baf02c58f4bf2862b224974841c0b9821b4dc8db10e7fad31`)
fails 4 of the 8 e2e tests and `vcl.mjs`:

```text
✖ fastly version and --help run without the network
  The input did not match the regular expression /^Fastly CLI version v17\.2\.0 \(23a945d\)\nBuilt with go version go1\.\d+\.\d+ wasip1\/wasm \(\d{4}-\d\d-\d\d\)\n$/. Input:
  'Fastly CLI version v17.1.0 (3e9473d)\n' +
    'Built with go version go1.27.3 wasip1/wasm (2026-11-25)\n'
✖ FASTLY_API_TOKEN reaches api.fastly.com as Fastly-Key, and nothing else is asked (sync host)
  The input did not match the regular expression /^FastlyCLI\/v17\.2\.0, FastlyGo\//. Input:
  'FastlyCLI/v17.1.0, FastlyGo/19.2.0 (+github.com/fastly/go-fastly; go1.27.3)'
✖ FASTLY_API_TOKEN reaches api.fastly.com as Fastly-Key, and nothing else is asked (async host)
  (the same User-Agent)
✖ commands that need a native toolchain, a local port or a new binary refuse with a reason
  fastly vcl serve recv.vcl: ERROR: error parsing arguments: expected command but got serve.
cert/vcl.mjs: fastly vcl check recv.vcl prints the vcl usage and exits 1 (17.1.0 has no vcl check)
```

CI's 17.2.0-1 build of Renovate's head, without the `vcl serve` refusal
(run 45512465618, `host-wasi-fastly-pr2228` package.tgz sha256
`a799d9a2345918eba408940753593c96a34d0896d04a70f9e89b7036e9d7efa6`),
passes the version, User-Agent and `vcl.mjs` rows and fails the refusal.
`vcl serve` publishes the VCL first. Against the e2e test's transport it
fails at the sandbox, and against `cert/lib/stub.mjs`, which answers, it
creates the sandbox, executes it, reads the result stream and then does
not return (still running after 20 s):

```text
✖ commands that need a native toolchain, a local port or a new binary refuse with a reason
  fastly vcl serve recv.vcl
  actual: 'INFO: Deploying VCL to a test sandbox... (this can take a minute to reach the edge)\n\nERROR: sandbox returned 503 Service Unavailable: {"msg":"not reachable in this test: fiddle.fastly.dev"}.\n…'
REQ POST https://fiddle.fastly.dev/fiddle -> 200
REQ POST https://fiddle.fastly.dev/fiddle/cert-fiddle/execute?cacheID=772624848 -> 200
REQ GET https://fiddle.fastly.dev/results/cert-session/stream -> 200
"STILL RUNNING after 20s"
```

The same build fails main's hard-coded `checklist.mjs` in CI's cert (run
45512465618):

```text
browser-cert: FAIL packages/wasi-fastly/cert/checklist.mjs
The input did not match the regular expression /^Fastly CLI version v17\.1\.0 \(3e9473d\)\nBuilt with go version go1\.\d+\.\d+ wasip1\/wasm \(\d{4}-\d\d-\d\d\)\n$/. Input:
'Fastly CLI version v17.2.0 (23a945d)\n' +
  'Built with go version go1.27.3 wasip1/wasm (2026-11-24)\n'
```

`scripts/test/wasi-fastly-cert-version.test.mjs` fails 3 of its 11 tests
on Renovate's head (its specs, `package.json` and 0003): the stale
`homescoop.source` (`fastly/cli@3e9473d…`), `cert/checklist.mjs pins a
version in a regex`, and no `vcl serve` entry in 0003.

## 17.1.0-1: the four patches

**Date:** 2026-11-17

Each build below is the pinned source `fastly/cli@3e9473d248429bad874e848281f0e91ad6f41ea8`
(v17.1.0), vendored as `build.sh` does it, with one patch left out, built
with Go 1.27.3 (`GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 go build -mod=vendor
-trimpath -buildvcs=false` and the recipe's ldflags), packed with this
`package/` and run through `scripts/browser-cert/run.mjs` on the cert kernel
(slicc-kernel 1.189.2, users enforce). With all four patches every spec
passes (`cert-run: PASS wasi-fastly pass`).

### Without `0001-wasip1-build.patch`

The build fails, so there is no fastly.wasm:

```text
# github.com/mitchellh/go-ps
vendor/github.com/mitchellh/go-ps/process.go:31:9: undefined: processes
vendor/github.com/mitchellh/go-ps/process.go:39:9: undefined: findProcess
# github.com/otiai10/copy
vendor/github.com/otiai10/copy/copy_namedpipes.go:16:17: undefined: syscall.Mkfifo
vendor/github.com/otiai10/copy/preserve_ltimes.go:10:19: undefined: unix.Stat_t
vendor/github.com/otiai10/copy/preserve_ltimes.go:11:17: undefined: unix.Lstat
vendor/github.com/otiai10/copy/preserve_ltimes.go:15:14: undefined: unix.Lutimes
vendor/github.com/otiai10/copy/preserve_ltimes.go:15:35: undefined: unix.Timeval
vendor/github.com/otiai10/copy/preserve_ltimes.go:16:8: undefined: unix.NsecToTimeval
vendor/github.com/otiai10/copy/preserve_ltimes.go:17:8: undefined: unix.NsecToTimeval
vendor/github.com/otiai10/copy/stat_times.go:17:31: stat.Atim undefined (type *syscall.Stat_t has no field or method Atim)
vendor/github.com/otiai10/copy/stat_times.go:18:31: stat.Ctim undefined (type *syscall.Stat_t has no field or method Ctim)
```

### Without `0002-wasip1-slicc-host.patch`

It builds (and imports no `fastly_host`). Go's own transport tries the
kernel's proxy, which wasip1 cannot dial. checklist.mjs, config.mjs and
z-missing-host.mjs fail:

```text
browser-cert: FAIL packages/wasi-fastly/cert/checklist.mjs
ERROR: Get "https://api.fastly.com/service?direction=ascend&page=1&per_page=100&sort=created": proxyconnect tcp: dial tcp 127.0.0.1:3128: address 127.0.0.1:3128: connect: Connection refused.
browser-cert: FAIL packages/wasi-fastly/cert/config.mjs
ERROR: token validation failed: neither /current_user nor /tokens/self responded successfully: Get "https://api.fastly.com/current_user": proxyconnect tcp: dial tcp 127.0.0.1:3128: address 127.0.0.1:3128: connect: Connection refused.
browser-cert: ok packages/wasi-fastly/cert/unavailable.mjs
browser-cert: FAIL packages/wasi-fastly/cert/z-missing-host.mjs
AssertionError [ERR_ASSERTION]: The input did not match the regular expression /needs slicc-kernel with @ai-ecoverse\/wasi-fastly's host module/.
cert-run: FAIL wasi-fastly fail
```

### Without `0003-wasip1-unavailable-commands.patch`

The update check asks developer.fastly.com for a wasip1 release after each
command (the stub offers v99.0.0), and compute build starts building.
checklist.mjs, config.mjs and unavailable.mjs fail:

```text
browser-cert: FAIL packages/wasi-fastly/cert/checklist.mjs
The input did not match the regular expression /^Fastly CLI version v17\.1\.0 \(3e9473d\)\nBuilt with go version …\n$/. Input:
'Fastly CLI version v17.1.0 (3e9473d)\n' +
  'Built with go version go1.27.3 wasip1/wasm (2026-11-17)\n' +
  '\n' +
  'A new version of the Fastly CLI is available.\n' +
browser-cert: FAIL packages/wasi-fastly/cert/config.mjs
[{"method":"GET","url":"https://api.fastly.com/service?direction=ascend&page=1&per_page=100&sort=created","key":"stored-token",…},{"method":"GET","url":"https://developer.fastly.com/api/internal/releases/meta/cli/wasip1/wasm","key":"",…}]
2 !== 1
browser-cert: FAIL packages/wasi-fastly/cert/unavailable.mjs
AssertionError [ERR_ASSERTION]: fastly compute build
  actual: 'IMPORTANT: The Fastly CLI is configured to collect data related to Wasm builds …\n' +
    '| Verifying fastly.toml...\n' +
    '✓ Verifying fastly.toml\n' +
    '| Fetching latest wasm-tools release...\n' +
    '✗ Fetching latest wasm-tools release\n' +
browser-cert: ok packages/wasi-fastly/cert/z-missing-host.mjs
cert-run: FAIL wasi-fastly fail
```

### Without `0004-lazy-oidc-metadata.patch`

Every command with a token first asks accounts.fastly.com for its OpenID
Connect metadata. The stub answers that with 500, so service list fails
before its own request. checklist.mjs and config.mjs fail:

```text
browser-cert: FAIL packages/wasi-fastly/cert/checklist.mjs
ERROR: failed to configure authentication processes: the Fastly servers are unresponsive, please check the Fastly Status page (https://fastlystatus.com) and reach out to support if the error persists (HTTP Status Code: 500, Error Message: {"error":"accounts.fastly.com is down in this cert"}).
browser-cert: FAIL packages/wasi-fastly/cert/config.mjs
ERROR: failed to configure authentication processes: the Fastly servers are unresponsive, … (HTTP Status Code: 500, …).
browser-cert: ok packages/wasi-fastly/cert/unavailable.mjs
browser-cert: ok packages/wasi-fastly/cert/z-missing-host.mjs
cert-run: FAIL wasi-fastly fail
```

## 18.0.0-1: `ai-keys.mjs`

**Date:** 2026-12-23. fastly 18.0.0 changes only the `ai-runtime-control`
commands. CI runs `ai-keys.mjs` on the published 17.3.0-2 through
`cert/meta.json`'s `negatives`: `key rotate` without `--expires-at` is refused
there with `required flag --expires-at not provided`.
