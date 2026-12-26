# Can sudo-rs run as SLICC's sudo?

**Policy code, yes; system sudo, not as shipped.** A WASIX command built from sudo-rs **v0.2.15** parsed policy and returned real `Sudoers::check` judgements inside an unmodified SLICC kernel. The upstream `--lib`, `--bin sudo` and `--bin visudo` all failed at Rust compilation, before the final link. Even a successful binary port would not confer an effective uid of 0 on exec or connect PAM to an approver.

**Recommendation:** split out an unprivileged policy/check-only crate first. Compare decisions in shadow mode; do not install it over either builtin or translate existing grants on the strength of parser acceptance. In particular, switching parsers would both *lose* some currently valid argument rules and *activate* some currently invalid command-path rules.

**[Follow-up: a kernel-backed replacement for PAM](pam/README.md).** A static guest `libpam.a` linked to the real sudo-rs PAM client, and a stamped SLICC request drove a successful or denied session without elevation. This removes the PAM compile diagnostics from the full `sudo` retry, not the remaining 94 platform errors or the need for a trusted approval endpoint.

## What was built and run (measurements)

Pinned inputs: [sudo-rs `e4cfa9c`][up] (Apache-2.0 OR MIT), homescoop `8b3b6bab`, [`@ai-ecoverse/slicc-kernel@1.194.1`][kernel] (`6a44d78`), Node 26.11.1, Darwin arm64. [Reproduce the builds and the comparisons](REPRODUCE.md). No changes to the kernel, no installed host sudo, no privileged package or release artifact.

Started with [`wasm32-wasmer-wasi` as used by wasix-websocat](../../../packages/wasix-websocat/build.sh#L52-L87), **not** a Linux cfg on a WASI target. Cargo 1.97.0 drives wasix-org rustc `1.97.1-dev` (release `v2026-09-18.1+rust-1.97`). Its target cfg says `target_os="wasi"`, `target_family="wasm"`, `target_vendor="wasmer"`. Passed `-C link-self-contained=no` and the C library path and `crt1-command.o` from homescoop's `@ai-ecoverse/wasix-sysroot@2025.9.30-44`, non-EH variant. `lib/wasm32-wasip1` is the **directory name**, not evidence that this libc or Rust target is plain preview1. Used the current package version rather than the installer's default `-34`.

| Rust target / libc | `cargo build --lib` | `--bin sudo` | `--bin visudo` |
|---|---|---|---|
| WASIX, upstream Cargo.lock (libc 0.2.189, glob 0.3.4) | 197 errors | same 197 | same 197 |
| WASIX, replace **only** libc with `0.2.186+wasix.1` | 169 errors | same 169 | same 169 |
| Stock `wasm32-wasip1`, upstream lock, rustc 1.97.0 (control) | 220 errors | not retried | not retried |
| WASIX fork libc, optional `apparmor` enabled | — | 175 errors | — |

All attempted upstream builds exited 101. The binary targets depend on the same library: [src/lib.rs:6–23][lib] includes exec, PAM, system, sudoers, sudo and visudo; **there is no policy-only library target or switch to remove PAM**. The two binary builds' short diagnostics matched their corresponding library build line-for-line. These are compiler diagnostics, **not counts of missing syscalls**. In particular the missing PAM module produces many follow-on missing types, constants, functions and two inference errors.

### What the errors mean

Every distinct build's diagnostics, including locations, are retained: [WASIX / stock libc](evidence/stock-lib.txt), [WASIX / fork libc](evidence/fork-lib.txt), [preview1 control](evidence/p1-lib.txt), [AppArmor delta](evidence/apparmor-delta.txt). Identical diagnostics from the two bin builds are not repeated. There is no full-binary linker transcript because neither got that far.

| Layer | Evidence and root cause |
|---|---|
| Platform selection | `src/system/mod.rs:40–41`: **“sudo-rs only works on Linux and FreeBSD”**. `src/pam/mod.rs:23–29`: **“file not found for module `sys`”**; only Linux-PAM and FreeBSD OpenPAM bindings are selected. `#[link(name = "pam")]` is unconditional. No `security/` headers or libpam in this sysroot. `pam-login` changes a service name, not whether to use PAM. |
| Rust std vs C | Preview1 lacks `std::os::unix`. The WASIX compiler provides *some* Unix aliases but not `process::CommandExt`/`ExitStatusExt`, `arg0`, `pre_exec`, `exec`, fs `DirBuilderExt`, `PermissionsExt`, `fchown`, or Unix metadata `mode`/`uid`/`gid`/`rdev`; some similarly named WASI extensions are unstable (`E0658`, `wasi_ext`). Breaks command lookup, credential installation, secure file opening/creation, sudoedit and visudo, not just the runner. See `src/exec/mod.rs:107–183`, `system/audit.rs:185–243,406–430`, `sudo/edit.rs:233,275`, `visudo/mod.rs:11–12,101–112,168–225` under upstream `src/`. |
| libc crate vs sysroot | Stock libc's WASI surface lacks e.g. `waitpid` and `sigprocmask`. The fork selects `src/wasi/wasix.rs` at `src/wasi/mod.rs:1073–77`, adding `fork`, `waitpid`, `sigprocmask`, `tcgetattr` (lines 888, 976, 985, 988). It **still does not expose** e.g. `geteuid`, `getgroups`, `setresuid`, `setresgid`, `umask`, `flock`, `mkdtemp`, `pipe2`, `tcsetpgrp`, termios/ioctl and syslog constants. E.g. `src/system/audit.rs:78`: **“cannot find function `setresuid` in crate `libc`”**. Yet `llvm-nm --defined-only libc.a` finds `getuid`, `geteuid`, `setresuid`, `setresgid`, `setgroups`, `getpwuid_r`, `getgrgid_r`, `getgrouplist`, `umask`, `flock`, `mkdtemp`, `pipe2`, `fchown`, `tcsetpgrp`, `ttyname_r`, `syslog`, `fork`, `execve`, `waitpid`. The [identity implementation](../../../packages/wasix-sysroot/slicc_identity.c#L18-L93) actually imports kernel credentials; these aren't all missing kernel facilities. Symbol presence is not a runtime conformance test. |
| PTY / job control / fd hygiene | `src/system/term/{mod,user_term,find_tty}.rs`: missing `openpty`, `winsize`, tty flags, `TIOCSCTTY`, `tcgetsid` bindings, device metadata and tty identity. `system/signal/info.rs:26`: no `siginfo_t::si_pid`; `system/wait.rs:113–157`: WASIX `WIF*`/`W*STATUS` helpers aren't `const`. Stock libc also lacks signal sets/masks/constants. `system/mod.rs:18–19,49–108`: missing `PATH_MAX` / `CLOSE_RANGE_CLOEXEC`; sudo-rs has a `/proc/self/fd` + `fcntl` fallback. Port the OS interface; don't substitute Linux numbers or no-ops. |
| Time and logging | `system/time.rs:27`: no `libc::CLOCK_BOOTTIME`; `system/timestamp.rs:425–448`: `Process::tty_device_id` / `starting_time` have no target implementation. `log/syslog.rs:131–139`: no `LOG_AUTH` / `LOG_{ERR,WARNING,INFO,DEBUG}` bindings. These are not reports that SLICC lacks clocks, `/proc` or sockets. |
| Optional Linux facilities | AppArmor is **not** a default blocker. With it enabled, six additional errors (`dlerror`, `dlopen`, `RTLD_NOW`, `dlsym`). [src/apparmor.rs:16–42][aa] checks `/sys/module/apparmor/parameters/enabled` and dynamically opens `libapparmor.so.1`; there is no mandatory link to `-lapparmor`. NOEXEC is separately refused on non-Linux (`src/exec/mod.rs:120–129`); gettext and remote sudoers were left off. |

**Independent link checks**, not speculative errors from the binaries: [wasm-ld results](evidence/sysroot-link.txt). With `crt1-reactor.o`, `-lc -lutil -lclang_rt.builtins-wasm32`, exporting `setresuid` linked; exporting `openpty` or `close_range` failed **“symbol exported via --export not found”**; adding `-lpam` failed **“unable to find library -lpam”**. The first hand link omitted compiler-rt and also got `__eqtf2`, `__multf3`, etc. from libc's float formatting; adding the sysroot's builtins fixed those, not PAM or `openpty`.

### What ran

[build-policy.sh](build-policy.sh) takes committed upstream files at the pin: the **whole unmodified `src/sudoers/`** (including parser, AST, matcher and `policy.rs`), defaults, and supporting types. [main.rs](main.rs) supplies a small separate crate root: read the named file with `Sudoers::read`, resolve the named user and root target from the guest `/etc/passwd` and `/etc/group`, call `check` on host `slicc`, then inspect `Judgement::authorization()`. Upstream's command-pattern canonicalizer is retained. The supplied command operand is an **already resolved absolute path**; there is no PATH search. An allowed judgement is not authentication or permission to execute.

`policy-probe FILE USER /command [arg ...]`: 0 + `allow`, 1 + `deny`, 2 + `invalid` on parser diagnostics (input/usage errors also exit 2). The probe treats a diagnostic anywhere as invalid; it is not modeling whole-file error recovery. It opens an explicitly named test input, **not** via the privileged secure-open path. No included policy files are opened, no editor/command runs, no PAM/log/session library is linked. Group membership is from files, not a live caller's supplementary credentials. Not a general sudo or production visudo.

Result: **302,929-byte** release Wasm on the measured host, importing `wasi_snapshot_preview1`, `wasix_32v1`, `slicc` and `env.memory`. Ran as `cone` on the kernel's Node entry with `users: 'enforce'`. No native matcher, Wasmer substitute, or browser run. [compare.mjs](compare.mjs) wrote the same single rule to a readable input and to root's policy in a private memory root, ran the probe and the kernel's `visudo -c -f` on the input, then the kernel's `sudo -n` as `cone` on the actual argv. Both candidate executables are inert Wasm fixtures; `/sbin/fsck.demo` does **not** check a disk. No shell expanded any wildcard.

### Policy comparison (15 measured invocations per implementation)

Each rule starts `cone ALL=(root) NOPASSWD:`. `ok` = `/usr/local/bin/ok`. The argv column omits the command itself. `[]` is no arguments; `[""]` is one zero-length argument. **Invalid** means a parser diagnostic, not a well-formed rule that didn't match. [Exact argv, exit codes, stdout and stderr for every row](evidence/matrix.jsonl).

| Rule tail | argv after command | sudo-rs probe | Kernel `visudo -c -f` | Kernel `sudo -n` |
|---|---|---|---|---|
| `ok list *` | `list one two` | allow | OK | allow |
| `ok list *` | `list` | allow | OK | allow |
| `ok *` | `[]` | allow | OK | allow |
| `ok /tmp/m-*.md` | `/tmp/m-a.md` | invalid | OK | allow |
| `ok /tmp/m-*.md` | `/tmp/m-a.md b.md` | invalid | OK | deny |
| `ok ?` | `?` | invalid | OK | allow |
| `ok ?` | `a` | invalid | OK | deny |
| `ok [ab]` | `[ab]` (literal) | allow | OK | allow |
| `ok [ab]` | `a` | deny | OK | deny |
| `ok ""` | `[]` | allow | OK | allow |
| `ok ""` | `[""]` | deny | OK | deny |
| `ok ""` | `x` | deny | OK | deny |
| `ok` | `[]` | allow | OK | allow |
| `ok` | `x` | allow | OK | allow |
| `/sbin/fsck*` | `[]` on `/sbin/fsck.demo` | allow | invalid | deny (line skipped) |

Why: in [sudo-rs tokens.rs:191–240,250–295][tokens], a final standalone `*` removes the token and makes the rest a **prefix of argv**. It rejects other `*` or `?` in args (“wildcards are not allowed in command arguments”); `[ab]` is just argv text. No args in the rule means empty prefix, `""` means exact empty list. [mod.rs:677–689][match] uses `starts_with` or slice equality, but uses `glob::Pattern` with literal path separators on the **command path**. Don't infer sudo-rs behaviour from C sudo's joined-string globbing. [Kernel sudoers.ts:203–226,387][kmatch] and [README:1347–1350][ksudo] distinguish a standalone `*` matching a variable number of arguments, a `*` within one argument, and literal `?`/`[`. The kernel's sudoers(5)-form parser rejects a path glob (“a wildcard in the command path isn't supported: name the command”); its kernel-form `Cmnd` treats a star in the path as literal.

## Porting work (estimates, **not** demonstrated functionality)

Rough engineer-days for one engineer familiar with SLICC and Rust. Rows overlap; these are planning ranges, not a release schedule. They include focused tests, not a security audit or cross-runtime certification.

| Work / owner | Needed for system sudo | Estimate |
|---|---|---:|
| Trusted setuid exec — **kernel/loader** | Today all IDs survive exec; [kernel README:1297][cred]. Upstream rejects non-root euid in `src/sudo/mod.rs:134–141`. Under **enforce only**, honor setuid only on an opted-in, regular root-owned executable writable only by root. Preserve real uid; set effective/saved uid to the file owner; don't implicitly promote groups. All entry paths must make the same transition on the **actual bytes loaded**. Require trusted directories, backing Wasm, manifest/dependencies and mounts; initially exclude scripts, mutable package resolution and loader/env overrides. Strip/ignore the bit on write/chown; address already-writable handles. Keep report/off non-elevating. `setresuid` etc. alone cannot bootstrap this ([cred.ts:48–70][kcred]). | 5–10 d plus independent review |
| WASIX platform layer — **Rust crate + sysroot** | Bind the actual headers and audit struct sizes/layouts and conventions; use real credential/NSS and owner/mode calls, secure opens incl. no-follow and fd-based checks (`system/audit.rs:162–170,232–246,399–432`). Preserve caller groups, drop supplementary groups/gid before uid. Implement missing std process/file operations, safe fd cleanup, temporary files, stat/chown/lock for full visudo; do not disable ownership checks to link. | 5–10 d |
| Exec, PTY and signals — **userland first**, kernel if semantics missing | Adapt pre-exec/exec, pgrp/session ownership, wait status, signal relay+mask+sender and close-on-exec. Kernel already has PTYs, `/dev/ptmx`, `tcsetpgrp`, signals and WASIX fork; provide `openpty`/termios support against its actual ioctls; test foreground transfer, stop/continue, cancellation and no-tty runs. WASIX fork needs Asyncify ([README:487][wasix]); a linked policy CLI tested none of this. | 7–15 d |
| PAM/approval — **userland PAM provider + narrow kernel/host hook** | A `pam_slicc` module alone is not a PAM loader. Port PAM or statically link a compatible minimal dispatcher/provider. Implement start/end, service and item get/set (`USER`, `RUSER`, `TTY`), auth, account validation, setcred/reinit, session open/close, env list, errors/cleanup; explicitly reject unsupported password-change flows. No password database or interactive password conversation is needed for a hook-only service. [pam/mod.rs:95–167,210–333][pam] and [pipeline.rs:178–227][pipeline] show why even NOPASSWD still needs a PAM context. After an allowed policy decision, send an authenticated, process-bound request to the existing `approve`; bind real caller, target, resolved command/argv, cwd, stdin, files, tty and tags. Standard PAM items alone don't carry this context. Respect `-n`, expiry, withdrawal, concurrency and reasoned denial; absent/invalid reply fails closed. Return success only for an affirmative live answer. Carry **person vs judge** and **once vs always** separately from PAM success, for the two consumers below. | 5–10 d for static subset; general PAM modules/loader extra |
| Timestamps — **sudo + kernel session/clock data** | Upstream locks per-user files under `/var/run/sudo-rs/ts` (`system/timestamp.rs:36,193–225,424–451`), uses boot time and process/tty identity. Supply root-only volatile storage, working flock, monotonic clock, stable tty/session/ppid + start time (`/proc` exists; validate its fields/units). Or keep the kernel cache behind a narrow API. Preserve person-only stamps **after** successful recording, boot reset, file binding and `-k/-K/-v/-n`: upstream creates a record after successful auth, insufficient for judge/once semantics. Reconcile 15 min + tty/ppid upstream (`defaults/mod.rs:65–67`) vs 5 min + global option and no-parent rules [in SLICC][ts]. | 3–6 d |
| Syslog — **userland/host service** | Bind `LOG_AUTH`/priorities and route libc `syslog` to a receiver. C `syslog.o` references `socket`, `connect`, `send`; [kernel README:854–860][dgram] supplies AF_UNIX datagrams, not evidence of a running `/dev/log` listener or authenticated sender metadata. Provision a trusted sink and test delivery/loss policy; retain SLICC audit context (incl. timestamp/replay). | 1–3 d |
| Optional features — **build/policy profile** | Leave AppArmor/gettext/remote policy off; reject policies requiring unsupported confinement rather than promising enforcement. Keep Linux-only NOEXEC unavailable unless backed by equivalent kernel enforcement. | 1–2 d to gate/test; implementing MAC out of scope |
| Activation and policy migration — **packaging + kernel** | Both command names are reserved ([README:437][reserved]); a Wasm package cannot shadow them. Side-by-side nonprivileged name first. Migrate default `%sudo Cmnd *`, trust checks, include ordering/filtering, old recorded lines and environment/secure-path rules deliberately. Upstream prefers `/etc/sudoers-rs` if present; `@includedir` skips names containing **any** dot (`src/sudoers/mod.rs:956–975`). Don't reinterpret previously rejected rules as grants. Reject/report unsupported conversions and require an admin decision. Only change dispatch and retire `ctx.sudo`/`ctx.visudo` with compatibility tests and rollback. | 4–8 d |

### Where the SLICC-specific guarantees belong

These are design proposals, not upstream switches. Moving the *parser* does not require moving the *enforcement point*.

| Today | Proposed split (and why) | Estimate |
|---|---|---:|
| **Always** appends a NOPASSWD grant ([README:1365–1366][approval], `src/sudo.ts:1012ff`) | A privileged userland grant writer/storage adapter, **not PAM**, handles an explicit Always result. Record exact argv (incl. bare call), caller, target, real cwd, allowed stdin class and file identities/digests only after revalidation. Lock/update root-only storage, refuse unrepresentable grants, preserve once-only handling when not recordable, and fail if the promised write fails. A bare upstream `NOPASSWD:` line is insufficient: sudo-rs `CWD=` is not a predicate on the caller's cwd, and its parser can't encode arbitrary literal `*` args. Use a structured adjunct policy or extend the policy crate; never widen a grant to fit. | 3–6 d |
| **SHA-256** binds all user-writable code loaded | **No sudoers digest support in this release**: [tokens.rs:263–272][tokens] returns “digest specifications are not supported”. Even a classic sudoers executable digest would not cover glue, manifest, module, scripts and interpreters. Have kernel/loader enumerate actual resolved backing files and verify the approved snapshot at load time; userland policy stores/compares the complete path+digest set. Preserve the check for *each run*, not just Always; refuse a changed file after approval. [Kernel README:1352,1363–1366][approval]. | 4–8 d |
| **Protected symlinks** for sudo descendants | Keep in kernel VFS path traversal for **all runtimes**. Set an unforgeable inherited process attribute on launching the approved command; only root- or target-owned symlinks may be followed, even outside sticky dirs. Preserve across fork/spawn/exec; don't approximate with a one-time userland realpath check. [README:1367–1369][links]. | 2–4 d to reuse/test |
| **Run late** (`kernel.sudoRun`) | Keep root-client/embedder API and detached session/output machinery in kernel. Have a trusted userland policy evaluator re-check **current** user/groups, target, policy, cwd, resolved executable and file bindings for the saved request. Kernel revalidates at load, checks `rootOnly`, rejects validate/lost input, opens output as original caller, uses `/dev/null` stdin, preserves tags, writes neither timestamp nor Always rule. Not an indefinitely valid PAM approval; as today repeat suppression is the embedder's responsibility. [README:1392–1409][replay]. | 4–8 d |
| **Cron tags** | Keep tags and the root-only crontab tag sidecar/guard in scheduler + process metadata. Carry provenance across sudo, target exec and descendants; include kernel-derived tags in approval/audit/replay, never read them from caller environment or sudoers text. A tagged, elevated process must still go through `crontab` to modify schedules. [README:1424][cron], `src/sudo.ts:875,1075`. | 1–3 d to reuse/test |

First useful deliverable: a portable, independently testable policy library with an explicit identity/filesystem interface and a `visudo -c`-style diagnostic command. Keep the current trusted launch path while comparing real configurations and resolving the mismatches above. A system-sudo trial should wait for both a working WASIX platform layer **and** a reviewed privilege/approval boundary.

[up]: https://github.com/trifectatechfoundation/sudo-rs/tree/e4cfa9cf7b71e287dd5046633c0f5276072d147d
[lib]: https://github.com/trifectatechfoundation/sudo-rs/blob/e4cfa9cf7b71e287dd5046633c0f5276072d147d/src/lib.rs#L6-L23
[tokens]: https://github.com/trifectatechfoundation/sudo-rs/blob/e4cfa9cf7b71e287dd5046633c0f5276072d147d/src/sudoers/tokens.rs#L191-L295
[match]: https://github.com/trifectatechfoundation/sudo-rs/blob/e4cfa9cf7b71e287dd5046633c0f5276072d147d/src/sudoers/mod.rs#L677-L689
[aa]: https://github.com/trifectatechfoundation/sudo-rs/blob/e4cfa9cf7b71e287dd5046633c0f5276072d147d/src/apparmor.rs#L16-L42
[pam]: https://github.com/trifectatechfoundation/sudo-rs/blob/e4cfa9cf7b71e287dd5046633c0f5276072d147d/src/pam/mod.rs#L95-L333
[pipeline]: https://github.com/trifectatechfoundation/sudo-rs/blob/e4cfa9cf7b71e287dd5046633c0f5276072d147d/src/sudo/pipeline.rs#L178-L227
[kernel]: https://github.com/ai-ecoverse/slicc-kernel/tree/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c
[cred]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L1297-L1307
[kcred]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/src/kernel/cred.ts#L48-L70
[ksudo]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L1342-L1352
[kmatch]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/src/sudoers.ts#L203-L226
[wasix]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L487
[dgram]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L854-L860
[reserved]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L437
[approval]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L1363-L1366
[links]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L1367-L1369
[ts]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L1371-L1390
[replay]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L1392-L1409
[cron]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L1424
