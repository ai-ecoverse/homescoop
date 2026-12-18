# Negative proof (unkernel-pam-slicc)

## 0.1.0-2: strict reply parsing, and the module's behaviour in its guests (#2269)

Reply parsing is now strict; malformed or unexpected replies deny. The
published 0.1.0-1 fails `cert/approver.mjs`'s two reply-parsing row groups,
`malformed` and `wellFormed`, in both guests, and passes every other row
(run group by group; the spec itself stops at the first failure, `malformed`
in the Debian guest):

```
node packages/unkernel-pam-slicc/cert/approver.mjs --tarball @ai-ecoverse/unkernel-pam-slicc@0.1.0-1
```

The other rows (allow, non-allow answers, EOF, timeout, oversize frames,
euid != 0, no reserved port, no approver, SIGINT and SIGQUIT, info=tty)
behave the same in 0.1.0-1 and 0.1.0-2, so their negative is in the spec:
it builds `src/pam_slicc.c` for musl with the recipe's zig and build.sh's
flags, one edit at a time, loads each build in the Alpine guest, and
requires the row group for that edit to fail on its fail-closed assertion:

| edit | row group |
| --- | --- |
| `strncmp(answer, "allow", 5)` instead of an exact match | `nonAllow` |
| bytes after the JSON object ignored | `malformed` |
| the approver going away is PAM_SUCCESS | `eof` |
| expiry is PAM_SUCCESS | `timeout` |
| `SLICC_FRAME_MAX` 1 MiB | `oversize` |
| no `geteuid() != 0` check | `euid` |
| a withdrawal is PAM_SUCCESS | `signals` |

## 0.1.0-1: the first release (2026-11-30)

There is no earlier version. The module is homescoop's `spike/unkernel-pam`
(8e6acfcd) recipe, renamed to its npm name and built with the recipe's pinned
zig instead of whatever zig was on the path. `cert/elf.mjs` fails a module
built for another machine, one that exports more than the two PAM entry
points (built without `-fvisibility=hidden`), and a glibc module built against
a newer glibc than 2.17 (plain `-target aarch64-linux-gnu` asks for the
newest symbol versions zig knows).
