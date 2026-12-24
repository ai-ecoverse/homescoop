# Negative proof (wasi-gh)

**Date:** 2026-10-13

## Patch removed (`0001-wasip1-slicc-host.patch`)

Pinned source `cli/cli@fc4b137cdef0a6bd28fd461b7cf9c84a5812a8cd` with both
patches reversed, Go 1.27.1, `GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 go build
-trimpath -o /tmp/gh-neg.wasm ./cmd/gh` (`GOFLAGS=-mod=vendor`). Exit 1. No
`gh.wasm`. The compiler errors are the ones `0001-wasip1-slicc-host.patch`
exists to remove:

```text
# github.com/atotto/clipboard
vendor/github.com/atotto/clipboard/clipboard.go:10:9: undefined: readAll
vendor/github.com/atotto/clipboard/clipboard.go:15:9: undefined: writeAll
# github.com/cli/cli/v2/internal/flock
internal/flock/flock_unix.go:21:20: undefined: syscall.Flock
internal/flock/flock_unix.go:21:47: undefined: syscall.LOCK_EX
internal/flock/flock_unix.go:21:63: undefined: syscall.LOCK_NB
internal/flock/flock_unix.go:23:29: undefined: syscall.EWOULDBLOCK
internal/flock/flock_unix.go:29:15: undefined: syscall.Flock
internal/flock/flock_unix.go:29:42: undefined: syscall.LOCK_UN
# github.com/AlecAivazis/survey/v2/terminal
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:26:17: undefined: syscall.Termios
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:48:43: undefined: syscall.SYS_IOCTL
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:48:81: undefined: ioctlReadTermios
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:53:29: undefined: syscall.ECHO
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:53:44: undefined: syscall.ECHONL
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:53:61: undefined: syscall.ICANON
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:53:78: undefined: syscall.ISIG
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:57:22: undefined: syscall.VMIN
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:58:22: undefined: syscall.VTIME
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:60:43: undefined: syscall.SYS_IOCTL
vendor/github.com/AlecAivazis/survey/v2/terminal/runereader_posix.go:60:43: too many errors
# github.com/cli/cli/v2/internal/telemetry
internal/telemetry/detach_unix.go:11:30: unknown field Setpgid in struct literal of type syscall.SysProcAttr
# github.com/muesli/termenv
vendor/github.com/muesli/termenv/output.go:143:17: o.foregroundColor undefined (type *Output has no field or method foregroundColor, but does have method ForegroundColor)
vendor/github.com/muesli/termenv/output.go:162:17: o.backgroundColor undefined (type *Output has no field or method backgroundColor, but does have method BackgroundColor)
vendor/github.com/muesli/termenv/termenv.go:45:16: output.ColorProfile undefined (type *Output has no field or method ColorProfile)
vendor/github.com/muesli/termenv/termenv.go:103:9: o.ColorProfile undefined (type *Output has no field or method ColorProfile)
# github.com/gdamore/tcell/v2
vendor/github.com/gdamore/tcell/v2/tscreen.go:190:12: t.initialize undefined (type *tScreen has no field or method initialize)
# charm.land/bubbletea/v2
vendor/charm.land/bubbletea/v2/tea.go:698:8: p.listenForResize undefined (type *Program has no field or method listenForResize)
vendor/charm.land/bubbletea/v2/tea.go:780:8: undefined: suspendSupported
vendor/charm.land/bubbletea/v2/tty.go:18:2: undefined: suspendProcess
vendor/charm.land/bubbletea/v2/tty.go:28:11: p.initInput undefined (type *Program has no field or method initInput)
# github.com/in-toto/in-toto-golang/in_toto
vendor/github.com/in-toto/in-toto-golang/in_toto/util_unix.go:9:14: undefined: unix.Access
vendor/github.com/in-toto/in-toto-golang/in_toto/util_unix.go:9:32: undefined: unix.W_OK
```

`0002-wasip1-gh-browser.patch` is not reachable until this build succeeds.
Without its `internal/authflow` hunk, a piped `gh auth login -w` only prints
the URL and does not start `GH_BROWSER`.

## Patch removed (`0003-wasip1-slim-for-dynamic-workers.patch`)

**Date:** 2026-11-16

The same build with `0001` and `0002` only. `wasm-opt -Oz` takes gh.wasm from
78,474,507 to 70,597,114 bytes, and `build.sh` fails its size check, so no
package is made:

```text
== wasi-gh: wasm-opt version 132 -Oz --strip-debug --enable-sign-ext --enable-nontrapping-float-to-int --enable-bulk-memory --enable-mutable-globals
== wasi-gh: wasm-opt 78474507 -> 70597114 bytes
homescoop: gh.wasm is 70597114 bytes, over 65011712: too large for a Cloudflare Dynamic Worker
```

That is the limit slicc-kernel's Cloudflare kernel meets. With 2.102.0-2
(78 MB), its Dynamic Worker fails with `Dynamic Worker code size (78982007
bytes) exceeds the maximum allowed size of 67108864 bytes.`, in `wrangler dev`
and deployed. With the patch, gh.wasm is 49,761,975 bytes.

## 2.108.0-1: file locks (`0001-wasip1-slicc-host.patch`)

**Date:** 2026-12-22

gh 2.103.0 and later renew an expiring login under a file lock, because
GitHub accepts a refresh token once. Up to 2.102.0-4, `flock_wasip1.go` took no
lock and said that it had one. With the host's `lock` operation changed to do
the same (it answers `true` and takes nothing), both renewal tests in
`test/e2e/gh.test.mjs` fail, on the Node entry and on the async process host.
Two gh processes started together both spend the refresh token:

```text
two gh processes with an expired token refresh it once
+ actual - expected
  [
+   'ghr_first',
    'ghr_first'
  ]
```

With the kernel's lock there is one exchange, and both processes send the
renewed token. `cert/expiring.mjs` checks the same in Chromium.

## Patch removed (`0004-wasip1-http-timeouts.patch`)

**Date:** 2026-12-22

A build with `0001` to `0003` only (gh 2.108.0, Go 1.27.5): `gh event listen
--timeout 3` on a stream that sends a heartbeat every second was still running
when the test was stopped after 45 s. With `0004`, but a host that doesn't
limit how long one call waits, it ends on heartbeats and is still running after
25 s on a stream that sends nothing. With both, it ends after 3 s with status 8
in either case.

## 2.108.0-2: extensions run (`0005-wasip1-run-extensions.patch`)

**Date:** 2026-12-24

CI runs `extension.mjs` on the published 2.108.0-1 through `cert/meta.json`'s
`negatives`. Installing and listing the two extensions works there, and the
first `gh hello` exits 1:

```text
failed to run extension: fork/exec /home/exty/.local/share/gh/extensions/gh-hello/gh-hello: Not implemented on wasip1
```

2.102.0-4 fails with the same message.

## 2.108.0-3: extensions get gh's token

**Date:** 2026-12-24

2.108.0-2 started an extension without `GH_TOKEN`, `GITHUB_TOKEN`,
`GH_ENTERPRISE_TOKEN` and `GITHUB_ENTERPRISE_TOKEN`. CI runs `extension.mjs` on
it: the rows for git, which gets none of them in either version, pass, and
`gh hello: an extension gets the tokens of gh` fails with the four at `unset`.
