# `@ai-ecoverse/unkernel-pam-slicc`

`pam_slicc.so` for the aarch64 guests of [unkernel](https://unkernel.dev):
`sudo`, `sudo -i` and `su` in the guest ask SLICC's browser UI to approve,
the way seven's own sudo approvals do.

| file | guest |
| --- | --- |
| `lib/aarch64-linux-gnu/security/pam_slicc.so` | Debian 13 (glibc 2.17 or later), sudo 1.9 with PAM |
| `lib/aarch64-linux-musl/security/pam_slicc.so` | Alpine 3.24 with `sudo-rs` and `linux-pam` (Alpine's `sudo` and `doas` have no PAM) |

## Protocol

The module runs inside the setuid program, binds a reserved `AF_VSOCK` port
(600 to 1023, so the host knows the sender held `CAP_NET_BIND_SERVICE`) and
connects to the host, CID 2, port 7117 (`port=N`). Each frame is a 4-byte
big-endian length and UTF-8 JSON.

- Guest to host, once: `{"v":1,"op":"auth","service","user","ruser","rhost","tty","uid","euid","gid","pid","ppid","sid","started","ppidStarted","sidStarted","stdin","cwd","argv","env"}`.
  `argv` is the program's `/proc/self/cmdline`; `*Started` are `/proc/<pid>/stat` start times; `env` keeps `TERM`, `LANG`, `SLICC_TAB`, `SLICC_HOST` and `SLICC_AGENT`.
- Host to guest: any number of `{"op":"info","text"}`, then `{"op":"reply","answer":"allow"|"deny","text"?}`.
  Each frame is one JSON object; a malformed or unexpected frame ends the request, denied.
- Closing the connection withdraws the request. Ctrl-C does that: sudo blocks SIGINT and SIGQUIT while it authenticates, so the module catches them and unblocks them only inside `ppoll()`.

Module arguments: `port=N`, `timeout=SECONDS` (default 330; the host gives up
at 300), `debug` (say why no approver answered), `info=tty` (show info lines
only with a terminal: sudo-rs fails the authentication when its conversation
has no terminal).

## Build

```bash
bash scripts/host-run.sh unkernel-pam-slicc
```

`zig cc` cross-compiles both from any host. Only the Linux-PAM 1.7.0 headers
are used; the module links against a stub `libpam.so.0` for its `DT_NEEDED`
and binds to the guest's libpam at load time.
