# Negative proof (wasix-openssh)

## 10.7.0-1: before wasix-sysroot -54

- `cert/progress.mjs` runs the published 10.7.0-1 next to the candidate, at a terminal: `scp ... &` draws its progress over the shell's line, because its libc says that every job is in the foreground.
- `cert/marker.mjs` fails on 10.7.0-1: its binaries are linked against wasix-sysroot -48.

## 10.6.0-16: before OpenSSH 10.7

`cert/release.mjs`, `cert/portable.mjs` and `cert/config.mjs` run the published 10.6.0-16 next to the candidate, in the same kernel and against the same sshd. 10.6.0-16:

- says OpenSSH 10.6p2, and makes an Ed25519 key when `ssh-keygen` gets no `-t`;
- has no `mldsa87-p384` keys;
- copies with `scp -O` when `SSH_SCP_LEGACY_DISABLE` is set;
- exits 0 from `scp -p` when it couldn't set the local file's mode;
- goes on without a `KnownHostsCommand` it can't run.

## 10.6.0-15: an idle session ignores SIGTERM, SIGHUP and ^C (homescoop#2866)

`cert/idle.mjs` runs the published 10.6.0-15 next to the candidate, in the same kernel and against the same sshd. ssh blocks SIGHUP, SIGINT, SIGQUIT and SIGTERM and waits in `ppoll` without a timeout, with a mask that unblocks them. On wasix-sysroot -45 that wait didn't see them: 5 s after each signal, and after ^C and ^\ at the terminal, -15 is still running and needs SIGKILL. A resize does reach an idle -15, because ssh doesn't block SIGWINCH, so the resize rows are coverage.

`cert/prompt.mjs`: when the calling shell ignores SIGINT, -15 (OpenSSH 10.6p1) stays at a passphrase prompt after ^C. 10.6p2 ends it.

`cert/portable.mjs`: -15 says OpenSSH 10.6p1 and has no `ssh-mldsa44-ed25519` in its default CA signature algorithms.

## 10.6.0-15: OpenSSL 3.5.10, a spec that grows the heap (homescoop#2461, #1606; 2026-12-19)

The published 10.6.0-14 was run with `cert/ci.sh` against this branch's `grow.mjs`, `heap.mjs` and `openssl.mjs` and its `recipe.yaml`. The host was a macOS sshd on slicc-kernel 1.195.29, with `HOME` set to a `mktemp -d` directory.

- **#2461, `openssl.mjs`:** FAIL: `ssh -V reports OpenSSL 3.5.9, recipe.yaml links wasix-openssl 3.5.10-1 (homescoop#2461): OpenSSH_10.6p1, OpenSSL 3.5.9 29 Sep 2026`. -15 links wasix-openssl 3.5.10-1.
- **#1606, `grow.mjs`:** this is coverage, not a fix, so it passes on -14 as well. In each of the 3 `ls -1 <dir>/f_*` rounds over 50,000 files, sftp grew from 32,768 kB to 41,344 kB VmSize; the scp -r copy stayed at 32,768 kB. Both had rc 0, all 50,000 names and 0 traps. On that host each listing took 35-43 s and the copy took 121 s.
- **#1606, `heap.mjs`:** the new rows send 64 MiB of random bytes down and up with `ssh -C`. They pass on -14 too: the sha256 matches on both sides, VmSize stays at 32,768 kB and there are 0 traps.

## 10.6.0-14: the `system()` child’s signal mask

`cert/spawn.mjs` compares the published 10.6.0-13 with the candidate on slicc-kernel 1.195.29, using the same loopback sshd. OpenSSH calls `system()` when preparing its X11 helper, not for `LocalCommand`. The cert supplies a guest `sh` that reads the blocked and ignored signals at entry, writes them to stderr (ssh has already redirected its local stdout), then exits 7 without contacting a display. `system()` temporarily blocks SIGCHLD in the parent and requests the **original** mask for the child.

The negative requires `INT/QUIT default; SIGCHLD blocked` from -13 rather than the candidate’s `INT/QUIT default; SIGCHLD clear`. Both must skip the subsequent X11 lookup and propagate the remote command’s exit 23. Failure to start the helper is not a negative result. The `scp` and `sftp` null-attribute controls must pass on **both** builds: their `ssh` child records the host key at the path from its environment and transfers the expected file contents.

## 10.6.0-7: openbsd-compat ppoll, not the libc's (-8, homescoop#394)

`ppoll.mjs` against the published 10.6.0-7 (`cert/ci.sh`, local sshd + paramiko, 2026-10-16): FAIL on its first check, `ssh.wasm still carries the openbsd-compat ppoll`. The other lines pass the same way with -7, since its compat `ppoll` (`pselect` with the mask) behaves like -29's libc `ppoll`, so this is a toolchain refresh. The reason -7 needed the compat copy: -28's libc `ppoll` returned ENOSYS for the events-0 pollfds ssh passes for idle channels. Every session ended with `poll: Function not implemented` (#386). -29 accepts those entries, and 10.6.0-8 links it.

## 10.6.0-5 (wasix-sysroot -18) against the 10.6.0-6 cert

`node packages/wasix-openssh/cert/run.mjs --tarball ai-ecoverse-wasix-openssh-10.6.0-5.tgz`
on slicc-kernel 1.51.0, 2026-10-11 (10.6.0-6 passes all four specs on the same host):

- `checklist.mjs` FAIL: `ssh -G` says `user user`, `~` is not root's `/root` (-18's
  libc faked uid 1000 `user` with `/home/user`; the cert used to fake `HOME` to match).
- `marker.mjs` FAIL: `scp.wasm: slicc.libc undefined` (no libc generation marker before -22).
- `users.mjs` FAIL: as root, `ssh -G` reports `user user`.
- `winsize.mjs` FAIL: `Host key verification failed` before the first prompt (the
  wrong `~` hides root's `known_hosts`/config).

Also: with wasm-git 2.55.0-13 (before the credential shims) `git -C <clone> log`
exits 128 on a root-owned clone (git sees uid 1000 vs owner 0); the cert uses
wasm-git 2.55.0-15 and wasm-bash 5.3.0-13.

Recorded against known-bad builds once the host-node harness (`cert/run.mjs`)
is green on a good tarball.

## Planned cases

1. **Empty wasm** — `prove-negative.mjs` / zero-byte `bin/ssh.wasm` → kernel run
   fails before any dial.
2. **No uplink** — host sshd listening but kernel uplink unset → resolve/dial
   failure, non-zero `ssh`.
3. **known_hosts mismatch** — after `accept-new`, replace host key → `ssh`
   refuses (non-zero), no session.
4. **PTY ^C (kernel#247)** — on a good build this is the *documented* broken
   behaviour (local INTR), not a packaging regression. Re-record when
   slicc-kernel clears ISIG via `tty_set`.

Fill in commands and logs after the first passing CI/host-node run.

## 10.6.0-7: negative 10.6.0-6 (wasix-sysroot -22 → -28)

`marker.mjs` on published 10.6.0-6: every `bin/*.wasm` carries `slicc.libc` = `wasix-sysroot 2025.9.30-22`, under the new floor of 28. The -28 behaviour (ssh's ppoll with its unblocking signal mask, atomic through slicc-kernel ≥ 1.88.0) is exercised by `winsize.mjs` (SIGWINCH → window-change in `ssh -t`) and the PTY ^C row. The race it closes is the sysroot's r28w window case.

## 10.6.0-12: key comments and coverage (homescoop#1050, #1052; 2026-10-20)

- **#1050, `hostname.mjs`:** fails on the published 10.6.0-11. Its ssh-keygen writes `root@wasmer.sh` (the issue's repro, slicc-kernel 1.93.0 and 1.123.1), because wasix-sysroot -34's `gethostname()` answers Wasmer's built-in name. -12 is built on -39, where uname takes the node name from `HOSTNAME` and falls back to `slicc` (#1117).
- **#1052, `crypto.mjs`:** this is coverage, not a fix. It passes on 10.6.0-10 and -11 as well (the issue's report), and it guards the openssl, zlib and sysroot paths from here on.

## 10.6.0-13: a sized heap, one README, the right sysroot in the docs (homescoop#1425, #1446, #1426; 2026-10-21)

`bash packages/wasix-openssh/cert/ci.sh --tarball ai-ecoverse-wasix-openssh-10.6.0-12.tgz` (macOS host sshd, slicc-kernel 1.93.0 on Node). 10.6.0-13's local build passes all ten specs on the same host.

- **#1425, `heap.mjs`:** FAIL on its size check: `keygen: … VmSize peak 9216 kB`. -12 links an 8.75 MiB initial memory (8 MiB of it the stack) with no `wasm:` sizing, and its processes grow to 9-14 MiB: ssh-keygen -t rsa -b 4096 9 MiB, 50 MiB down 10 MiB, `ssh -C` 13.8 MiB, scp 11.3 MiB. Every grow in a threaded bulk-memory module is a chance at slicc-kernel#1172's trap. The run had 0 traps on -12 as well, since that trap is a race. -13 links 32 MiB on wasix-sysroot -40, whose malloc uses the initial pages, and every process stays at exactly 32,768 kB.
- **#1446, `docs.mjs`:** FAIL: `the shipped README's "Built with" line names wasix-sysroot 2025.9.30-34, the package is built on 2025.9.30-39`. -12's build.sh copied the stale recipe-root README over `package/README.md`, so the tarball also had no `## 10.6.0-12` section.
- **#1426:** `scripts/test/recipe-docs.test.mjs` fails on -12's recipe.yaml: its notes name wasix-sysroot 2025.9.30-34 and its build.sh pins -39. The test has a row with -12's exact text.

## 10.6.0-16: ChannelTimeout and ssh-mldsa44-ed25519 host certificates (homescoop#2909; 2026-12-23)

Both rows run the published 10.6.0-15 (OpenSSH 10.6p1) in the same kernel as the build:
- **`timeout.mjs`:** 10.6p1 cuts the timeout's deadline to a full second and doesn't sleep from there to the timeout, so four idle sessions use a second or more of CPU time while they wait. 10.6p2 sleeps until the deadline.
- **`ca.mjs`:** 10.6p1's default CASignatureAlgorithms has no `ssh-mldsa44-ed25519`, so -15 refuses a host certificate that such a CA signed.
