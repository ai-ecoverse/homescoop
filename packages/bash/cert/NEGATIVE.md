# Negative proof (bash)

**Date:** 2026-10-10
Patches: see `cert/meta.json`. Not in `scripts/ci-certified.json`.

**5.3.0-15 and 5.3.0-16 were never served by npm.** 5.3.0-15's publish (sha256 7aba06d1…) was left staged (npm/cli#9889: E409 on retry, `npm stage list` empty, 404 after an hour); 5.3.0-16 (b1fdaa47…, the same build re-issued) went the same way at about 00:01Z on 2026-10-11, while other packages published in that window were served within minutes. Both numbers are burned. 5.3.0-17 is that certified build re-issued again with only the version changed (package.json, and the README's patch-list heading and note). Where this file says 5.3.0-15, the measurements apply to 5.3.0-17 unchanged.




## Self-kill is a plain exit (published 5.3.0-17, slicc-kernel#422)

`selfkill.mjs` (homescoop shim test `shims/slicc/test/selfkill.test.mjs` for the C side): 5.3.0-17's `kill(getpid(), sig)` runs the default action in the program (`exit(128 + sig)`), so the kernel reports `kill -TERM $$` as `{ status: 143 }` with no signal for `wait`, and status 143 for `sync.run` (slicc-jsh#97); it cannot be told from `exit 143`.

## The line after a late ^C: 5.3.0-14 (and 5.3.0-13)

A ^C that slicc-kernel handed over late (readline only noticed it when more input arrived) made -14 free the *next* line: bth's 1.47.1/1.47.3 cert lost 40-45 per 500 rounds. 5.3.0-13 runs it, but with what readline held from before the ^C glued on ("techo", "0echo"), or loses it.

The next-line phase alone, 40 rounds per build and kernel (fresh pty each; `true`, ^C 1..5 ms later, `echo nextN`):

| bash | slicc-kernel main 749ab1e (#303) | 1.47.1 |
| --- | --- | --- |
| 5.3.0-13 | 3 lost | 7 lost |
| 5.3.0-15 | 0 lost | 0 lost |

5.3.0-14 fails `cert/sigint-line.mjs`'s next-line phase (3/20).

On 1.47.1 (before slicc-kernel#303) 5.3.0-15 can still lose a line: a stray character is read before readline notices the late ^C. Measured: 2 of 120 next lines (0/40 in the table above; 1/60 over three local runs of the cert's 20-line phase; 1/20 in CI run 38085440941), and in the runs where it happens, 1 of 20. 5.3.0-13 lost 7/40 on the same kernel. The cert therefore runs on 1.48.3.

### Why `engines` asks for slicc-kernel ≥ 1.48.3

bth's cert of 5.3.0-15 (1300 rounds on 1.47.1, 500 on 1.48.3):

| slicc-kernel | 5.3.0-13 shell exits | 5.3.0-15 shell exits |
| --- | --- | --- |
| 1.47.1 | 72 / 1300 | 108 / 1300 |
| 1.48.3 | | 0 / 500 (no partial command, no lost line, no exit) |

On 1.47.1 every extra -15 exit is in that kernel's race-(b) window: -15 correctly drops the truncated line, and the shell then hits the kernel's EOF race and exits. 1.48.3 is the first kernel with race (b) fixed and slicc-kernel#303, and there -15 is clean. So 5.3.0-15 declares `engines.slicc-kernel` `>=1.48.3` rather than trade fewer partial commands for more shell exits on older kernels.

## ^C while readline echoes the accepted line: 5.3.0-13

`cert/sigint-line.mjs` on 5.3.0-13, slicc-kernel 1.44.0 Node entry. 2 of 3 runs failed within the first rounds:

```text
AssertionError [ERR_ASSERTION]: round 3: a partial line ran:
bash: leep: command not found
```

`shell_getc` had taken `s` from readline's line when `QUIT` threw to the top level. readline's line and index survived, so the next parse ran the rest. On a longer line it can merge with the next one (`lecho: command not found`).

## Process credentials: 5.3.0-12 (H1, homescoop#207)

`cert/users.mjs` on the published 5.3.0-12, slicc-kernel 1.44.0 Node entry. Its shims answer uid 1000 for everyone, so root is uid 1000 and its prompt names whoever `/etc/passwd` lists as 1000:

```text
+   'UID=1000 EUID=1000 GROUPS=1000 0 HOME=/root USER=root',
+   'prompt=cone $',
-   'UID=0 EUID=0 GROUPS=0 HOME=/root USER=root',
-   'prompt=root #',
```

## /dev/tcp: the fork-profile build (5.3.0-9 as first built, and 5.3.0-8)

bash linked the `fork` shim profile, which has no `slicc_socket.c`, so
connect() and getaddrinfo were Emscripten's (WebSocket SOCKFS). `cert/net.mjs`
fails at the first case (slicc-kernel 1.30.0, Node entry):

```
proxy round trip rc=1 stderr=bash: connect: Host is unreachable
```

Every target fails the same way: 127.0.0.1, `$(hostname)`, the refused
port, an unknown name and the tailnet name. With the `netfork` profile they
give the round trip, "Connection refused" and "Name does not resolve".

## exec keeps the pid (slicc-kernel#99/#176)

bash 5.3.0-7 (spawn + `execWait` shim) fails `cert/checklist.mjs` at the
first exec case (`exec bash: $$/$PPID 1002 1001 != 1001 1`). The shim-only
proof on 1.26.6 is `shims/slicc/test/exec.test.mjs`.

## umask (5.3.0-10)

Emscripten 4.0.23 implements `__syscall_umask` in wasm (a weak definition in
`emscripten_syscall_stubs.c`), so 5.3.0-8/-9 no longer import
`env.__syscall_umask`, the import slicc-kernel wraps (kernelUmask, #208).
`cert/umask.mjs` against the published 5.3.0-9 on slicc-kernel 1.35.1:

```text
AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
+ '644\n0022\n'
- '600\n0077\n'
```

(`umask 077; : > f` creates 644, and the kernel still has 0022.) 5.3.0-10
restores the import (shims/slicc/slicc_umask.c + slicc-fork.js). The import
lists of -9 and -10 differ only in `env.__syscall_umask`; of -7's
`__syscall_*` imports, -10 lacks socket/connect/sendmsg/getpeername/poll
(handled by the slicc socket shim since -9) and pipe2 (unimplemented in
4.0.23's C stubs; musl falls back to pipe + fcntl FD_CLOEXEC; cert/pipes.mjs
passes on -9 and -10).

## 5.3.0-11 (write boundaries), slicc-kernel 1.35.1 Node entry

`cert/writes.mjs` on 5.3.0-10 (emscripten 4.0.23 stock `doWritev`, one `FS.write` per iovec):

```
AssertionError [ERR_ASSERTION]: bash -c "echo one": writes ["one","\n"]
```

5.3.0-7 (an emscripten whose `doWritev` gathered the iovecs) passes the same spec.

## 5.3.0-11 (job control), slicc-kernel 1.35.1 Node entry

`cert/jobs.mjs` on 5.3.0-10 fails on the first ^C. The ^C is echoed, but `sleep 30` keeps running and the next line is typed into it:

```
AssertionError [ERR_ASSERTION]: step {"expect":"\\$ ","timeoutMs":5000}
```

The bisect used slicc-kernel's #240 tests (`test/unit/terminal.test.mjs`), ported to the published kernel, 3 runs each. Columns: typed at once / ^Z x 8 / 0-20-50 ms.

| bash | typed at once | ^Z x 8 | 0/20/50 ms |
| --- | --- | --- | --- |
| 5.3.0-7 | 3/3 | 3/3 | 1/3 |
| 5.3.0-8, -9, -10 | 0/3 | 0-1/3 | 0/3 |
| 5.3.0-7's own sources rebuilt with emscripten 4.0.23 | fails like -8 | | |
| 5.3.0-11 | 3/3 | 3/3 | 1/3 (test race, fixed in #242's test) |

With only jobs-parent-terminal.patch, `kill -KILL %1` on a job stopped before it ran left it "Stopped" until the shell's next fork (kst2: 3-6 of 8). The kernel reported the death correctly (thr_r99i6mnbaf's trace). The SIGCHLD arrived a few ms after `kill`, at a kernel call inside `notify_of_job_status`, which holds SIGCHLD with a bare `queue_sigchld++/--` and dropped it. A debug build showed the handler running with `queue_sigchld=1`. In 5.3.0-12, jobs-notify-unqueue.patch fixes that: the #240 port gives typed at once 3/3, ^Z x 8 3/3, and kst2 0 failures in 24 rounds. The 0/20/50 ms test's remaining 1/3 is the test race fixed in slicc-kernel #242's test (a queued `jobs` flushed by the next ^C). `cert/jobs.mjs` (now with `kill -KILL` and no SIGCONT, expecting "Killed") fails on the published 5.3.0-11 (58cdd390) at that step. On a ^C 0 ms after the line is read, 5.3.0-10 delivers 0/5 and 5.3.0-11 3/5; at 100 ms and later both deliver 5/5. `cert/jobs.mjs` (^C and ^Z right after the shell has echoed the line, 20 each) passes on 5.3.0-11 and on 5.3.0-7.

### 5.3.0-12: the fork window
In CI, 58cdd390's successor lost the first ^C of `cert/jobs.mjs`. A key that reaches the shell while it is still forking, or the child before it has set itself up, went to a handler that only records it: the shell's own `sigint_sighandler`, or its ignored SIGTSTP. Locally, with ^C or ^Z right after the shell echoed the line, 20 rounds per run:

| build | ^C | ^Z |
| --- | --- | --- |
| 5.3.0-11 (published) | 19/20 | 20/20 |
| parent hand-off and unqueue only | 18-19/20 | 19/20 |
| 5.3.0-12 (record and pass on; exec shim acts on a pending one) | 80/80 | 80/80 |
| 5.3.0-7 | 60/60 | 60/60 |

5.3.0-12 also passes slicc-kernel's three #240 tests (ported) 3/3 each, ^C to subshell and builtin jobs 5/5, and kill-after-early-^Z with 0 failures in 48 rounds.


## 5.3.0-19: ulimit (homescoop#178, 2026-10-16)

`ulimit.mjs` against the published 5.3.0-18 (slicc-kernel 1.73.2, the cert kernel): FAIL, as root. `ulimit -S -n 64` is refused with `cannot modify limit: Operation not permitted`, and so is every other change: `-S -c 0`, `-H -n 1024`, and even `-S -n 5000` over the hard limit, which should be `Invalid argument`. stdout shows 4096 at every step. Emscripten's libc compiles `__syscall_prlimit64` in as a stub that refuses any new limit with EPERM and never asks the kernel. 5.3.0-19 links the shims' `__syscall_prlimit64` and passes.

## 5.3.0-19: 40 symlink follows in redirections (homescoop#611, 2026-10-16)

`symloop.mjs` against the published 5.3.0-18: FAIL at its first assertion, because `bin/bash`'s `FS.lookupPath` still has `nlinks < 40`. That release predates `scripts/emsdk-patches/libfs-symloop.patch` (#603). With that check switched off, the 40-link case fails: `bash: line 1: /tmp/s40/l0: Symbolic link loop`, rc 1. 39 links work. 5.3.0-19 is built with the patch.

## 5.3.0-20: no DWARF, no build paths (homescoop#908; 2026-10-17)

`node scripts/check-no-debug.mjs bash` (host-run's #908 check) fails on the published 5.3.0-19: 1 file(s) ship 3,201,734 bytes of DWARF.

The published 5.3.0-19 also has 7 occurrence(s) of the CI build directory `/tmp/homescoop-work` in bin/bash.wasm (`__FILE__` strings and DWARF), so the bytes depend on where it was built.

5.3.0-20 is built with `-ffile-prefix-map` (the checkout as `/src`, WORK as `/build`, PREFIX as `/prefix`), and host-run strips every wasm module, archive and object with `llvm-objcopy --strip-debug`. The name section stays, and check-no-debug asserts that no other section is lost. The package code is unchanged, so its specs pass on 5.3.0-19 too; the negative is the #908 check.

## cert/siginherit-tree.mjs (was cert/k122/siginherit.mjs, an extra kernel row on 1.122.0; homescoop#973, slicc-kernel#967)

On 1.122.0 the kernel reports inherited ignores before constructors run, so `cert/siginherit-tree.mjs` has no lenient branch. The published 5.3.0-19 fails it:

```text
AssertionError: the child bash shows the inherited SIGPIPE ignore, and no TERM trap: ""
```

5.3.0-20 passes. The child shows `trap -- '' SIGPIPE`. A grandchild under `trap '' PIPE INT` shows both. An ignore set in a finished subshell is not inherited.

## A ^C while bash forks, with the child's setpgid held (homescoop#1230)

`test/fork-sigint.mjs` (the `ci` check) on slicc-kernel 1.129.0, which has `setTestSyscallHook` but not slicc-kernel#1146's fix (users enforce, 2026-10-19):

```text
wasm-bash 5.3.0-20: AssertionError: round 1: [child forked, bash exit, "after" printed] … actual [true, 130, false], expected [true, null, true]
wasm-bash 5.3.0-19: 3 rounds … bash keeps the terminal and reads its next line
```

On 1.130.2 (the fix), both 5.3.0-19 and -20 pass, so this is the regression guard. The kernel's own row (`test/integration/settling-inherited.test.mjs`) fails the same way on 1.129.0 with -20.

## 5.3.0-21: a ^C never interrupts a loop of builtins (homescoop#1236)

`cert/builtin-loop-sigint.mjs` against the published 5.3.0-21 (slicc-kernel 1.130.2, users enforce, 2026-10-20) fails:

```text
browser-cert: FAIL packages/bash/cert/builtin-loop-sigint.mjs
AssertionError [ERR_ASSERTION]: i=0; while ((i<50000000)); do ((i++)); done; echo after=$i: a ^C 300 ms in didn't bring bash back to its prompt
```

The loop makes no kernel call, so the SIGINT stays pending until it ends. 5.3.0-22's `quit-signal-poll.patch` sleeps 0 ms through the shim every 1024 `QUIT`s; the kernel delivers the SIGINT on the way back, and bash throws to the top level. 5.3.0-22 passes every spec on 1.130.2.

## 5.3.0-23: shim drift (homescoop#1491; 2026-10-20)

5.3.0-23 links the updated `shims/slicc`: a failed posix_spawn `open()` file action returns its errno (#1302), an empty `envp` stays empty, getaddrinfo reads `/etc/hosts` first (#580), `slicc-env.js` builds the environment from the kernel's values only, and on kernels that don't answer uname(2) the node name comes from `/etc/hostname`, `HOSTNAME`, then `slicc`. On #1491, npm-parity found that the build differs from the published 5.3.0-22 in `THIRD-PARTY-NOTICES.md`, `bin/bash` and `bin/bash.wasm`, so this is a packaging bump. The package's own code is unchanged. `THIRD-PARTY-NOTICES.md` also gains the slicc-shims section that every wasm linking the shims now carries (homescoop#1388). The behaviour tests are `shims/slicc/test`'s spawn, resolve and uname tests.

## slicc-kernel 1.135.1: kill -INT $$ after trap - INT under an inherited INT ignore (homescoop#1113)

`cert/selfkill.mjs` (`--soft`) with the published 5.3.0-22 on slicc-kernel 1.135.1 (users enforce, 2026-10-20) fails 2 of its 20 assertions. Under `trap '' INT`, the child `bash -c 'trap - INT; kill -INT $$'` never returns, and the row's 20 s `kill -KILL` ends it, so the output is `i1\nrc=0\nrc=137\n` and not `i1\nrc=0\nrc=130\n`. The cause was in the kernel: the shim's reset of an inherited SIG_IGN never reached the kernel, which went on dropping the self-sent SIGINT (slicc-kernel#1258). slicc-kernel 1.136.8 (#1260) fixes it, and the same tarball passes there. It's the cert kernel now. GNU bash 5.3.15 prints `i1`, `rc=0`, `rc=130`.

## 5.3.0-22: env -i bash gets Emscripten's default environment (homescoop#1418)

`cert/env-i.mjs` (`--soft`) with the published 5.3.0-22 on slicc-kernel 1.136.8 (users enforce, 2026-10-21) fails 11 of its 16 assertions. `env -i bash -c 'echo "[$PATH] [$HOME] [$USER] [$LOGNAME] [$LANG]"'` prints `[/] [/home/web_user] [web_user] [web_user] [en_US.UTF-8]`, and `export -p` lists HOME, LANG, LOGNAME, PATH and USER besides HOSTNAME, OLDPWD, PWD and SHLVL: Emscripten's `getEnvStrings` defaults. 5.3.0-23 links `shims/slicc/slicc-env.js` (#1491), which builds the environment from the kernel's values only. It prints bash's own default PATH with the other four empty, and exports only HOSTNAME, OLDPWD, PWD and SHLVL.

## 5.3.0-23: a resize while bash writes Enter's CRLF leaves a cell of the accepted line on the output row (homescoop#2596)

`test/resize-enter.mjs` with the published 5.3.0-23 on slicc-kernel 1.205.2 (also 1.136.8; users enforce, 2026-12-18) fails its first round:

```text
AssertionError [ERR_ASSERTION]: round 1: resize to 80x25 while bash writes the Enter CRLF: the row under the accepted line must hold the command's 44 cells (LINES=25: readline saw the resize before the command ran) and nothing after them
"\r\n\r\u001b[K\rslicc:/home# printf '%044d\\n' $LINES >&2; : @\u001b[?2004l\r00000000000000000000000000000000000000000025\r\n\u001b[?2004hslicc:/home# "
+ '00000000000000000000000000000000000000000025@'
- '00000000000000000000000000000000000000000025'
```

After Enter's CRLF, readline handles the SIGWINCH in its accept-line cleanup: `rl_resize_terminal` calls `_rl_redisplay_after_sigwinch`, which clears the fresh row and draws the prompt and the accepted 45-cell line on it again. Turning bracketed paste off (`\e[?2004l\r`) puts the cursor back in column 0, and the command's 44 stderr cells leave the line's last cell, the `@`, behind. The controls (no resize, a resize while editing, `--noediting`) pass on 5.3.0-23. GNU bash 5.3 and 5.3.20 built natively on Linux 6.18 print the same bytes when the resize lands while the CRLF write is held by ^S flow control, so this is upstream readline 8.3 behaviour. 5.3.0-24's `readline-resize-after-accept.patch` only updates the screen size once `rl_done` is set, and passes all rounds and the controls.

## 5.3.0-25: a ^Z while a command substitution reads the terminal stops the next job (homescoop#1157)

`cert/tty-keys.mjs` (`--soft`) with the published 5.3.0-24 on slicc-kernel 1.136.8 (users enforce, 2026-12-19) fails 9 of its 34 assertions, all in the command-substitution rows. `x=$(head -n1); sleep 1; echo "rs=$? x=$x"`, then ^Z while head reads, then `hello` and Enter, gives this in all 3 rounds:

```text
^Zhello

[1]+  Stopped                    sleep 1
rs=148 x=hello
There are stopped jobs.
```

GNU bash 5.3.15 in a real pty (Python's `pty`, macOS) prints `rs=0 x=hello`: the ^Z goes to the shell's process group, where the shell and the command substitution both ignore it. The cause was `eval-tty-signals.patch`. It recorded a SIGTSTP from the moment bash had read a line until it read the next one, and make_child passed that SIGTSTP on to the next job. The patch dropped the record after a builtin, but not after a command substitution. A local build of 5.3.0-24 without the patch gives `rs=0 x=hello`.

slicc-kernel's settling now does the job the patch was written for. It is in 1.130.2, bash's engines floor, and in 1.205.3. A ^C, ^\ or ^Z typed while nobody reads the terminal goes to the foreground group, and is also parked: the next child that group starts gets it once the child has the terminal. A read of the terminal by that group drops the parked signal.

The local builds:

- The baseline is origin/main 9859520a, built on macOS with host-run.sh and emsdk 4.0.23.
- Each variant reverts one hunk in the build tree and relinks. A variant differs from the baseline only in that hunk and in bash's `.build` counter.
- Relinking with nothing reverted gives the baseline's bytes.

Without the whole patch:

- `cert/jobs.mjs` passes in full, the 20 ^C and 20 ^Z rounds after Enter and the builtin ^Z row included.
- The command-substitution row passes.

The patch's other two hunks only undid its own side effects:

- Without just the execute_builtin hunk, jobs.mjs's builtin row (`read x; sleep 1`) stops `sleep 1`, rs=148.
- Without just the hunk that restored SIG_IGN before the next read, a ^Z typed at the prompt after a job makes readline echo `^Z` and redraw the line.

5.3.0-25 drops the patch. It also drops `slicc_tty_sig_begin`/`slicc_tty_sig_end` from `jobs-parent-terminal.patch`: nothing calls them any more. Every spec passes on 1.136.8 and on 1.205.3. The ^Z, ^\ and ^C rows at the prompt are byte for byte what GNU bash 5.3.15 prints (PS1 `$ `).

## 5.3.0-26: ulimit through the kernel's resource limits (homescoop#655, 2026-12-21)

The published 5.3.0-25 on slicc-kernel 1.206.2 (and before on 1.206.0), run on the kernel's Node entry with users enforce, as root and as cone. The cert job's `cert/meta.json` `negatives` runs the same three specs in the browser.

- `ulimit.mjs` fails on its first row: `ulimit -S -n 64; bash -c 'ulimit -n'` prints 4096. 5.3.0-25's `__syscall_prlimit64` is the shims' table inside each process, so the kernel never sees the limit and a new bash starts at the default again. A fork keeps the table, so `$(ulimit -n)` and `( ulimit -n )` print 64, while a nested bash and `exec bash` print 4096. `-c 0` and `-v 100000` read back in the same shell, and a child bash shows `unlimited` for both.
- `ulimit-nofile.mjs` fails on its first row: under `ulimit -n 10` all 20 `exec N</dev/null` succeed (`opened 20`), `exec 12</dev/null` gives rc 0, and the `paste` child opens all 20 files.
- `ulimit-cpu.mjs` fails on its first row: `bash -c 'ulimit -S -t 1; while :; do :; done'` spins until the row's 15 s watchdog, which gives `rc=137` and `took 15 s`. Without the watchdog, `kernel.run` of the same loop never returns.
- Root's `ulimit -H -c unlimited` after `ulimit -c 100` is `Operation not permitted` on 5.3.0-25. Its hard limits only went down, root's too. 5.3.0-26 lets root raise them, and a user gets EPERM, as on Linux.
- `k205-13/floor.mjs` (replaced in 5.3.0-27, which starts on 1.205.13 again): 5.3.0-25's engines are `>=1.130.2`, so its first assertion fails. A local 5.3.0-26 build passes it on 1.205.13: `bash --version`, `bash -c`, `sh -c` and `bin/bash` run by path are refused with rc 126 and `needs slicc-kernel >=1.206.2; this kernel is 1.205.13`. Under `emscripten: 'kernel'`, 1.205.13 would also refuse the module itself, because it doesn't provide `env.__syscall_prlimit64` or `env.slicc_sigaction_js`. Its glue answers the default bodies: ENOSYS, and -52 from the hook.

The override, checked with a small program linked against the `cli` shim archive, on 1.206.0 and 1.205.13:

- with `packages/bash/slicc_prlimit.c`, `-Wl,--wrap=__syscall_prlimit64 -Wl,--wrap=prlimit` and `slicc-prlimit.js`, the module imports `env.__syscall_prlimit64`. A spawned child sees the parent's `setrlimit(RLIMIT_NOFILE, 64)`, and the eighth open under a limit of 10 is EMFILE;
- without them, as every other package links the shims, the module has no such import, the child sees 4096, and all 20 opens succeed.

## 5.3.0-26: a trap takes effect before bash's next system call (homescoop#2738, 2026-12-21)

`trap-window.mjs` with the published 5.3.0-25 on slicc-kernel 1.206.2, on the Node entry with users enforce. A JS probe spawns `bash -c`, waits for `before` on its stdout, waits 100 ms more and sends SIGTERM. bash is then 1 s into a loop on `$EPOCHREALTIME` that makes no system call, so the kernel hasn't heard about the trap yet:

| row | 5.3.0-25, root and cone | 5.3.0-26 |
| --- | --- | --- |
| `echo before; trap "" TERM; <loop>; echo after` | `before`, 143 (SIGTERM) | `before`, `after`, 0 |
| `echo before; trap "echo caught" TERM; <loop>; echo after` | `before`, 143 (SIGTERM) | `before`, `caught`, `after`, 0 |
| `trap "" TERM; echo before; trap - TERM; <loop>; echo after` | `before`, `after`, 0 | `before`, 143 (SIGTERM) |

Emscripten's `__sigaction` writes `__sig_actions` in wasm memory. The kernel reads it back through `slicc_sig_mask` only at the program's next kernel call. So it applied the old disposition: the default action in the first two rows, and the ignore from before `echo before` in the third. 5.3.0-26 calls `slicc_sigaction_js(sig)` after each successful sigaction that sets an action, and the kernel reads the new disposition before sigaction returns.

How `packages/bash/slicc_sigaction.c` is linked, checked with a small program run under node, with a stand-in `Module.sliccKernel.sigaction` that counts the calls:

- With only `-Wl,--wrap=__sigaction`, `signal()`, `bsd_signal()` reach the hook, but `sigaction()` and `siginterrupt()` don't. Emscripten's `sigaction` is a weak alias of `__sigaction` in the same object, so a call to it never goes through the wrapped symbol, and bash's `trap` calls `sigaction`.
- With `-Wl,--wrap=__sigaction -Wl,--wrap=sigaction`, which is what bash links, each of `sigaction`, `signal`, `bsd_signal` and `siginterrupt` calls the hook once. A query (`sa` NULL) and a failing call (signal 99, EINVAL) don't call it. `signal` calls `__sigaction`, so it needs no wrap of its own, and a wrap of it would report twice.
- Without the file, the hook is never called.

## 5.3.0-27: bash starts on kernels from 1.130.2 again (slicc-bios#2876, 2026-12-22)

`in-place-update.mjs` with the published 5.3.0-26 on slicc-kernel 1.205.13 (Node entry, users enforce; also a `negatives` row in `cert/meta.json`, in the browser). 5.3.0-25 runs, an interactive bash starts from it, and 5.3.0-26 is moved into its place. Then the first new shell fails:

```text
a new bash -c: rc 126 "bash: @ai-ecoverse/wasm-bash@5.3.0-26 needs slicc-kernel >=1.206.2; this kernel is 1.205.13\n"
```

1.130.2 gives the same with its own version. On 1.206.2, 5.3.0-26 passes.

5.3.0-26 with only its engines edited to `>=1.130.2`, on 1.205.13 and on 1.130.2:

- `in-place-update.mjs`, `trap-signal.mjs` and the trap specs that 5.3.0-25 passes there pass, so nothing but the engines kept bash from starting.
- `old-kernels/ulimit.mjs` fails on its first row. The kernel's glue answers `env.__syscall_prlimit64` with ENOSYS, and `slicc_prlimit.c` passed that on: `ulimit: open files: cannot get limit: Function not implemented`. 5.3.0-25 passes the spec on both kernels, and 5.3.0-27 falls back to the same per-process table.
- `trap-window.mjs` fails, as with 5.3.0-25: those kernels have no sigaction hook, so they learn of a trap at bash's next system call. `trap-signal.mjs` makes that system call first.
- Under `{ blocking: 'async', emscripten: 'kernel' }`, 1.205.13 still can't start the module, rc 126: `bash: cannot start: the kernel's Emscripten runtime does not provide env.__syscall_prlimit64, env.slicc_sigaction_js`. 1.206.2 starts it. 1.130.2 has no such mode, ignores the option and runs the glue.

`k130-1/floor.mjs` with 5.3.0-26 fails its first assertion: its engines are `>=1.206.2`, not `>=1.130.2`.

## 5.3.0-28: GNU's official patches bash53-001 to bash53-020 (homescoop#2803, 2026-12-22)

`official-patches.mjs` and `official-patches-tty.mjs` with the published 5.3.0-27 on slicc-kernel 1.206.2 (Node entry, users enforce; also two `negatives` rows in `cert/meta.json`, in the browser). The expected output is GNU bash 5.3.20's, built from the same tarball and the same 20 patches on macOS. A native 5.3.0 without the patches prints 5.3.0-27's bytes in every pty row.

5.3.0-27 fails 12 of 24 rows of `official-patches.mjs`, the same six as root and as cone:

| row | 5.3.0-27 | 5.3.20 |
| --- | --- | --- |
| `$BASH_VERSION` | `5.3.0(1)-release` | `5.3.20(1)-release` |
| 001: `set -o posix; … (sleep 0.6; exit 5) & wait -n $!` | returns at once, rc 0 | waits, rc 5 |
| 003: `((i=$x,a[b[i]]))` | `b\[i\]: arithmetic syntax error` | rc 1, as `i=0` asks |
| 007: `echo hi >o1 2>${ echo o2; }` | the shell's stdout stays on `o1`, so nothing more is printed | `o1` holds `hi`, stdout comes back |
| 011, 014: a mapfile callback that runs `unset a` | the array is gone | `a=([2]="3")` |
| 011, 014, when the callback also makes a new array | the array is gone, or `RuntimeError: table index is out of bounds` in `bind_array_element` | `a=([5]="6")` |

It fails 8 of 12 rows of `official-patches-tty.mjs`, the same four as root and as cone:

- 017: `€ ` and its escape sequence are drawn twice, the second time over `test`;
- 018, vi mode: Escape after a paste prints `35;1m(cmd)` without the start of its escape sequence;
- 018, a prompt of 300 wrapped rows: `RuntimeError: memory access out of bounds` ends bash;
- 020: after 40 to 100 columns the prompt is drawn twice, and four backspaces leave the cursor inside it.

These rows pass on 5.3.0-27 too, so they only guard the patched code:

- 002: `shm_open` refuses the name bash gives it, because it holds a slash, and bash falls back to the temporary file it now makes at once.
- 005: a native 5.3.0 crashes in `strlen(NULL)`. In wasm, address 0 can be read, so 5.3.0-27 runs an empty trap and still ends with 130.
- 008: the patch is a speedup. The results are the same.
- 009: a ^C 0 to 39 ms into a reverse i-search, 40 fresh shells, never broke 5.3.0-27.
- 010 and 012: a native 5.3.0 runs the parent's EXIT trap in 10 of 10 subshells killed as they start. 5.3.0-27 never did: 450 kills in steps of 0.2 ms, and one with the child held for 400 ms at each of ten kernel calls after the fork.
- 013: the old comparison was undefined behaviour that this compiler didn't exploit.

## 5.3.0-29: musl's current regcomp (2026-12-22)

`regcomp.mjs` with the published 5.3.0-28 on slicc-kernel 1.206.2 (Node entry, users enforce; also a `negatives` row in `cert/meta.json`, in the browser) fails 1 of its 12 rows:

```text
q=?; for i in {1..18}; do q+=$q; done; re=a$q; [[ a =~ $re ]]; echo $?
```

5.3.0-28 prints `invalid regular expression` and 2, 5.3.0-29 prints 0. With 17 doublings both print 0. 5.3.0-28 links the regcomp of Emscripten 4.0.23's libc, and 5.3.0-29 uses musl's current regcomp. The other 11 rows pass on both.

The build checks which one bash.wasm holds: `scripts/musl-regcomp.sh check` on 5.3.0-28's bash.wasm fails with `musl current regcomp 0 time(s), want 1; Emscripten libc regcomp 1 time(s), want 0`.

## environ.patch (homescoop#1157)

`cert/environ.mjs` (`--soft`) on a local build of 5.3.0-24 with only `environ.patch` reverted (slicc-kernel 1.136.8) fails 4 of its 7 assertions. Emscripten calls `main(argc, argv)`, so bash's `env` argument is not the environment, and bash starts with no variables from it:

```text
bash -c (FOO, BAR from the kernel)  [] [] [unset]; printenv FOO BAR rc 1
bash's HOME USER PATH LOGNAME        "" "" /usr/local/bin:/usr/local/sbin:/usr/bin:/usr/sbin:/bin:/sbin:. ""
printenv's                           /root root /usr/local/share/pnpm/bin:/usr/local/bin:/usr/bin:/bin root
a child bash                         a=[] b=[] d=[unset] e=[unset] f=[unset]; bash: line 1: f: command not found
```

FOO and BAR from the kernel are empty, and printenv FOO BAR in bash's child fails. HOME, USER and LOGNAME are empty and PATH is bash's built-in default. A child bash gets neither `FOO=one` nor `export A`, nor an exported function. The published build passes.

## pipestatus-restore-null.patch (homescoop#1157)

`cert/pipestatus.mjs` (`--soft`) on a local build of 5.3.0-24 with only `pipestatus-restore-null.patch` reverted fails 2 of its 10 assertions. The failures are in bash -c after a first `x=${ :; }` and in `PROMPT_COMMAND=: bash --norc -i`: `a=[] b=[] c=[] d=[]`. In both, the parser state or function substitution saved PIPESTATUS before it existed and put back a NULL array, which set_pipestatus_array never fills again. GNU bash 5.3.15 prints the same four empty arrays in both cases, so this is an upstream bug and not WASI-specific. Without PROMPT_COMMAND and without the first `${ :; }`, the reverted build and GNU bash give `[1 0] [3 4 0] [0] [1 0]`, like the published build.

## The rows added for #1157's coverage comments

- `cert/builtin-loop-sigint.mjs` (`--soft`) with the published 5.3.0-21 on 1.136.8 fails 8 of 12. Besides the two untrapped rows already known:
  - `trap 'echo got; n=1' INT` and a ^C in `while ((n==0)); do :; done` never print `got` (the step times out);
  - in bash -c, a SIGINT from `(sleep 0.5; kill -INT $$) &` never runs the trap: rc 137 with no output at the row's 20 s kill -KILL.

  The `kill -TERM` row passes on 5.3.0-21 too, since the kernel applies a default action to a busy program itself.
- `cert/selfkill.mjs`'s foreground row with the published 5.3.0-19 (no inherited-ignore hook) on 1.136.8 prints `caught` and `i3`. Then `bash -c 'kill -INT $$; echo i4'` never returns, until the row's 20 s kill -KILL: rc 137, `caught\ni3\nrc=0\n`. 5.3.0-20 and later print `i3 rc=0 i4 rc=0`, as GNU bash 5.3.15 does.
- `cert/env-i.mjs` (`--soft`) with the published 5.3.0-22 on 1.136.8 fails 20 of 28:
  - `env -i bash -c cd` says `cd: /home/web_user: No such file or directory`;
  - after `unset HOME` a child bash has `HOME=/home/web_user`;
  - with PATH=/, `env -i bash -c env` can't find env.

  The meta's wasm-coreutils pin moves from 9.12.0-5 to 9.12.0-18, since 9.12.0-5's `env` still printed Emscripten's placeholders.
- `cert/k130-1/floor.mjs` (`--soft`, extra kernel 1.130.1) with the published 5.3.0-20 (engines >=1.48.3) fails all 10. Its engines are `>=1.48.3`, and bash --version, bash -c and sh -c run with rc 0. 5.3.0-24 and -25 are refused with rc 126 and `bash: @ai-ecoverse/wasm-bash@<version> needs slicc-kernel >=1.130.2; this kernel is 1.130.1`.

  The glue run by path (`/node_modules/@ai-ecoverse/wasm-bash/bin/bash --version`) isn't refused there. The kernel checks engines for commands by name only, so glue by path passes under users enforce on 1.130.1.

## 5.3.0-30: time zones and a current libc, against the published 5.3.0-29

- `cert/timezone.mjs` on 5.3.0-29: bash ignores `TZ` and shows every time in the zone of the computer. On a computer in Germany, slicc-kernel 1.220.0, 9 of the 10 rows differ, and `TZ=Asia/Tokyo printf '%(%F %H:%M %z)T' 1766534400` gives `2025-12-24 01:00 +0100` instead of `2025-12-24 09:00 +0900`. On a computer in UTC the rows for UTC and for an empty `TZ` pass.
- `cert/libc.mjs` on 5.3.0-29: `musl-qsort: FAIL bin/bash.wasm`, since 5.3.0-29 has the `qsort` of Emscripten 4.0.23. Its rows about globs, `compgen`, `printf %a`, signals and named pipes pass there; they keep `configure`'s answers as they were.
