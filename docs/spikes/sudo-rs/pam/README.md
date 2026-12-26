# Can a kernel-backed PAM stand in for Linux-PAM?

**Yes at the application ABI; not by treating a generic host reply as authority to run a command.** An isolated sudo-rs v0.2.15 client linked a WASIX `libpam.a`, asked a host handler through an unmodified SLICC 1.194.1 kernel, and completed account validation and a PAM session. A denied request returned a real PAM error to sudo-rs. No password was collected; no OS credential changed and no command was executed. This is a second probe, not the system sudo binary and not the policy probe from the [first experiment](../README.md).

```
sudo-rs init_pam / attempt_authenticate / pre_exec   (guest Rust)
  -> PamContext -> Linux-PAM C application ABI      (guest Wasm static link)
  -> libpam.a: one read/write FD on /dev/embedder
  -> SLICC checks the request kind and stamps the sending process
  -> test embedder answers once or deny             (host JS)
  <- PAM_SUCCESS or an error, visible to the real PamContext
```

The C ABI doesn't need to live in the kernel. The handle, strings, conversation pointers and `malloc`/`free` pairing belong to the guest's address space. A static adapter can own those, while a kernel endpoint owns *who is asking and what is being approved*. No generic PAM module loader, `.so`, PAM config files, or Linux passwords were required for this experiment.

## What the probe actually exercised

- Built with the [same pinned WASIX inputs](../REPRODUCE.md), plus Clang 21.1.1 targeting Wasm for [libpam.c](libpam.c). Final release module: **117,248 bytes** on Darwin arm64. The upstream `#[link(name = "pam")]` resolved the archive in the guest build directory.
- [build.sh](build.sh) copies upstream's Linux-PAM declarations to the missing `src/pam/sys.rs` **without** setting `target_os=linux`. The wrapper [`src/pam/mod.rs:45–112,151–210,306–398`][wrapper], error conversion, conversation callback, and [`src/sudo/pam.rs:26–96,98–164`][sudo-pam] are upstream code. The signal mask is upstream's `SignalSet` operating on WASIX libc, not a stub. We replaced the Unix tty password reader with a fail-closed [no-terminal adapter](no-terminal.rs), omitted askpass, and supplied minimal enclosing types and a no-tty lookup. No desktop prompt or password conversation was tested.
- [main.rs](main.rs) drives `init_pam` → `attempt_authenticate` → `validate_account_or_change_auth_token` → `credentials_reinitialize` → `pre_exec` (PAM session open + environment retrieval; **not** exec) → close/drop. It asserts account/session checks fail *before* authentication and rejects a PAM user switch or password change. `libpam.a` supplies the 12 functions in [sudo-rs's application bindings][abi], not the `pam_sm_*` module ABI. `setcred` only acknowledges a same-identity reinitialization inside this test; the environment list is an allocated empty list. The provider refuses root, set-id callers, services other than `sudo`, and initial PAM usernames other than the calling account. It deliberately does **not** support NOPASSWD, cached auth, `rootpw`/`targetpw`, or run-as sessions.
- [`pam_authenticate`](libpam.c) sends only `{"kind":"pam.probe"}\n`; no guest-supplied UID or command is accepted by the handler. It consumes a bounded response to EOF on the same FD. Only exactly `once` succeeds; exactly `deny` returns `PAM_PERM_DENIED` (not the retryable password error). Interrupted I/O, malformed responses and transport errors never succeed.

### Measured in the kernel's Node entry (`users: 'enforce'`)

| Case | Observed outcome |
|---|---|
| `cone`, handler answers `once` | Exit 0, `PAM session OK (no exec)`. One hook call, kernel stamp `uid=gid=1000`, `pid=1000`, `kind=pam.probe`. |
| Same user, `deny` | Exit 1, `Pam(Pam(PermissionDenied))`; no successful session. |
| Empty reply, `once!`, oversized reply, or `always` | Exit 1, `AuthInfoUnavailable`. No prefix matching or fallback success. |
| Handler throws `NotAllowedError` | Device reports dismissal; exit 1, `AuthInfoUnavailable`. |
| No requests hook; or kind restricted to root only | No handler called; exit 1, `AuthInfoUnavailable`. |
| Different caller claiming fixed PAM user `cone`; or root caller | Rejected by `pam_start` before reaching the handler (`UserUnknown` / `PermissionDenied`). |
| `SIGTERM` during blocked authentication | Process exits **143**, no success output, handler's `AbortSignal` fires. This does **not** establish Ctrl-C parity: upstream temporarily masks `SIGINT` and `SIGQUIT` around `pam_authenticate`. |

[12 test cases and assertions](test.mjs) · [captured outcomes](../evidence/pam-cases.jsonl). The built-in sudo `approve` callback was separately installed as a deny/count sentinel in the decision cases. Its count stayed **zero**, including on success. The answers were deterministic test fixtures, not decisions from a human or model.

**Full `sudo` retry:** supplied the same three PAM changes (binding selection, no tty reader, no askpass) and `-L native=<probe>` to upstream `cargo build --bin sudo` with the WASIX libc fork. The shared library went from **169 to 94 compile errors**, **none in `src/pam/`**. It still did not reach the final link; the successful PAM link is from the isolated client. `CommandExt`/`pre_exec`, secure filesystem metadata, identity bindings, PTY, signals/wait and OS selection remain in the [new transcript](../evidence/pam-full-sudo.txt). Setuid-on-exec remains an independent runtime requirement.

## What has to be different for system sudo (proposal, not measured)

Do **not** use this test handler as an authentication authority. [`/dev/embedder`][embedder] routes to the handler for the *caller's session*, which may be delegated to an attached client. Its stamp contains **effective** IDs, not the invoking real UID of a setuid executable, nor the target command, verified backing files, or sudo policy judgement. It also has **no built-in deadline**. Selecting `{ session: false }` restricts callers of a kind; it does not turn that handler into the kernel's trusted `approve`. Nor would forwarding JSON labelled `sudo` to `approve` establish that its fields are true.

**Smallest next kernel API:** keep PAM handles in userland; add a private, non-delegable **approval transaction** for the trusted sudo image. Reuse the existing [`approve(req, {signal})`, pending-per-real-uid, abort and expiry handling][ask], not the per-port `requests` registry. Before PAM, trusted sudo checks policy and registers the intended run. The kernel verifies caller/image identity, snapshots the real caller, target, resolved command, exact argv, cwd, stdin, tty, tags and backing-file bindings. Bind the pending transaction to this process and invocation; the PAM call asks about *that transaction*, not an arbitrary command description. Refuse absent/stale context, death, timeout and re-use. No general-purpose “authenticate me as root” syscall. Keep the load-time revalidation and credential transition at exec, separate from the PAM status.

- **Deny / no hook / error / `-n`:** fail closed, don't turn a judge's explicit denial into repeated password prompts. Preserve withdrawal even while the guest masks keyboard signals. Test the abort/decision race at the broker, not only clean process termination.
- **Once, Always and person vs judge:** `PAM_SUCCESS` has no place for those distinctions. Bind them to the same transaction, outside the PAM integer. Let trusted policy code record the exact Always rule only after revalidation; only an explicit person approval may open a timestamp window. Never upgrade a plain judge `once` to a cached login. Upstream [pipeline.rs:191–227][pipeline] otherwise creates a record on successful auth. Run-late is a separate revalidation, never recall of a cached PAM success.
- **NOPASSWD, valid timestamp and run-as:** upstream still initializes PAM, checks the account and opens a session even when it does *not* call `pam_authenticate`. For that production path, implement account validity independently of whether a prompt occurred; bind any no-prompt decision to the trusted policy result. `PAM_USER` may then switch to the chosen target before session setup. Don't replace those with unconditional-success stubs. The probe intentionally allows only the narrower authenticated, same-user lifecycle.

The experiment closes the **“will the Rust client speak to a replacement PAM?”** question. It does not close the trust-boundary work in the [gap list](../README.md#porting-work-estimates-not-demonstrated-functionality). The next meaningful integration test would use that private broker with real `approve`, initially without changing credentials or launching a target. It should distinguish person-once from judge-once, reject a different process or command, and exercise expiry and cancellation before enabling any privileged exec.

## Reproduce

Run the setup block in [REPRODUCE.md](../REPRODUCE.md) for `SUDO_SRC`, `SYSROOT`, `WASIX_RUST`, `LIBC_SRC`, `$spike`, Cargo and the pinned npm kernel. Select a Clang with a WebAssembly backend, then:

```bash
out=$(mktemp -d)
CLANG=/opt/homebrew/opt/llvm/bin/clang "$spike/pam/build.sh" "$out"  # or CLANG=clang on Linux
wasm="$out/target/wasm32-wasmer-wasi/release/pam-probe.wasm"
wc -c "$wasm"
node "$spike/pam/test.mjs" "$wasm" > "$out/results.jsonl"
diff -u "$spike/evidence/pam-cases.jsonl" "$out/results.jsonl"
```

To reproduce the **negative** full binary build, in a fresh disposable checkout at the same upstream pin:

```bash
full=$(mktemp -d)
git -C "$SUDO_SRC" archive e4cfa9cf7b71e287dd5046633c0f5276072d147d | tar xf - -C "$full"
cd "$full"
cp src/pam/{sys_linuxpam.rs,sys.rs}; cp "$spike/pam/no-terminal.rs" src/pam/rpassword.rs; : >src/pam/askpass.rs
patch_libc=(--config "patch.crates-io.libc.path=\"$LIBC_SRC\"")
export RUSTC="$WASIX_RUST/bin/rustc"; lib="$SYSROOT/lib/wasm32-wasip1"
export RUSTFLAGS="-C link-self-contained=no -L native=$lib -C link-arg=$lib/crt1-command.o -L native=$out"
cargo +1.97.0 update "${patch_libc[@]}" -p libc --precise '0.2.186+wasix.1'
cargo +1.97.0 build --release --locked --target wasm32-wasmer-wasi --bin sudo "${patch_libc[@]}" --message-format=short
```

[wrapper]: https://github.com/trifectatechfoundation/sudo-rs/blob/e4cfa9cf7b71e287dd5046633c0f5276072d147d/src/pam/mod.rs#L45-L398
[sudo-pam]: https://github.com/trifectatechfoundation/sudo-rs/blob/e4cfa9cf7b71e287dd5046633c0f5276072d147d/src/sudo/pam.rs#L26-L164
[abi]: https://github.com/trifectatechfoundation/sudo-rs/blob/e4cfa9cf7b71e287dd5046633c0f5276072d147d/src/pam/sys_linuxpam.rs#L73-L137
[pipeline]: https://github.com/trifectatechfoundation/sudo-rs/blob/e4cfa9cf7b71e287dd5046633c0f5276072d147d/src/sudo/pipeline.rs#L191-L227
[embedder]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/README.md#L1533-L1542
[ask]: https://github.com/ai-ecoverse/slicc-kernel/blob/6a44d78ae2506eeb3d881ec74e83019ad5eb8b5c/src/sudo.ts#L988-L1108
