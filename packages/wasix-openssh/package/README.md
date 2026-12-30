# `@ai-ecoverse/wasix-openssh`

[OpenSSH](https://www.openssh.com/) **10.7** client tools for the
[slicc](https://github.com/ai-ecoverse/slicc) WASIX realm: `ssh`, `ssh-keygen`,
`scp`, `sftp`, and `ssh-add`.

Built with the pinned wasixcc on **wasix-sysroot 2025.9.30-54** (since
10.7.0-2; 10.7.0-1 and 10.6.0-16 were on -48, 10.6.0-14 and -15 were on -45, -13 on -40, -12 on -39, -11 on -34, -8 to -10 on -29, -7 on -28, -6 on -22, -5 on -18), linking
**wasix-openssl 3.5.10-1** and **wasix-zlib 1.4.0-1** via pkg-config only
(`-Wl,--fatal-warnings`). No `sshd` in this package.

```bash
ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519
ssh -o StrictHostKeyChecking=accept-new user@host true
GIT_SSH_COMMAND=ssh git clone ssh://user@host/repo.git
```

## 10.7.0-2

`scp` and `sftp` make fewer calls into the kernel, which matters most with many
small files. `scp ... &` no longer draws its progress over the shell's line, on
slicc-kernel 1.227.3 or later. Nothing else in OpenSSH changes.

## 10.7.0-1

**OpenSSH 10.7, a security release.** `ssh -V` says `OpenSSH_10.7p2`. What you
may notice:

- `ssh-keygen` without `-t` makes an ECDSA P-384 key (`~/.ssh/id_ecdsa`), no
  longer Ed25519.
- Host and user names on the command line can't contain `*`, `?`, `[` or `]`.
  In `~/.ssh/config` they still can.
- `KnownHostsCommand` in `~/.ssh/config` now ends `ssh` with an error, because
  this package can't run it. Before, `ssh` printed a message and went on.
- In `sftp`, `lls` takes the quotes and wildcards of the other commands, but no
  pipes or redirections. `!ls | head` still works.
- `scp -O` with `*` no longer copies files whose names start with a dot, and
  `scp -r` stops at 64 directory levels.
- `scp -p` and sftp's `get -p` and `put -p` now fail when the times or
  permissions can't be set.

## 10.6.0-16

- **Ctrl-C, Ctrl-\, SIGTERM and SIGHUP end an idle session.** Before, an
  `ssh host command` that was waiting for the server ignored them until the
  next data arrived. With `ssh -t`, Ctrl-C still goes to the remote.
- By default, `ssh` also accepts host certificates that an
  `ssh-mldsa44-ed25519` CA signed. Ctrl-C at a passphrase prompt works even
  when the calling program ignores it.
- Links **zlib 1.4**.

## 10.6.0-15

Links **OpenSSL 3.5.10** (wasix-openssl 3.5.10-1), which fixes six
low-severity CVEs in 3.5.9. `ssh -V` now reports `OpenSSL 3.5.10`.

## 10.6.0-14

Requires **slicc-kernel ≥ 1.195.29**. When `ssh` runs the X11 setup helper
through musl `system()`, the requested signal defaults and mask now reach
the kernel via `slicc.posix_spawn1`. If the kernel refuses those attributes,
no child starts. `scp` and `sftp` still start `ssh` without attributes.

## 10.6.0-13

- **A sized initial heap** (homescoop#1425, #1287): `ssh`, `scp`, `sftp`, `ssh-add` and `ssh-keygen` are threaded wasm modules with bulk memory (a shared memory plus `memory.fill`/`memory.copy`). V8 can trap after a `memory.grow` in such a module (slicc-kernel#1172), so they now link a 32 MiB initial memory (the measured peak is 14 MiB, 8 MiB of it the stack), above the measured peak, on wasix-sysroot -40, whose malloc uses the initial pages. A typical session never grows the memory. `cert/heap.mjs` checks that.
- **The shipped README is this one** (homescoop#1446): 10.6.0-12's build copied a stale recipe-root README over it, so its tarball still said -34 and had no -12 notes. That copy is gone, and `cert/docs.mjs` checks that the tarball's README is the committed one and names the package's own sysroot and version.
- **The docs name the right sysroot** (homescoop#1426): `recipe.yaml`'s notes said -34, and the -12 notes said the key comment's host came from a caller-set `HOSTNAME`; it's the kernel's node name.

## 10.6.0-12

- **Key comments name this machine** (homescoop#1050): ssh-keygen's default comment is `user@host`, where the host comes from `gethostname()`. Since wasix-sysroot -36 that's the kernel's node name (`slicc` by default). slicc-kernel sets `HOSTNAME` to it when a program starts, whatever the caller passed, so `HOSTNAME=x ssh-keygen` still writes `root@slicc` (homescoop#1426). Up to 10.6.0-11 every key said `root@wasmer.sh`, Wasmer's built-in name.
- **More coverage** (homescoop#1052): `cert/crypto.mjs` covers RSA-3072, ECDSA-384 and passphrase-encrypted keys, `-Y sign`/`verify`, the cipher, MAC and kex matrix (with ML-KEM and sntrup), `ssh -C` both ways, and early-closing pipes.

## Identity and `~/.ssh`

Since 10.6.0-6 the user is the kernel's (wasix-sysroot -20 credentials,
slicc-kernel ≥ 1.44.0): the default remote user and `~` come from the
kernel's passwd, `root` with `/root`, or an added user with its own home, and
files ssh writes (keys, `known_hosts`) belong to that user. Key files need
mode **0600**; a private key readable by others is refused (`UNPROTECTED
PRIVATE KEY FILE`).

## Interactive PTY (`ssh -t`)

Since 10.6.0-6 (wasix-sysroot -21 per-descriptor termios, slicc-kernel ≥
1.48.0) `enter_raw_mode` really clears `ISIG` / `IEXTEN` / `OPOST`, so a
local **^C** reaches the remote, and resizing the local terminal reaches the
remote pty (SIGWINCH → window-change). With -5, or on older kernels, ^C hit
the local `ssh` ([slicc-kernel#247](https://github.com/ai-ecoverse/slicc-kernel/issues/247)).


## `ssh-add` / agent

This package ships **`ssh-add`** but **not `ssh-agent`**. Without an agent
(`SSH_AUTH_SOCK` unset or dead), `ssh-add -l` exits **2** with
`Could not open a connection to your authentication agent.` Use keys via
`-i` / `IdentityFile`, or run an agent from another package/host if you need
one.

## Auth

- `none` (for link servers that allow it)
- publickey: ed25519, ecdsa, rsa
- keyboard-interactive / password
- `~/.ssh/config`, `known_hosts` (`StrictHostKeyChecking`, `accept-new`)

## Fork / spawn

Outbound TCP uses kernel sockets (uplink-routed). Exec mode needs no fork.
`scp` / `sftp` spawn the `ssh` helper with **`posix_spawnp`** (patch
`0002-wasix-scp-sftp-posix-spawn.patch`) over a `socketpair`, building each
call's argv on a **copy** of the option list so multi-source / `-3` stay
correct. These calls still use `proc_spawn3`; the package kernel floor
and host-node cert pin are both **1.195.29**.

**Unsupported (still `fork` in upstream OpenSSH):** `ProxyCommand`,
`ProxyJump` (`-J`), `KnownHostsCommand`, and `SSH_ASKPASS` / `ssh-askpass`. They fail with
`fork failed: Function not implemented`. Use a direct route or inject keys
with `-i` / `IdentityFile` instead. ControlMaster / `-f` / true daemonize
are likewise unsupported.

`set_sock_tos` ignores `ENOSYS` / `EOPNOTSUPP` / `ENOPROTOOPT` so missing
`IP_TOS` does not pollute stderr (patch `0003`). `ssh-keygen -R` / `-H`
backs up `known_hosts` with a copy when `link()` is unavailable (patch
`0004`).

## Sysroot

**wasix-sysroot 2025.9.30-54**: a `ppoll` that asks the kernel less (-54), and without a timeout sees unblocked signals (-48), spawn attributes (-45), serial tty ioctls
(-44), relative paths, `getcwd` and `/etc/hostname` (-41 to -43), malloc that uses the initial memory (-40), select/pselect timeouts and socketpair
flags (-18), signals and EINTR (-19), the kernel's users (-20), per-fd
terminals (-21), the `slicc.libc` marker in every binary (-22), so
slicc-kernel gives it EINTR semantics, real signal masks (-28,
slicc-kernel ≥ 1.88.0), and a `ppoll` that takes pollfds asking for no
events (-29). OpenSSH's client loop blocks SIGWINCH, SIGINT, SIGTERM
and friends and waits in **ppoll** with its unblocking mask, passing events-0
pollfds for idle channels. Since 10.6.0-8 that's the libc's `ppoll`, whose
wait is atomic (`slicc.sigmask_poll`), so a signal that arrives while ssh is
busy is handled at the next wait instead of waiting out its timeout.
10.6.0-7 used OpenSSH's own openbsd-compat `ppoll` on top of `pselect`,
because -28's libc `ppoll` refused events-0 pollfds (ENOSYS); 10.6.0-6 and
older ignored the mask.

## Not in v1

`sshd`, PKCS#11, security keys, Kerberos, PAM, SELinux. `ProxyCommand` /
`ProxyJump` / `KnownHostsCommand` / `SSH_ASKPASS` (see above).

Recipe: [homescoop/packages/wasix-openssh](https://github.com/ai-ecoverse/homescoop/tree/main/packages/wasix-openssh).
