# Negative proof (wasi-impeccable)

**Date:** 2026-10-08 (0.1.12-4); 0.1.12-5 the same day

## Empty wasm (spec not vacuous)

`prove-negative.mjs --package wasi-impeccable` → FAIL
(`WebAssembly.compile(): BufferSource argument is empty`).

## Patch reverted (0001-wasi-cli.patch)

Remove `packages/wasi-impeccable/0001-wasi-cli.patch` and run
`bash scripts/host-run.sh wasi-impeccable` against engine-v0.1.12.

**Result:** compile fails in the `socks` crate (pulled by `ureq` `socks-proxy`
via `impeccable-context`, which the patch keeps off the wasm target graph):

```text
error[E0599]: no method named `writev` found for struct `UdpSocket`
error[E0599]: no method named `readv` found for struct `UdpSocket`
error: could not compile `socks` (lib) due to 2 previous errors
```

## Non-root cwd (0.1.12-5)

0.1.12-4 took the working directory from `std::env::current_dir()`, which is
wasi-libc's and stays `/` in the kernel. Its `Io.cwd` joined relative paths
onto `/`. Checked against the published 0.1.12-4: `detect --json dirty.html`
from `/home/site` reports the finding as `/dirty.html`. The checklist's
non-root-cwd case asserts `/home/site/dirty.html`, so it fails without the
`PWD` fix in `crates/common/src/lib.rs`. It also checks that
`generate-image --out comps/fake.png` lands under the cwd, not `/`.

## HTTP verbs (0.1.12-5, test/e2e/http.test.mjs)

The e2e suite carries its own negatives. A zip with one byte flipped is
refused (digest), and so is a signature envelope with one hex digit changed
(`Bundle signature verification failed` from ed25519-dalek inside WASI).
Nothing is installed in either case, and `https://` without a proxy fails
with the no-TLS error.

**Good tarball:** CI artifact `@ai-ecoverse/wasi-impeccable@0.1.12-5`, with
`cert/checklist.mjs` under slicc-kernel@1.15.1 and test/e2e on its Node
entry.

## THIRD-PARTY-NOTICES.md names the wrong wasi-sdk (0.1.15-1, homescoop#472)

`cert/notices.mjs` against the published `@ai-ecoverse/wasi-impeccable@0.1.15-1` on
slicc-kernel 1.15.1:

```text
browser-cert: FAIL packages/wasi-impeccable/cert/notices.mjs
AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
+   "## wasi-libc (wasi-sdk-31; Rust's self-contained wasm32-wasip1-threads libc)"
-   "## wasi-libc (wasi-sdk-33; Rust's self-contained wasm32-wasip1-threads libc)"
```

Rust 1.98.1 builds its self-contained wasm32-wasip1-threads libc with
`WASI_SDK_PATH=/tmp/wasi-sdk-33.0-x86_64-linux`. The four licence files are
the same at both tags, so only the heading and the URLs were wrong.
`scripts/check-rust-wasi-sdk.mjs` now checks the table against that
Dockerfile on every build.

## CARGO_HOME registry paths in impeccable.wasm (0.1.15-1, homescoop#471)

0.1.15-1 built without `--remap-path-prefix`, so the panic locations of the registry crates kept the runner's paths. `strings bin/impeccable.wasm` on the published 0.1.15-1 finds 203 of them (`/home/runner/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/regex-automata-0.4.18/…`, `zlib-rs-0.6.7`, `png-0.18.1`, …), so its bytes depend on where CARGO_HOME is. 0.1.15-3's host-path guard (`/Users/|/home/[^/]+/|/tmp/|/private/(tmp|var)/|/var/folders/|/rustup/`) matches all 203 and fails the build. The old guard (`/Users/[^/]+/Developer|/var/folders/`) matched none.

With the remap, two macOS builds with different CARGO_HOMEs (`~/.cargo` and a fresh `/tmp/…/cargo2`, which downloaded every crate again) and different work trees (`/tmp/…` and `~/.cache/…`) gave the same `impeccable.wasm` (sha256 `9d4eaf1e…`, 2026-10-16). It has 203 `/cargo/registry/…` paths and no host path.

## No telemetry verb (0.1.14-2, homescoop#482)

`cert/telemetry.mjs` on the published 0.1.14-2 (slicc-kernel 1.94.0, users enforce) fails at its first step:

```text
AssertionError [ERR_ASSERTION]: rc=1
--- stderr
Unknown command: "telemetry"
```

The spec doesn't pass vacuously. With its roll API inverted to demand the opposite header on opted-out rolls, it fails on 0.1.15-3 at the first opted-out roll: `SURFACE CONCEPT SEED (key: off-1; mode: unscoped; source: degraded; …)`.

## 0.1.15-5: the allocator refresh and the initial heap (homescoop#1287, 2026-10-20)

The published 0.1.15-4 passes the new stress row's traps check: 6 rounds over 600 pages, 0 traps on slicc-kernel 1.134.3. The trap is a V8 race (slicc-kernel#1172) at 5–12% of rounds under heavier allocation (azw9's canary, wasi-pnpm's loop), so the row is a guard, not a negative. 0.1.15-4's peak there was 49 MiB, hence the recorded 64 MiB initial heap, which the row checks.

## 0.1.15-6: the stress row's harness calls, deep markup, the allocator's cost (2026-10-20)

- **`cert/stress.mjs`** (homescoop#1363): 0.1.15-5's row ran each 600-page detect in one harness call, which on a slow runner passed 120 s ("Runtime.evaluate: no answer"). Since -6 detect runs detached and the spec polls it once a second. Locally, 4 runs (2 × -4, 2 × -5, alternated; slicc-kernel 1.134.3) all pass, with rounds of 17–45 s and no call near the limit.
- **homescoop#1364** (is the allocator refresh's realloc slower?): **not reproduced.** In those 12 rounds per version, the median detect is 27.5 s for 0.1.15-4 and 20 s for 0.1.15-5 (both noisy, 17–45 s), and output and traps (0) are the same. The refresh keeps realloc as alloc + copy + free on purpose: libc's realloc copies into a block it may have just taken from memory another thread grew, before the wrapper could refresh the view, and that copy is the trap.
- **`cert/deep.mjs`** (homescoop#620): upstream behaviour, documented, so -5 passes it too. On -5 here, 1000 and 2000 deep take 1.0 s and 3.8 s (2.1 s and 8.3 s on kernel 1.94.0 in the issue).


## 0.1.16-1: `detect --cdp` refuses on WASI (cert/cdp.mjs, 2026-10-27)

0.1.16 adds `detect --cdp <port|url>`, which attaches to a running Chromium-based app through its DevTools port. In this build there's no browser engine, so the patch makes it refuse the way URL scans do. `cert/cdp.mjs` against the published `@ai-ecoverse/wasi-impeccable@0.1.15-6` on slicc-kernel 1.134.3 (users enforce):

```text
browser-cert: FAIL packages/wasi-impeccable/cert/cdp.mjs
AssertionError [ERR_ASSERTION]: detect --cdp 9222 stderr="Warning: cannot access 9222\n"
  expected: /^Error: --cdp scans need a browser; not available in this build yet$/m
```

0.1.15-6 has no `--cdp`: it drops the flag and scans `9222` as a missing file. The 0.1.16-1 build passes it, with the other specs (checklist, deep, notices, telemetry, stress) and test/e2e on the same kernel. Without the patch's `detect_cdp_scan` it would print upstream's `Error: this build cannot attach to a running app (--cdp)`, which the spec also refuses.

Stress row, re-run for the moved HTTP core: 0.1.16-1 gives 0 traps in 6 rounds (13 s each), and the wasm memory never grows past the 64 MiB initial heap. Linked without `--initial-memory`, 0.1.16-1 peaks at 21 MiB under today's `stress.mjs` (polled once a second), and so does the published 0.1.15-4. recipe.yaml keeps its 64 MiB initial heap and the larger 49 MiB measurement.

## 0.1.17-1: `--version` comes from the recipe (cert/checklist.mjs, 2026-11-01)

`cert/checklist.mjs` hard-coded `0.1.16`, so every upstream bump failed it until someone edited the spec. It now reads the expected version from `recipe.yaml`. Against the published `@ai-ecoverse/wasi-impeccable@0.1.16-1` on slicc-kernel 1.134.3 (users enforce):

```text
browser-cert: FAIL packages/wasi-impeccable/cert/checklist.mjs
AssertionError [ERR_ASSERTION]: version="0.1.16\n"
'0.1.16' !== '0.1.17'
```

The local 0.1.17-1 build passes `checklist.mjs` and `cdp.mjs` on the same kernel.

## 0.1.18-2: the working directory, not a stale PWD (2026-11-09)

0001's `process_cwd()` returned `PWD` whenever it was absolute. A parent that sets a child's working directory without rewriting `PWD` (Node's `spawnSync` with `{ cwd }`, on real Node too) made impeccable resolve relative paths against the parent's directory, while std's own relative opens reached the real one. `process_cwd()` now takes `PWD` only when it is absolute, not `/`, has no `..` and is `.`'s device and inode, and otherwise the path found by walking `..` up to the root, as getcwd(3) does (wasi-libc's `current_dir()` is `/` in every case, measured with a Rust probe on slicc-kernel 1.134.3 and 1.176.2; see homescoop#2012).

The published 0.1.18-1 fails `cert/cwd.mjs` at `PWD=/tmp` (`Warning: cannot access dirty.html`, rc 1; `browser-cert --spec cwd.mjs`, slicc-kernel 1.134.3, users enforce). Run to the end, 10 of its 20 assertions fail: `PWD=/tmp` and `/nonexistent` don't find the file; `PWD=site` and `PWD=/` report it as `/dirty.html` (0.1.12-4's bug: a relative `PWD` fell back to `/`); and with the cwd `/` and `PWD` naming the site it reads the site's file. 0.1.18-2 passes all 20, the whole cert, and test/e2e (9 of 9).

## 0.1.21-1: the agents verb on real files (cert/agents.mjs, 2026-11-16)

engine-v0.1.21 adds `impeccable agents` (plan / apply / undo / status / list of a managed Claude Code or Codex instruction). Its atomic writes (`fs_writer.rs` `safe_write`, `lib.rs` `private_atomic_write`) name their temp files after `std::process::id()`, which panics on wasm32-wasip1. With 0001 rebased but those two calls left as upstream's, `cert/agents.mjs` fails at `apply` (rc 134, `panicked at …/sys/process/unsupported.rs: no pids on this platform`, `wasm trap: unreachable`; slicc-kernel 1.134.3, users enforce), and the lock it took (`~/.impeccable/agents/agents.lock`, the non-unix path) is left behind, so every later mutating `agents` call fails with `lock_timeout`. With `impeccable_common::process_id()` in both, the spec passes: plan, apply (CLAUDE.md carries the instruction), a second apply, status, list (one installation), no temp file or lock left, undo, list (none), and the whole cert.


## 0.1.22-1: the account verbs refuse on WASI (cert/account.mjs)

engine-v0.1.22 adds the account crate (`login`, `logout`, `whoami`, `health`, `pro-refresh`, design health uploads after `detect`, and Pro dispatch of scans) and the macOS-only `loop` verb. The account crate needs `ring`, a loopback OAuth listener and the OS keychain, so 0001 keeps it native and the verbs refuse. `cert/account.mjs` asserts `impeccable <verb>: needs Impeccable account sign-in; not available in this build yet` (rc 1) for each account verb and upstream's `Impeccable Loop is only available on macOS.` for `loop install`. The published 0.1.21-1 has neither verb and fails at its first step: `impeccable login` prints `Unknown command: "login"` (rc 1), which the spec's message check refuses.

## 0.1.23-1: setup reporting, critique sync and saved reports (cert/setup.mjs, cert/reports.mjs, 2026-11-19)

engine-v0.1.23 grows the account crate: setup reporting (`setup status|on|off|forget`, and a detached `setup-report` worker that `detect`, `context`, `doctor`, `whoami`, `agents`, `skills`, `install`, `update`, `check` and a successful `login` schedule once a day), critique sync (`critiques status|on|off|forget`, `critiques-refresh`, and `critique-storage write` uploading each saved critique) and `health-design-refresh`. 0001 keeps all of it native, as it does the rest of account: on WASI those verbs refuse with `impeccable <verb>: needs Impeccable account sign-in; not available in this build yet` (rc 1), nothing is scheduled, and `critique-storage` saves locally only. The context crate adds `audit-storage` (saved audit reports under `.impeccable/audit/`) and a `reports.enabled` project setting that turns saving off (`REPORTS OFF: …`); both work on WASI as upstream. `loop connect` / `loop disconnect` are new and refuse off macOS.

The published 0.1.22-1 fails both specs at their first step. Its `impeccable.wasm` holds none of the strings `setup-report`, `critiques-refresh`, `health-design-refresh`, `audit-storage`, `REPORTS OFF` or `loop connect` (`grep -c -a -F` gives 0 for each, against 1 for `needs Impeccable account sign-in` and for `Impeccable Loop is only available on macOS`): its router has no arm for these verbs, so `impeccable setup` (cert/setup.mjs) and `impeccable audit-storage write . report.md` (cert/reports.mjs) fall through to `Unknown command: "<verb>"` (rc 1), which the message and status checks refuse, and `loop connect` gets the loop usage instead of the macOS refusal. With 0001 rebased but upstream's `critique-storage` arm left in, the wasm build doesn't compile (`impeccable_account` is not a dependency there), and with `toml_edit` left where the 0.1.22 hunk moved `libc`, under the native-only dependencies, `loop_connect.rs` doesn't either; the 0.1.23-1 build checks clean for wasm32-wasip1-threads.

## 0.1.24-1: foundations, worlds, taste and walkthroughs (cert/foundations.mjs, cert/world.mjs, 2026-11-21)

engine-v0.1.24 adds `impeccable foundations` (an 18-item roadmap of what the project's own files show: secrets in the repository, giant files, CI that runs the tests, dependency scanning, icons, legal pages and more, plus the detector's contrast and generic-AI-pattern classes; a full `detect` computes the same states for design health's upload), the account verbs `world <id>` (seed DESIGN.md from the Impeccable catalog) and `taste-refresh` (the person's design preferences, cached in `~/.impeccable/taste.json`, which `context` then prints as a `YOUR_TASTE` block), `walkthrough <recording>` (an H.264 film and poster from a screen recording, made with the system's ffmpeg and ffprobe), and `loop status` / `loop connect --json`. 0001 keeps foundations on WASI: its walk and checks are file-local, its `git ls-files` goes through wasix-command (with no git in the kernel, a folder outside a git work tree is walked), and only the upload after it is left out with the account crate (router's `health_scan` and `foundations::from_scan`). `world` and `taste-refresh` refuse with `impeccable <verb>: needs Impeccable account sign-in; not available in this build yet` like the other account verbs, and `walkthrough` (base64 and the system's ffmpeg, native only) with `impeccable walkthrough: needs ffmpeg; not available in this build yet`. `context`'s taste block is file-local and works as upstream; the `loop` additions refuse off macOS as upstream.

The published 0.1.23-1 fails both specs at their first step. Its `impeccable.wasm` holds none of the strings `Usage: impeccable foundations`, `YOUR_TASTE`, `taste-refresh`, `impeccable world <id>`, `walkthrough` or `loop status` (`grep -c -a -F` gives 0 for each, against 1 for `needs Impeccable account sign-in` and for `Impeccable Loop is only available on macOS`): `impeccable foundations --json` (cert/foundations.mjs) and `impeccable world teletext-service` (cert/world.mjs) fall through to `Unknown command: "<verb>"` (rc 1), which the status and message checks refuse. With 0001 rebased but the new arms left as upstream has them, the wasm build doesn't compile (`impeccable_account` and `base64` are not dependencies there); cert/setup.mjs's loop usage check accepts 0.1.24's `loop connect [--agent claude|codex] [--json]` line as well as 0.1.23's.

## 0.1.25-1: the wiring check, detect --changed and loop connect --mcp-only (cert/wiring.mjs, cert/mcp.mjs, 2026-11-24)

engine-v0.1.25 adds `detect --before` / `--kept` (a page's wiring: links, forms, fields, buttons, handlers, ids, test hooks, scripts and label targets, saved under the project's `.impeccable/wiring/` and compared after a redesign), `detect --changed` (the UI files git reports as changed), `loop connect --mcp-only` (the Impeccable MCP server alone, on any OS and without the Loop app), the account verb `status`, the internal `motion-capture` verb (Chrome through the browser crate), and, after a sign-in, a repository scan for the account and a Loop offer. 0001 keeps `status` and the after-login work native with account, so `status` refuses like the other account verbs and `motion-capture` with `needs browser capture`. The wiring check is file-local and builds as is; `--changed`'s git goes through wasix-command, and with no git in the kernel it gives upstream's not-a-work-tree error.

The published 0.1.24-1 fails both specs at their first step. Its `impeccable.wasm` (`npm pack @ai-ecoverse/wasi-impeccable@0.1.24-1`) holds none of the strings `Saved the wiring`, `wiring kept`, `reads the changed files from git`, `--mcp-only` or `motion-capture` (`grep -c -a -F` gives 0 for each, against 1 for `No coding agent found to connect`, `needs browser capture` and the 0.1.24 `impeccable loop connect [--agent claude|codex] [--json]` usage line). Its detect drops flags it doesn't know, so `detect --before index.html` (cert/wiring.mjs) scans the page and saves nothing, which the `Saved the wiring of index.html …` check refuses; `loop connect --mcp-only` (cert/mcp.mjs) prints the loop usage (rc 1), which the spec's usage check refuses.

Upstream's code needed more than the rejected hunk on WASI. With 0001 rebased but the new code left as upstream has it, the wasm build would not compile (read from the source): `loop_connect.rs` names `impeccable_account::config` (the account services' origins and `IMPECCABLE_HOME`), `loop_install.rs`'s after-login offer names `impeccable_account::setup_status`, and `detect/src/changed.rs` hands a `std::process::Command` to `impeccable_common::proc::hide_window`, which takes wasix-command's on wasm. 0001 builds account's own `config.rs` into the cli as a module on wasm, keeps the after-login offer native, and gives the detect crate wasix-command. Once it compiles, `--mcp-only`'s agent lookup would still trap at its first step: it splits `PATH` with `std::env::split_paths`, which is `panic!("unsupported")` on WASI. A probe built with Rust 1.98.1 for wasm32-wasip1 and run under wasmtime with `PATH=/home/x/bin:/usr/bin:/bin` panics at `library/std/src/sys/paths/unsupported.rs:18:5` (rc 134, wasm `unreachable`), and the same probe's `std::process::Command::output()` returns `operation not supported on this platform`. 0001 splits `PATH` on `:` on wasm, and cert/mcp.mjs runs every `--mcp-only` case with `PATH` set. An agent with no Impeccable server yet is reported as `not connected`, since adding one runs the agent's CLI, which std can't start on WASI. The taste block's temp file is named after `impeccable_common::process_id()`, not `std::process::id()` (no pids on wasm32-wasip1); `loop connect` refuses off macOS before it gets there.

cert/world.mjs and cert/setup.mjs required the 0.1.24 `loop connect [--agent claude|codex] [--json]` usage line, which 0.1.25 spells `loop connect [--agent claude|codex] [--taste|--no-taste] [--json]`. Both now accept that spelling too and still require the line.

## 0.1.27-1: sampled contrast, SARIF, design maps, font-fetch and switches (cert/sampled.mjs, cert/design.mjs, cert/fonts.mjs, cert/switches.mjs, 2026-11-26)

engine-v0.1.26 and engine-v0.1.27 (this bump skips 0.1.26) add the static engine's sampled contrast (text over a local or data-URI `background-image` is measured against the image's pixels, decoded by pure-Rust decoders, and the samples are cached under `~/.impeccable/sample-cache/`), `detect --sarif` (a SARIF 2.1.0 log) and `detect --report-unused-ignores`, `design-compact` (a long DESIGN.md proposed as, and with `--write` turned into, the map `context` carries, the original moved to `.impeccable/design-full.md`), `design-lookup <term>`, `font-fetch "<Family>"` (a Google font's latin and latin-ext WOFF2 files downloaded into the project, with their `@font-face` rules), `switches [--catalog]` (which Impeccable lines each agent's user-level rule file holds), `first-viewport` and `shot` (Chrome over CDP), `mcp` (an MCP server proxying the account service's tools, in the new mcp crate, which depends on account), `switches-refresh` (the account's switch sync), `agents running` (the mcp crate's session records and a `ps` scan), the browser relay that `install` registers, install's sign-in offer and `context`'s `ACCOUNT:` line. 0.1.27 moves the Foundations file checks into the new foundations-scan crate, which builds for wasm as it is. 0001 keeps mcp, the switch sync and install's sign-in offer native with account: `mcp` and `switches-refresh` refuse with `needs Impeccable account sign-in`, `agents running` with `needs the Impeccable MCP server`, `first-viewport` and `shot` with `needs browser capture`, install registers no browser host and offers no sign-in, and `context` prints no `ACCOUNT:` line (init then asks `whoami`, which refuses, so the skill never offers a sign-in this build can't do).

The published 0.1.25-1 fails all four specs at their first step. Its `impeccable.wasm` (`npm pack @ai-ecoverse/wasi-impeccable@0.1.25-1`) holds none of the strings `sampled (coarse)`, `2.1.0`, `unused-ignore`, `Usage: impeccable design-compact`, `Usage: impeccable design-lookup`, `Usage: impeccable font-fetch` or `Usage: impeccable switches` (`grep -c -a -F` gives 0 for each, against 1 for `needs Impeccable account sign-in` and `Saved the wiring`; the 0.1.27-1 build has each). Its `detect --json light.html` (cert/sampled.mjs) answers `[]` with rc 0 for white text on a light image, which the `low-contrast` check refuses, and it drops `--sarif` (rc 0, empty stdout). `design-compact` (cert/design.mjs), `font-fetch Space Grotesk` (cert/fonts.mjs) and `switches` (cert/switches.mjs) answer `Unknown command: "<verb>"` (rc 1), which the status and message checks refuse. Checked on slicc-kernel 1.134.3's Node entry, the cert's kernel.

Upstream's code needed more than the rejected hunks on WASI. With 0001 rebased but the new code left as upstream has it, the wasm build does not compile: font_fetch.rs sets a browser User-Agent with `AgentBuilder::user_agent`, which wasix-ureq didn't have (`error[E0599]: no method named user_agent found for struct AgentBuilder`, crates/context/src/font_fetch.rs:92). Without it Google Fonts serves TrueType, so homescoop's wasix-ureq gains `AgentBuilder::user_agent` (crates/wasix-ureq/tests/ureq.rs checks the header), and cert/fonts.mjs's stand-in Google Fonts answers WOFF2 and serves the files only to a browser's User-Agent. Once it compiles, two new writes trap at their first step: the sample cache's temp file (html's `image_sampling.rs` `write_entry`) and design-compact's temp DESIGN.md are named after `std::process::id()`. A build of the rebased 0001 with those two calls left in, run on the same kernel, panics `no pids on this platform` at `library/std/src/sys/process/unsupported.rs:336:5` (rc 134, `wasm trap: unreachable`) in cert/sampled.mjs's first `detect --json light.html` and in cert/design.mjs's `design-compact --write`, which writes nothing. 0001 names both after `impeccable_common::process_id()`, as it does the others; agent_block.rs's rule-file writes (reached from `loop connect`, which refuses off macOS, and the native switch sync) get the same, and its `git` for Cursor's personal rule goes through wasix-command (with no git in the kernel, `switches` lists no Cursor line). cert/sampled.mjs reads the cache entry back (320 × 200, 36 samples of the image's colour). The new code has no `std::env::split_paths`; std's `fs::canonicalize` (font-fetch's inside-the-project check) works on wasm32-wasip1 with Rust 1.98.1.

## 0.1.28-1: five agents, and the MCP entries the engine journals (cert/journal.mjs, 2026-11-27)

engine-v0.1.28 turns `loop connect` into one table of agent descriptions: Claude Code and Codex as before, plus Cursor, GitHub Copilot CLI and opencode (Loop 0.2.0's wake helpers). For the three new agents the agents engine writes the MCP entry itself, as a journaled JSON resource (`~/.cursor/mcp.json`, `~/.copilot/mcp-config.json` under `COPILOT_HOME`, `~/.config/opencode/opencode.json` under `XDG_CONFIG_HOME`), keeps what else is in the file, and `agents undo` restores it. So `loop connect --mcp-only` connects Copilot and opencode on WASI without running their CLIs; Cursor's follow-up `cursor-agent mcp enable impeccable` goes through std, which can't start a process on WASI, so Cursor reports not connected with its entry written. An opencode configured only by `opencode.jsonc` gets the line to add by hand. Codex's hook trust (`codex app-server`, new) is reached only from `loop connect` / `loop disconnect`, which refuse off macOS.

The published 0.1.27-1 fails `cert/journal.mjs` at its first step. Its `impeccable.wasm` (`npm pack @ai-ecoverse/wasi-impeccable@0.1.27-1`) holds none of the strings `GitHub Copilot CLI`, `cursor|copilot|opencode`, `MCP setup needs a manual step` or `json-entries` (`grep -c -a -F` gives 0 for each, against 1 for `Use claude or codex.`; the 0.1.28-1 build holds each and no `Use claude or codex.`), so `loop connect --mcp-only --agent copilot` answers `Unknown agent: copilot. Use claude or codex.` (rc 1), which the status and message checks refuse. It fails `cert/mcp.mjs` too, which now expects the five not-found lines and `Use claude, codex, cursor, copilot, opencode.`; `cert/setup.mjs` and `cert/world.mjs` accept 0.1.28's `[--agent claude|codex|cursor|copilot|opencode]` usage spelling as well as the earlier ones and still require the line.

The one rejected hunk was the agent lookup: upstream now joins each description's binary (`cursor-agent` for Cursor), where 0.1.27 joined the harness name. With 0001 rebased but that hunk left as upstream has it, the lookup is `std::env::split_paths` again, which is `panic!("unsupported")` on WASI (the 0.1.25-1 probe above), so every `--mcp-only` step with `PATH` set traps, in `cert/mcp.mjs` and `cert/journal.mjs` alike; with 0.1.27's hunk forced in as it was (joining the harness name), Cursor would be looked up as `cursor`, not `cursor-agent`, and `--agent cursor` would answer `Cursor: not found.` The code new in 0.1.28 has no `std::process::id()` outside its tests, no `split_paths`, and no new crate (the lock only renumbers the workspace).

## 0.1.29-1: report JSON, per-workspace stores and the taste verb (cert/stores.mjs, 2026-12-01)

engine-v0.1.29's router buffers the output of its finite `--json` verbs (`detect`, `foundations`, `live-accept`, and `critique-storage write` / `audit-storage write`), answers the two storage writes with one JSON document, `{"path": …}`, or `{"saved": false, "reportsOff": true, "message": …}` when the project turned reports off, and adds `savedTo` (the account page an upload landed on) when one did. A report on a path target now lands in the store of the workspace that holds it (upstream issue 1598: the project root `context --target` resolves), named relative to that root (`index-html`, not `apps-web-index-html`), and that root's `.impeccable` config decides `reports.enabled`. `taste` (the account's taste rules) and `critique-frames` (a detached worker that captures an uploaded critique's pages in Chrome) are new account verbs; `context --focus` takes web, slides or motion only, and `foundations` takes `--quiet` and `--github`.

The published 0.1.28-1 fails `cert/stores.mjs` at its first step: `critique-storage write apps/web/index.html report.md --json` from the monorepo root prints the bare path `<mono>/.impeccable/critique/<stamp>__apps-web-index-html.md` (the monorepo root's store and the cwd-relative name), which is not JSON. Its `impeccable.wasm` (`npm pack @ai-ecoverse/wasi-impeccable@0.1.28-1`) holds none of the strings `--focus must be web, slides or motion.`, `reportsOff`, `Read your taste for the kind of work` or `critique-frames` (`grep -c -a -F` gives 0 for each; the 0.1.29-1 build holds each), so `taste` and `critique-frames` answer `Unknown command`, `context --focus print` prints the context, and `foundations apps/web --quiet` answers `Unknown option: --quiet` (rc 1). Checked with both builds' `impeccable.wasm` (0.1.29-1's from cargo, before wasm-opt) under Node's WASI with stub WASIX imports and the monorepo as the root.

engine-v0.1.29 also gives each element finding the line of the element's start tag (upstream issue 1597; 0.1.28 left it 0), so `detect`'s text names it (`  line 1: [low-contrast] …`), `--json` carries it and `--sarif` adds a `region` with its `startLine`. That is upstream behaviour, not the patch: the html crate's `dom.rs` and `quality.rs`, which 0001 does not touch. A first cert run of 0.1.29-1 failed `cert/sampled.mjs` at its cached `detect light.html`, which looked for `  [low-contrast] …` without the line, so the spec now expects line 1 there, in the `--json` finding and in the SARIF location (`{artifactLocation, region: {startLine: 1}}`). The published 0.1.28-1 fails the updated spec at its first step: its `detect --json light.html` reports the finding at line 0.

The rejected hunks were the cli's `lib.rs` (the new `critique_frames` module beside the native capture modules), three of `router.rs`'s (the native-host and scheduled-refresh gates, which upstream's new context focus check now sits between; the account arms, among which `taste` and `critique-frames` are new; and the live arm, whose accept hook now returns the page an upload landed on), common's `proc.rs` import (it now takes `Stdio` too) and serve-question's state file (a new `startedAt` beside the pid). With 0001 rebased but upstream's new code left as it is, the wasm build does not compile: `run` takes the JSON receipts from `impeccable_account::receipt::capture`, and `critique_frames.rs` uses account, browser and base64, none of which the cli links on wasm (`error[E0433]: cannot find module or crate impeccable_account`, crates/cli/src/router.rs:41 and :196, crates/cli/src/critique_frames.rs:3), and common's new `spawn_worker` returns `std::process::Child` from wasix-command's `Command::spawn` (`error[E0308]: mismatched types`, expected `std::process::Child`, found `wasix_command::Child`, crates/common/src/proc.rs:358). 0001 runs the buffered path on wasm with no receipts, so the JSON answers above hold and nothing gains `savedTo` (the string is not in the 0.1.29-1 wasm), keeps `critique_frames` and both arms native and adds the two verbs to the account refusals, and returns `wasix_command::Child` (std's own type off WASI). The new `spawn_refresh_args` (the detached refreshes, through `std::env::current_exe()`, which errs on WASI rather than trapping) is reached only from native code, and serve-question's pid stays `impeccable_common::process_id()`. The code new in 0.1.29 has no `std::process::id()` outside its tests and no `split_paths`; its one new `std::process::Command` (foundations' cross-revision goldens) is a test module. No new crates: the lock only renumbers the workspace.

## 0.1.32-1: loop connect --mcp-only refuses, uploads, whole journal entries (cert/mcp.mjs, cert/journal.mjs, cert/account.mjs, 2026-12-05)

engine-v0.1.32 changes what `loop connect` gives an agent: no longer the web MCP server (`https://api.impeccable.style/mcp`, which each agent signed in to itself), but the local `impeccable mcp` server, which runs under the CLI's own sign-in. On macOS and Linux the entry runs a launcher that connect writes into `IMPECCABLE_HOME/bin`. Elsewhere it runs the engine's own path, from the version cache or `std::env::current_exe()`. An earlier entry of connect's own is replaced. The agents engine now journals whole MCP entries for Cursor, Copilot and opencode: apply writes over an earlier entry of that name, undo puts it back, and an older journal's URL is still rendered as the agent's web entry. The account crate adds `uploads` (which upload kinds a signed-in account sends) and a line after `login`.

0001's rejected hunks were three of `loop_connect.rs`'s (the account-config paths in the MCP URL code, which 0.1.32 removed) and `router.rs`'s account arms (the new `uploads` arm and login's new line). With 0001 rebased but upstream's new code left as it is, the wasm build does not compile (`error[E0433]: cannot find module or crate impeccable_account`, crates/cli/src/loop_connect.rs:110, :120, :140, :540, :678, :690 and :829, crates/cli/src/router.rs:187 and on). 0001 names account's `config.rs` (built into the cli on wasm) in the new places. It reads no stored session on wasm and leaves `OFFER_SIGN_IN` off, as account's own constant is. It keeps `uploads` and login's line native, and adds `uploads` to the account refusals. With only that, `loop connect --mcp-only` answers `operation not supported on this platform` (rc 1), because `mcp_command` takes the non-unix branch on wasm and `std::env::current_exe()` errs on WASI. Even with a path, the entry would start this build's `impeccable mcp`, which refuses, and no sign-in can be stored here. So 0001 makes `mcp_command` refuse on wasm, before the lock or any agent file is touched: `impeccable loop connect --mcp-only: needs the Impeccable MCP server; not available in this build yet`. Usage errors and `Unknown agent` come first, as before. The new code's `std::process::id()` temp names (the launcher and its engine copy, which return early off unix, and `write_through`, reached from Codex's approval after its CLI ran and from `loop connect`'s legacy-hook cleanup) are not reached on WASI. Its `plutil` lookup goes through std's `Command`, which errs here, so the account falls back to production.

The published 0.1.31-1 fails all three specs at their first step. Checked with its `impeccable.wasm` (`npm pack @ai-ecoverse/wasi-impeccable@0.1.31-1`) and the rebased 0001's (a cargo dev build for wasm32-wasip1-threads, without 0002 and wasm-opt), each spec run under Node's WASI with stub WASIX imports and `/home` preopened. `cert/mcp.mjs`: 0.1.31-1's `loop connect --mcp-only` prints the five `not found, skipped.` lines and `No coding agent found to connect …` (rc 1) instead of the refusal. `cert/journal.mjs`: it connects Copilot (rc 0, `GitHub Copilot CLI: MCP server added.`, the web entry written into `mcp-config.json`), and its `agents apply` answers `{"ok":false,"error":{"code":"invalid_request","message":"Invalid request JSON"}}` (rc 2) for an entry that is not a URL. `cert/account.mjs`: `impeccable uploads` answers `Unknown command: "uploads"`. The 0.1.32-1 build passes all three. 0002 applies unchanged. Every 0001 hunk now applies at its own line with no offset or fuzz. Of the hunks that applied with an offset to 0.1.32, each still sits in its function: agents' `private_atomic_write`, the cli's Cargo.toml features (the deleted `test-mcp-url` lines were its context), the `loop_connect.rs` imports, `resolve` and `mcp_lock`, `router.rs`'s arms and native-only helpers (4 or 5 lines lower for login's new lines and `uploads`), and skills' test `tmp_dir`.

## 0.1.34-1: journeys, the reworked telemetry, foundations' registry checks and report metadata files (cert/account.mjs, cert/telemetry.mjs, cert/registry.mjs, cert/reports.mjs, 2026-12-09)

engine-v0.1.34 adds `journeys` (one of an app's personas walks a saved workflow, or a goal, through the app in the person's Chrome by way of the Impeccable extension, under the CLI's sign-in) and the hidden `sign-in-offer-refresh`. account's `OFFER_SIGN_IN` constant is gone: whether sign-in is offered is now the account service's answer (`impeccable_sign_in_offered` in its OAuth metadata, kept for a day). Telemetry changed: opted out, `concept-seed` no longer contacts the roll API (it rolls without challengers and says why) and `context` skips the update check; `telemetry on` records `"telemetry": true` instead of removing the key; the first `context` for a user nobody has told prints a `TELEMETRY_NOTICE:` for the agent and records `"telemetry": true`; `install` and `update` at a terminal ask once. `foundations` (and a full `detect`'s design health upload) gained seven items: five read from the deployed site the committed files name (HTTPS, its certificate, security headers, SPF and DMARC over DNS-over-HTTPS, `security.txt`) and two from the npm registry (`real-packages`, `current-dependencies`). `critique-storage write` and `audit-storage write` take `--meta <file>`, and a stored URL loses its query and fragment.

The published 0.1.33-1 fails all four specs at their first changed step. Checked with its `impeccable.wasm` (`npm pack @ai-ecoverse/wasi-impeccable@0.1.33-1`) and the rebased 0001's (a cargo release build for wasm32-wasip1-threads, without 0002 and wasm-opt), each run under Node's WASI with stub WASIX imports and `/` preopened. `cert/account.mjs`: `impeccable journeys`, `journeys workflows --json` and `sign-in-offer-refresh` answer `Unknown command: "<verb>"` (rc 1) instead of the refusal. `cert/telemetry.mjs`: `telemetry status` with `DO_NOT_TRACK=1` says `Rolls still work; the roll API is told not to record them, and no choice is sent.`, not 0.1.34's `Impeccable does not contact the roll API or check for updates: …`; its `context` prints no `TELEMETRY_NOTICE` and records nothing, its `telemetry on` leaves `{}`, and its opted-out roll still reaches the roll API with `X-Impeccable-Telemetry: off`, which the stand-in now counts as a violation. `cert/reports.mjs`: `critique-storage write index.html report.md --meta meta.json` drops `--meta` (rc 0, a critique with no `target`, `title` or `url`), and `--meta nope.json` answers rc 0. `cert/registry.mjs`: its `foundations --json` at the top of a git work tree has neither `real-packages` nor `current-dependencies`. The rebased build passes the account, telemetry and report steps under the same runner; the registry steps need the kernel's proxy and threads, which that runner doesn't give, so CI's cert checks them. test/e2e/http.test.mjs's opted-out concept-seed now expects no roll request at all (0.1.33-1 sends one, with the header), and cert/stores.mjs expects context's notice marker in `$HOME`.

Upstream's code needed more than the rejected hunks on WASI. With 0001 rebased but the new foundations code left as upstream has it, the wasm build does not compile: `site.rs` and `registry.rs` name `impeccable_account::config`, `ureq`, `rustls` and `webpki_roots`, none of which the cli links on wasm (`error[E0433]: cannot find module or crate`, crates/cli/src/foundations/registry.rs:62, :409, :453, crates/cli/src/foundations/site.rs:47, :453, :514, :516). 0001 takes `registry.rs` to wasm: `IMPECCABLE_HOME` from the cli's own copy of account's `config.rs`, https through `impeccable_context::http::agent_builder` (the proxy the kernel names; upstream's bare `ureq::AgentBuilder::new()` would try TLS in the guest, which wasix-ureq refuses), wasix-ureq as a wasm dependency of the cli, and its cache's temp file named after `impeccable_common::process_id()` (`std::process::id()` panics with `no pids on this platform` on wasm32-wasip1, the 0.1.27-1 probe above). `site.rs` stays native: its public-address guard resolves the host with std's `to_socket_addrs`, which errs on WASI, so it would ask nothing, and its certificate read needs its own TLS handshake (rustls with ring, which does not build for wasm32-wasip1) and ureq's resolver hook. The new rustls and webpki-roots dependencies are native-only. Every 0001 hunk now applies to 0.1.34 at its own line with no offset or fuzz; CI's patch had rejected the cli's `Cargo.toml`, four `loop_connect.rs` hunks and two `router.rs` hunks (8, the account arms, and 10, the `update` arm). Of the old hunks that moved, each still sits in its function: `foundations.rs`'s `from_scan`, `run`'s start time and its upload, `router.rs`'s arms and native-only helpers (`detect`, `scan_after_login`, `sign_in_summary`, `LAST_SCAN`, `health_scan`, `register_browser_host`, the wasm `detect`, `is_scan`, `url_engine`), `loop_connect.rs`'s sign-in helpers, agent lookup and `mcp_lock`, critique-storage's and staleness_deep's test `tmp`, and telemetry's `unique_suffix`.

## 0.1.35-1: live Apply without an agent CLI, failed JSON scans, the static engine's insets and leading, the loop.post switch (cert/apply.mjs, cert/scans.mjs, cert/switches.mjs, test/e2e/live.test.mjs, 2026-12-10)

engine-v0.1.35 takes live Apply's agent CLI route out: staged copy edits go only to the chat agent running live mode (or the test mock), so `copy_edit_agent.rs` lost the batch prompt, the `codex` and `claude` launchers, their `--version` and login probes and the temp directory named after `std::process::id()`. A removed agent (`IMPECCABLE_LIVE_COPY_AGENT=codex` or `claude`, or `--provider=` either) says it was removed, and with no chat session polling Apply answers `Apply needs your chat agent: …`; the live server checks that before it touches a staged edit and answers 409 `manual_edit_apply_unavailable`. `detect --json` prints nothing for a scan that did not run. The static engine inherits a unitless `line-height` as a number, maps `margin-inline` to the physical margins and counts the room a box centred by auto margins keeps beside a `calc(100% - Npx)` width (or such a `min()` arm). The switch catalog's loop line now names `loop.post`, and the old `needs_you.post` line is kept as its alias.

The published 0.1.34-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.34-1`, `bin/impeccable.wasm` sha256 51c2dd47…c41a7a) fails each new step. Checked with that module and the rebased 0001's (a cargo release build for wasm32-wasip1-threads with 0002, without wasm-opt), each spec run unchanged under Node's WASI with stub WASIX imports, the spec's `cwd` preopened as `/` and its `HOME` at its own path. Every step passes with the rebased build. With 0.1.34-1:

- `cert/apply.mjs`: `live-commit-manual-edits --help` prints `[--provider=auto|codex|claude|mock]`; with the staged edit, auto and `chat` fail the entry with `No live copy-edit AI runner is available.` after looking for `codex` and `claude`; `--provider=codex` and `--provider=claude` panic in std's `split_paths` (`library/std/src/sys/paths/wasi.rs:44: not supported by WASI yet`, rc 1, no JSON); `IMPECCABLE_LIVE_COPY_AGENT=codex` or `claude` gets the same no-runner answer instead of the removal line.
- `cert/scans.mjs`: `detect --json missing.css`, `clean.css missing.css`, `https://example.com/` and `--cdp 9222` print `[]` (rc 1); the inherited `line-height: 1.6` and `var(--leading)` pages get `tight-leading` (`line-height 1.28x (need >=1.3)`), and `body { line-height: 1.16 }` with an 18px `p` gets 1.03x, not 1.16x; `calc(100% - 32px)`, `min(1160px, 100% - 32px)` and `margin-inline: 24px` are flagged `cramped-padding` (`children flush against bg on right/left (no inset)`), and `margin-inline: 24px 0` on both sides, not only the right.
- `cert/switches.mjs`: `switches --catalog`'s loop line is the `needs_you.post` one, and a CLAUDE.md holding the `loop.post` line reads as `Claude Code (~/.claude/CLAUDE.md): none`.
- `test/e2e/live.test.mjs`: 0.1.34's `/manual-edit-commit` handler has no refusal; it goes on to the commit, which with nothing staged answers `no_pending_edits`, not 409. That step needs the kernel's sockets, so CI's test job is its run.

CI's patch rejected both `copy_edit_agent.rs` hunks (11, `std::process` → `wasix_command`, and 233, the temp directory's `process_id()`). 0001 is regenerated against a clean engine-v0.1.35 by a three-way merge (0.1.34 → 0.1.34 + 0001 → 0.1.35): the import hunk now sits at line 10, the temp directory hunk is gone with its function, and every hunk applies at its own line with no offset or fuzz; the patched tree is byte-identical to the merge result. One hunk is new: `router.rs`'s `--json` buffer calls account's new `receipt::take_next()` (a Foundations upload's next step, `nextToFix`), which 0001 leaves out on wasm, where nothing uploads. Without it the wasm build does not compile: `error[E0433]: cannot find module or crate impeccable_account` at crates/cli/src/router.rs:46 (account is not a wasm dependency of the cli). The hunks that moved stay in their functions: `agent_block.rs`'s `write` and `git` (+1), and `router.rs`'s `run_inner` arms, `detect`, `scan_after_login`, `sign_in_summary`, `health_scan`, `register_browser_host`, `is_scan` and `KNOWN_VERBS` (+8).

## 0.1.37-1: the designer verb, loop's off-macOS line and install's spent answers (cert/designer.mjs, 2026-12-13)

engine-v0.1.36 changed install's harness picker: when piped answers run out on a line that named no valid harness, it stops with `No harness chosen and no more input to read. Run npx impeccable install -y, or name them with --providers=claude,codex.` instead of asking again. It also reworded `login`'s failures and bumped the bundled skill. engine-v0.1.37 adds `designer`: the person's own coding agent becomes Impeccable Loop's designer for Live, through a detached `designer serve` that holds Loop's Unix socket on macOS and checks with `lsof` and `ps` who serves the page's port. Off macOS `loop`'s error is now followed by a line naming `loop connect --mcp-only` (and, while sign-in is offered, the account's Loop page), and a signed-out `status` says what signing in brings.

The published 0.1.35-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.35-1`, `bin/impeccable.wasm` sha256 d2dbeae8…e0e75c) fails `cert/designer.mjs` at its first step: `designer --help`, and every other designer step, answer `Unknown command: "designer"` (rc 1). Its install picker answers `Unknown provider(s): nope. Pass --providers=<names> or -y.` for `nope` and `claude,nope` without a trailing newline, and `no harness selected; pass --providers=<names> or -y` for `,`, where 0.1.37-1 gives the no-more-input line and `Pass providers explicitly, e.g. --providers=claude,cursor`. Its loop steps, the install steps with a trailing newline or empty stdin, and the listings of `$HOME` and the site pass: those are unchanged on WASI, and the spec keeps them exact so that upstream's `--mcp-only` line can't appear on a build whose `--mcp-only` refuses. Checked with that module and the rebased 0001's (a cargo release build for wasm32-wasip1-threads with 0002, without wasm-opt or the path remapping, sha256 fec5f37c…a09ac3), the spec run unchanged under Node's WASI with stub WASIX imports, `/` and the spec's `cwd` preopened and `PWD` set to it. Every step passes with the rebased build. Under the same runner every other spec gives the same result with both builds, step for step.

CI's patch rejected two hunks: `router.rs`'s 9th (the skills, loop and switches arms, where upstream's new designer arm now sits in the context) and skills' `commands.rs` 1st (the harness picker, where 0.1.36 moved the valid-answer return ahead of its new check and dropped the old one). 0001 is regenerated against a clean engine-v0.1.37 by a three-way merge (0.1.35 → 0.1.35 + 0001 → 0.1.37), so every hunk applies at its own line with no offset or fuzz, the patched tree is byte-identical to the merge result, and 0002 applies unchanged. The picker's one conflict keeps 0001's non-interactive refusals and drops the return upstream moved. With 0001 rebased but loop_install.rs left as upstream has it, the wasm build does not compile: `error[E0433]: cannot find module or crate impeccable_account` at crates/cli/src/loop_install.rs:28, :40 and :42 (account is not a wasm dependency of the cli). 0001 keeps `platform`'s upstream body, `MCP_ONLY_CLOSED` and `mcp_only` native, and on wasm `platform` is `check_platform` alone. The designer verb builds as is: its macOS half is cfg'd out, its port check refuses off unix, and its git lookup (std's `Command`, which errs on WASI without trapping) is reached only by the hidden `check-origin`, which then resolves the folder and refuses. The hunks that moved stay in their functions: `lib.rs`'s module gates (+1), `loop_install.rs`'s `after_login` (+32), `router.rs`'s `run_inner` arms, `detect`, `scan_after_login`, `sign_in_summary`, `health_scan`, `register_browser_host`, `is_scan` (+1) and `KNOWN_VERBS` (+2), and `commands.rs`'s `prompt_detected_install_mode` (+6). No new crates: the lock only renumbers the workspace.

## 0.1.38-1: detect --fix, the new verbs that refuse, the Pro rows in --help, loop connect --mcp-only for Antigravity and the telemetry notice's wording (cert/fix.mjs, cert/mcp.mjs, cert/stores.mjs, cert/telemetry.mjs, 2026-12-13)

engine-v0.1.38 adds `detect --fix` (the new distill crate): it rewrites the mechanical findings `detect` itself reports (gradient text, dark glows, radial halos and spotlights, extreme negative tracking, the grid background) through the engine's HTML and CSS parsers, prints a unified diff and a summary, and with `--write` applies it in place; `--rule` and `--changed` narrow it, and `--write` or `--rule` without `--fix` is an error. It adds the hidden `measure` (an instrument over a page in Chrome), `harnesses --catalog` (the harness tables joined, the running ones from the mcp crate's presence table) and `agent-lines` (the How we build lines the account service holds for a repository, also printed by the edit hook's session start), and `foundations --recheck` (asks the deployed site again). `--help` leaves out the Pro rows (`login`, `taste`, `walkthrough`, `loop`, `world`, `health`, `foundations`, `journeys`) while sign-in is closed, `context` no longer prints an `ACCOUNT:` line, `login` installs the skill first when none is there, loop is offered only for Claude Code and Codex, `loop connect --mcp-only` takes `--agent antigravity`, and staging moved to `api.impeccable-staging.style`.

The published 0.1.37-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.37-1`, `bin/impeccable.wasm` sha256 7fa9ecea…310864) fails each of the four specs. Checked with that module and the rebased 0001's (a cargo release build for wasm32-wasip1-threads with 0002 and the 64 MiB initial heap, without wasm-opt or the path remapping, sha256 ef40a8ca…61775a0), each spec run unchanged under Node's WASI with stub WASIX imports, the spec's `cwd` preopened as `.` and each top-level directory as itself, as the kernel lays them out. Every step passes with the rebased build. With 0.1.37-1:

- `cert/fix.mjs`: its first `detect --fix page.html` ignores `--fix` and scans (rc 2, the three findings, no diff), and so do `--fix --json` and `--fix --write`, which leave the page as it was. The later steps fail too: `detect --write page.html` scans (rc 2), `--rule gradient-text` scans after `Warning: cannot access gradient-text`, `--fix https://example.com/` answers `Error: URL scans need a browser; not available in this build yet`, `measure`, `harnesses` and `agent-lines` answer `Unknown command`, `--help` lists seven of the eight Pro rows (0.1.37 had no `loop` row), and `foundations --recheck --json` answers `Unknown option: --recheck`. Only `--fix --changed` gives the same not-a-work-tree error on both builds, since 0.1.37-1 runs it as `detect --changed`.
- `cert/mcp.mjs`: `loop connect --mcp-only --agent antigravity` answers `Unknown agent: antigravity. Use claude, codex, cursor, copilot, opencode.` (rc 1) instead of the refusal.
- `cert/stores.mjs`: its `--help` lists `taste  Read your taste for the kind of work (--focus web|slides|motion)`.
- `cert/telemetry.mjs` (homescoop#2491): its first `context` prints the notice 0.1.37 wrote, `Impeccable learns which design directions people pick, so it can suggest better ones and stay free. …`, where 0.1.38's says `Impeccable learns which visual template your design was inspired by, if any, so it can suggest better ones and stay free. …` (checked with both modules under the runner below; the spec as a whole needs the kernel's users and proxy, so CI's cert runs it). Only the wording changed: the roll request's query (scope, key, reroll, mode, grain, platform), the `/api/chosen` body (`ChoicePing::body`, and both of its callers) and the `/api/version` request are the same code in 0.1.37 and 0.1.38, the opt-outs still skip the roll API, the choice ping and the update check, and the only new thing sent is a ` beta` suffix on the `X-Impeccable-Client` header, and `?channel=beta` on the bundle resolver, for an install that chose the beta channel.

Under the same runner every other spec gives the same result with both builds, step for step, but for the steps that read the version from recipe.yaml (cert/checklist.mjs's `--version` and cert/sampled.mjs's SARIF driver), which 0.1.37-1 fails by design (registry, fonts and telemetry need the kernel's proxy, threads and users, and notices the installed package, so CI's cert checks those). An edit hook run with a session id (PostToolUse twice, SessionStart, Stop) exits 0 on both builds with no trap.

CI's patch rejected the cli's `Cargo.toml` (the new shot and distill dependencies are in its context), both `lib.rs` hunks (the new `measure`, `shot_views`, `harness_catalog` and `agent_lines` modules), `foundations.rs`'s `outside` (it takes `--recheck`'s flag), three `loop_connect.rs` hunks (the staging origin in `ACCOUNTS`, the sign-in step, which now names account's `login_command`, and the agent lookup, which gained Antigravity's fallback to its app's own server) and nine `router.rs` hunks (the `--json` buffer, which now passes `health_next`; the `motion-capture` and `detect` arms, `detect` taking it too; the `skills` arm, beside the new `harnesses` and `agent-lines` arms; the `install` / `update` arms and both halves of the `context` arm, which upstream rewrote without its `ACCOUNT:` line; the `serve-question` to `shot` arms, beside the new `measure`; the `build-phase` and `hook` arms, the hook now taking the session lines; `detect`'s doc comment; and `register_browser_host`'s gate, where upstream put the new `on_stderr`). 0001 is regenerated against a clean engine-v0.1.38 by a three-way merge (0.1.37 → 0.1.37 + 0001 → 0.1.38): every hunk applies at its own line with no offset or fuzz, the patched tree is byte-identical to the merge result, and 0002 applies unchanged. With the conflicts resolved but nothing more, the wasm build does not compile: `error[E0433]: cannot find switch_sync in crate` at crates/cli/src/loop_connect.rs:825 and :1219 (`loop connect` now reads where a harness's How we build lines come from), so `switch_sync.rs` now builds on wasm with its sync (the account's switches, its cache, its worker and `switches-refresh`) left out. `loop_connect.rs`'s new `tell_how_we_build` (the account's switches, after a connect or disconnect) is a no-op on wasm, `root_usage` is `help_for(false)` there, `on_stderr` (login's) is native, and the wasm `detect` routes `--fix`, `--write` and `--rule` as upstream's does. hook_sessions.rs's new temp name is on `impeccable_common::process_id()` (`std::process::id()` panics with `no pids on this platform` on wasm32-wasip1). It is reached only after a `File::lock`, which std answers `lock() not supported` there (both checked with a wasm32-wasip1 probe under Node's WASI), so the hook's new per-session state fails open, as upstream does when the lock can't be taken. The hunks that moved stay in their functions: agents' `private_atomic_write` (+17), `agent_block.rs`'s `git` (-15), `foundations.rs`'s `run` (+6), `loop_connect.rs`'s account helpers, `init_target`, `mcp_command`, `write_launcher`, `target_env` and `mcp_lock`, `router.rs`'s `run_inner` arms, `detect`, `scan_after_login`, `sign_in_summary`, `health_scan`, `register_browser_host`, the wasm `detect`, `is_scan`, `KNOWN_VERBS` and `url_engine`, `serve_question.rs`'s hunks (its git, state and browser helpers, 1 line up, and its tests, up to 69), `concept_seed.rs`'s `temp_dir`, skills' test `tmp_dir`, `context_cli.rs`'s `probe_image_tools`, telemetry's `unique_suffix` and `commands.rs`'s `prompt_for_providers` and `prompt_detected_install_mode` (+28). No new third-party crates: the lock adds only the shot and distill workspace crates.

### 0.1.38-1's initial heap (cert/stress.mjs, homescoop#1287)

CI's cert failed once at 96f4cca9 with `the wasm memory stays within the initial heap (peak 69184 kB, limit 65536 kB)`. It had passed on 11c2c108 and on every 0.1.37 and 0.1.35 run, each at 64 MiB. The cause is the measurement, not 0.1.38. `detect --json` allocates its last, and most, memory at its very end, when the cli's `--json` buffer holds the whole output (6.55 MB for the stress site's 15,274 findings), parses it and prints it again. The memory grows once, right before that write, and detect exits soon after, so a VmSize poll once a second rarely sees it. Under Node's WASI (stub WASIX imports, no threads), on the same 600 pages, the memory stays at the 65536 kB initial heap through all 1,223 opens and 2,400 reads and then grows once, before the first write to stdout: to 68800 kB with 0.1.37-1's npm module and to 69184 kB with the rebased 0.1.38 build. Their output is byte for byte the same. So 0.1.37-1 outgrew its heap too, and 0.1.38 grows 384 kB (0.6%) more.

cert/stress.mjs now reads VmSize in each round while detect is blocked writing its output into a pipe the round reads only after that poll (`exec`, so `/proc/<pid>` is detect's). Wasm memory never shrinks, so the value read is the end-of-run peak, every time. The spec checks that it is exactly recipe.yaml's initial heap, read from the recipe: the memory never grew. recipe.yaml's heap is 80 MiB (12 MiB, 18%, over the 67.6 MiB peak), and measured-peak is 68 MiB. Nothing depends on 64 MiB: the heap is only #1287's mitigation, sized from the measured peak, and check-threaded-heap compares the linked heap with the recipe's. With the new spec, 0.1.37-1 fails at its first round: its end-of-run memory is 68800 kB, past its own 64 MiB heap and not the recipe's 81920 kB. The round's logic was checked with host bash 5.3 and a stand-in `impeccable` that writes 6.5 MB: the poll reads the stand-in's status while it is blocked in the write, before it can change it, and the round's exit code is the stand-in's (pipefail). The kernel run is CI's.

## 0.1.39-1: pro and plan-refresh refuse, no PLAN: line, the opt-out that still rolls, IMPECCABLE_OFFLINE, and upstream's text changes (cert/account.mjs, cert/telemetry.mjs, cert/fix.mjs, cert/designer.mjs, cert/setup.mjs, cert/world.mjs, cert/switches.mjs, cert/stores.mjs, cert/scans.mjs, cert/scope.mjs, test/e2e/http.test.mjs, 2026-12-15)

engine-v0.1.39 adds `pro` (what Pro and Team add, printed only while sign-in is open, otherwise `Unknown command`) and the hidden `plan-refresh` (a background entitlement read). `context` gains a `PLAN:` line for a signed-in Pro or Team person while sign-in is offered: the router reads account's kept plan and hands it to `context` in `IMPECCABLE_CONTEXT_PLAN`, clearing any value from outside first. `--help` lists only the free commands, `foundations` among them, plus a `pro` row once sign-in is open. `logout` also takes out a Codex session hook that `login` now writes. Telemetry changed for an opt-out: `concept-seed` still rolls through the API, `context` still checks for updates, and only the choice ping is skipped. The new `IMPECCABLE_OFFLINE` skips the roll and the update check. The notice loses "and stay free" and "That also turns off world building and auto updates", and the status line says only `No choice is sent.`. `designer answer` refuses a version whose css has a selector that doesn't start with `.v-root`. Loop is offered for Antigravity, so loop's usage names `loop connect [--agent claude|codex|antigravity]`. The catalog's loop line names `impeccable designer`, the old `loop.post` line is kept as its alias, and `RESOLVED_CONTEXT` and `CONTEXT_STALE` are one line each. The static engine resolves `rem` against the `<html>` element's font size instead of a fixed 16px. The edit hook judges an edit by the lines it changed, against a baseline from the edit's own original file (for HTML too), so findings that were there before the edit are no longer reported, and it no longer prints a clean-edit ack.

The published 0.1.38-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.38-1`, `bin/impeccable.wasm` sha256 f7af08de…ab9bc) fails each changed spec. Checked with that module and the rebased 0001's build (a cargo release build for wasm32-wasip1-threads with 0002 and the 80 MiB initial heap, without wasm-opt or the path remapping, sha256 4b8f2a4c…b341bb). Each spec ran unchanged under Node's WASI with stub WASIX imports, the spec's `cwd` preopened as `.` and each top-level directory as itself. Every step passes with the rebased build. With 0.1.38-1:

- `cert/account.mjs`: `impeccable pro` and `plan-refresh` answer `Unknown command: "<verb>"` (rc 1).
- `cert/fix.mjs`: `--help` has no `foundations` row.
- `cert/designer.mjs`: `designer answer d1 hero.json` (version 2's css `.v-root .card, .hero`) answers the macOS line instead of naming `.hero`.
- `cert/setup.mjs` and `cert/world.mjs`: loop's usage names `loop connect [--agent claude|codex]`.
- `cert/switches.mjs`: the catalog's loop line has no designer sentence.
- `cert/stores.mjs`: `RESOLVED_CONTEXT:` is followed by its JSON on the lines below.
- `cert/scope.mjs`: the headline edit on a page full of earlier findings gets a PostToolUse report of four of them (`gradient-text` at L11, two `low-contrast` and `dark-glow` at L12), where 0.1.39's edit scope reports none.
- `cert/scans.mjs`: `rem` reads 16px whatever the root's size. `rem-root-down.html` (`html` at 62.5%, `p` at 1.1rem) gives `[]` rc 0, and `rem-root-up.html` (`html` at 125%, `p` at 0.7rem) gives `tiny-text` `11.2px body text`.
- `cert/telemetry.mjs`: the status line with `DO_NOT_TRACK=1` says `Impeccable does not contact the roll API or check for updates: …`.
  - An opted-out `context` with a skill at v1.0.0 makes no update check.
  - An opted-out roll makes no request (`source: degraded`, `telemetry is off (…), so the roll service was not contacted`).
  - `IMPECCABLE_OFFLINE=1` still rolls through the API.
  - Its notice still says `so it can suggest better ones and stay free`.
  - This spec needs the kernel's users and proxy, so CI's cert runs it. The status line was checked with both modules under the runner above.
- `test/e2e/http.test.mjs`: 0.1.38-1's opted-out roll sends no request, so it has no query or headers to compare, and its `IMPECCABLE_OFFLINE` roll reaches the API. That test needs the kernel's sockets, so CI's test job is its run.

account.mjs's `PLAN:` check passes with 0.1.38-1, which has no plan line at all. It guards 0001: a build of the rebased 0001 without the router's wasm clear of `IMPECCABLE_CONTEXT_PLAN` (sha256 daa7ef76…25fd4b) prints `PLAN: pro` and `PLAN: team` for `IMPECCABLE_CONTEXT_PLAN=pro` and `team`, and fails that step. Every other spec gives the same result with both builds under the same runner, step for step, except the steps that read the version from recipe.yaml. CI's cert checks fonts, registry, telemetry, notices and stress, which need the kernel's proxy, threads, users, the installed package or bash.

CI's patch rejected three `router.rs` hunks:
- 8: the account arms, where `pro` and `plan-refresh` are new and `logout` now removes Codex's session hook;
- 17: the `hook` arm, whose session-line callback now takes the harness;
- 28: `root_usage`'s doc comment, rewritten with `PRO_ROWS` gone.

0001 is regenerated against a clean engine-v0.1.39 by a three-way merge (0.1.38 → 0.1.38 + 0001 → 0.1.39). Every hunk applies at its own line with no offset or fuzz, the patched tree is byte-identical to the merge result, and 0002 applies unchanged.

Resolving the conflicts was not enough to build for wasm. 0001 also:
- clears `IMPECCABLE_CONTEXT_PLAN` by its context-crate name on wasm. Upstream clears it through `impeccable_account::plan_hint::ENV`, and account is not a wasm dependency of the cli;
- keeps the `context` arm's `plan_hint::at_boot` native;
- has `codex_session.rs` (new, and reached from `switch_sync::source`, which wasm builds) and `loop_connect.rs`'s new `launcher_path` take `IMPECCABLE_HOME` from the cli's copy of account's `config.rs`.

`codex_session`'s writes (`install` after `login`, `remove` after `logout`, and `set` with its `std::process::id()` temp name) are reached only from native code. So is `loop_connect.rs`'s new `run_cli` log name: it runs only from `loop connect` and `loop disconnect`, which refuse off macOS, or after `--mcp-only`, which refuses on wasm first. `cargo check -p impeccable` passes for wasm32-wasip1-threads and natively.

The hunks that moved stay in their functions:
- `agent_block.rs`'s `write` and `git` (+2);
- `lib.rs`'s second module gate (+1);
- `loop_connect.rs`'s `target_env`, `signed_in`, `tell_how_we_build` and `resolve` (+4) and `mcp_lock` (+21);
- `router.rs`'s `run_inner` arms, `detect`, `scan_after_login`, `sign_in_summary`, `health_scan`, `register_browser_host`, the wasm `detect` and `is_scan` (+30) and `KNOWN_VERBS` (+32);
- `concept_seed.rs`'s test `temp_dir` (-2), telemetry's `unique_suffix` (+7), `engines.rs`'s `MissingUrlEngine::detect_url` (+14) and `commands.rs`'s `prompt_for_providers` and `prompt_detected_install_mode` (+3).

No new crates: the lock only renumbers the workspace.

### 0.1.39-1's heap (cert/stress.mjs)

Under the same runner, on the stress site's 600 pages, `detect --json` gives byte-identical output with 0.1.38-1 and the rebased 0.1.39 build (6,550,628 bytes). At the 80 MiB heap both end at exactly 81920 kB: the memory never grows. Built with a 64 MiB heap, 0.1.39 ends at 69184 kB, as 0.1.38 did, so recipe.yaml keeps 80 MiB and its 68 MiB measured peak.

## 0.1.40-1: foundations and health gone, design-refresh and agent-lines-refresh refuse, IMAGE_TOOLS after an image, and context's slimmer boot (cert/boot.mjs, cert/foundations.mjs, cert/account.mjs, cert/setup.mjs, cert/fix.mjs, cert/design.mjs, cert/designer.mjs, cert/world.mjs, cert/stores.mjs, 2026-12-16)

engine-v0.1.40 removes `foundations` (the roadmap, its npm registry checks and its deployed-site checks) and `health` (design health uploads): both answer upstream's `Unknown command`, and neither is in `--help`. A signed-in full `detect` now uploads the repository's DESIGN.md instead (account's `design_sync`), and the hidden `health-design-refresh` is `design-refresh`. `context` reads cached How we build choices (`HOW_WE_BUILD: skip-layouts` and `skip-directions`, set by the router from the account in `IMPECCABLE_CONTEXT_HOW_WE_BUILD`, which it clears first) and refreshes them with the hidden `agent-lines-refresh`. It prints `TASTE_SETTLED` before a cached Taste whose service marked it settled, and `TASTE_APPLY` only with `skip-directions` on too. `context` no longer prints `IMAGE_TOOLS` or the `BUILD_PATH_DEFAULT` essay: `RESOLVED_CONTEXT` leaves out null keys and a `repoRoot` equal to `projectRoot` and carries `buildPath`. `--command <name>` keeps `AUTONOMY_DIRECTIVE_CHECK`, `SUBAGENT_AUTHORIZATION` and `IMAGE_GEN_AVAILABLE` only for the commands that need them, and most directives are shorter. `generate-image` and `embed-prompt` print `IMAGE_TOOLS` after the image, probing `PATH` in-process instead of running `which`. A surface roll with `OPENAI_API_KEY` set ends its PRESENTATION block with the image-generation fallback. `design-lookup` finds components listed under `## Components` (and named by a subheading) by any spelling (`alert-dialog` finds `AlertDialog`), and the DESIGN.md map adds a `Components (N):` line and `Type sizes:`. The designer takes Loop's new remove and apply requests, so `designer applied`'s help row now reads `say the source has the kept version, or the removal`. Loop is offered for Cursor again (its wake needs Loop 0.2.6) and `loop connect` skips an agent whose Loop is too old to wake it.

The published 0.1.39-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.39-1`, `bin/impeccable.wasm` sha256 e8bec633…123a2) fails each changed spec, and a local `host-run.sh` build of the rebased 0001 (with 0002, the 80 MiB heap and wasm-opt; sha256 21790536…bdfd4) passes every spec. Both ran through `scripts/browser-cert/run.mjs` on the cert kernel (slicc-kernel 1.134.3, users enforce). With 0.1.39-1:

- `cert/foundations.mjs`: `foundations` runs (`Foundations: 2 of 13 in place`, rc 0).
- `cert/account.mjs`: `design-refresh` answers `Unknown command: "design-refresh"`.
- `cert/setup.mjs`: the same for `design-refresh`.
- `cert/fix.mjs`: `--help` lists `foundations`.
- `cert/design.mjs`: `context`'s map ends with the old `Lookup: … prints one token, component or section, with its file.` line.
- `cert/designer.mjs`: `designer applied`'s help row reads `say the kept version is in the source`.
- `cert/world.mjs`: a settled Taste cache prints no `TASTE_SETTLED`.
- `cert/boot.mjs`: `context` prints `IMAGE_TOOLS: no image converter found …` and `BUILD_PATH_DEFAULT: code (from .impeccable/config.json). …` at boot, and `RESOLVED_CONTEXT` has `"targetPath":null`, a `repoRoot` equal to `projectRoot`, `"surfaceBriefPath":null` and `"surfaceBriefReason":"none"`.

cert/stores.mjs only loses its two `foundations` steps and passes with both. account.mjs's `IMPECCABLE_CONTEXT_HOW_WE_BUILD` step passes with 0.1.39-1 too, which has no How we build lines; upstream's router clears the variable on every target, so it guards that no build ever prints a choice that came from outside.

boot.mjs's `IMAGE_TOOLS` steps guard 0001. The in-process probe splits `PATH` with `std::env::split_paths`, which is `panic!("unsupported")` on WASI. A build of the rebased 0001 without its `context_cli.rs` hunk (sha256 40399388…1d4d4) prints the `IMAGE:` line and then panics at `library/std/src/sys/paths/unsupported.rs:18:5` (rc 134, `wasm trap: unreachable`) in boot.mjs's first `generate-image` and in cert/checklist.mjs's fake `generate-image`. 0001 splits `PATH` on `:` on wasm, as unix does. Empty entries are `.`, as on unix. Upstream's non-unix `is_executable_file` answers true for any regular file, so a file named after a converter counts. The kernel's default `PATH` has none of the four, and `generate-image` there prints `IMAGE_TOOLS: no image converter found …`.

CI's patch failed on the cli's `Cargo.toml`: upstream dropped `impeccable-foundations-scan`, `regex` (now a dev-dependency), `ureq`, `rustls` and `webpki-roots` beside the lines 0001 moves. Other hunks applied only with offsets or fuzz. 0001 is regenerated against a clean engine-v0.1.40 by a three-way merge (0.1.39 → 0.1.39 + 0001 → 0.1.40, `git merge-file` per file). Three files had conflicts: the cli's `Cargo.toml`, eleven spots in `router.rs` (the `--json` buffer without `health_next` and `take_next`, the new How we build clear and `boot_origin`, the `detect`, `health`, `health-design-refresh` and `agent-lines-refresh` arms, `detect`'s doc comment, and the removed `scan_after_login`, `LAST_SCAN` and `health_scan`), and `context_cli.rs`'s `probe_image_tools`, which upstream rewrote. Every hunk applies at its own line with no offset or fuzz (`patch -F0`), the patched tree is byte-identical to the merge result, and 0002 applies unchanged. The three `foundations` files' hunks went with the files.

The resolution follows upstream:
- the cli's Cargo.toml keeps 0001's native-only account, mcp, browser, base64 and libc, and drops the wasm `wasix-ureq` that only foundations' registry checks used;
- `boot_origin` (account's `repo::Origin`) is native with the scheduled refreshes it comes from;
- `design-refresh` and `agent-lines-refresh` join the account refusals;
- `health` and `health-design-refresh` leave them, so they answer `Unknown command` as upstream does;
- the wasm `detect` takes no `health_next`;
- `IMPECCABLE_CONTEXT_HOW_WE_BUILD` is cleared by upstream's own line, since its name is the context crate's.

With that, the wasm build compiled with no further change.

The hunks that moved stay in their functions and keep their gates:
- `lib.rs`'s second module gate (−1);
- `loop_connect.rs`'s `target_env`, `signed_in` and the sign-in step, `tell_how_we_build`, `resolve`, `mcp_lock` and `launcher_path` (+24);
- `router.rs`'s `run_inner` arms (−14 to +7; the `install` / `update` and `context` gates, one hunk in 0.1.39, are two now), `detect` (+6), `sign_in_summary` (−126, after upstream removed `scan_after_login`), `on_stderr`, `register_browser_host`, the wasm `detect` and `is_scan` (−166, after `health_scan` went too), and `url_engine` and `root_usage` (−167);
- `concept_seed.rs`'s test `temp_dir` (+7) and `generate_image.rs`'s test `serve` and `temp` (+2).

The code new in 0.1.40 has no `std::process::id()`, `std::process::Command` or `split_paths` reachable on wasm but `probe_image_tools`. The designer's new `sandboxed` check (`std::process::id()` and `ps`) is inside its macOS half, and `spawn_refresh_args` for `agent-lines-refresh` is in the native `context` arm. No new crates: the lock drops foundations-scan, rustls and webpki-roots from the cli's list and adds base64 to the browser extension's wasm crate, which the cli doesn't build.

### 0.1.40-1's heap (cert/stress.mjs)

On the cert kernel, six rounds of `detect --json` over the stress site's 600 pages end at exactly 80 MiB with the 80 MiB heap (0 traps): the memory never grows. Built with a 64 MiB heap (sha256 2ff194ae…0c3f1), 0.1.40 ends at 69184 kB in every round, as 0.1.39 and 0.1.38 did, so recipe.yaml keeps 80 MiB and its 68 MiB measured peak.

## 0.1.41-1: Claude Code hook-only, designer --wait, loop connect --upgrade / --check, designer-hook, the agents engine's IMPECCABLE_HOME and Antigravity approvals (cert/switches.mjs, cert/designer.mjs, cert/journal.mjs, cert/account.mjs, 2026-12-17)

engine-v0.1.41 makes Claude Code hook-only: its How we build and Loop lines reach each session through a user-level `SessionStart` hook (`claude_session.rs`, installed by `login`, `loop connect` and `switches-refresh`) instead of a block in `CLAUDE.md`, so `switches` no longer lists `~/.claude/CLAUDE.md`. opencode's `~/.config/opencode/AGENTS.md` is listed once its config folder exists, and the catalog's loop line now asks for `npx impeccable designer --wait` beside a dev server (the 0.1.39 / 0.1.40 line is an alias). `designer --wait` starts the designer if needed and waits for Loop's next request with no deadline. `loop connect --upgrade` / `--check` upgrade (or list) the Loop hooks in every config folder that already has them, and `loop update` runs that upgrade. The hidden `designer-hook` is Claude Code's new `PostToolUse` hook, which reminds the agent to run `designer --wait` after it starts a dev server (macOS only). `loop connect` hands a fresh sign-in to Loop over its socket (`loop_signin.rs`). The agents engine keeps its journals in `IMPECCABLE_HOME/agents` when that is set and writes Antigravity's MCP approval (`mcp(impeccable/*)` in `antigravity-cli/settings.json`). `context` prints `FOUNDATIONS_CONNECT:` and `LOOP_ROUND:` beside `PLAN:` only, and build-phase's `finish --disposition ship` adds a Foundations connect hint for a Pro folder without a GitHub remote. Cursor is "Grok Build" in upstream's text, and `.grok` is "Grok Build TUI".

The published 0.1.40-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.40-1`, `bin/impeccable.wasm` sha256 ead4796e…11e25) fails each changed spec, and a local `host-run.sh` build of the rebased 0001 (with 0002, the 80 MiB heap and wasm-opt; sha256 2dc6a453…17eb) passes every spec. Both ran through `scripts/browser-cert/run.mjs` on the cert kernel (slicc-kernel 1.134.3, users enforce). With 0.1.40-1:

- `cert/designer.mjs`: `designer --help` starts `Usage: impeccable designer [next | answer …` with no `--wait`.
- `cert/switches.mjs`: `init` names `Claude Code, Cursor, Codex`.
- `cert/journal.mjs`: with `IMPECCABLE_HOME` set, `agents apply` writes its journal to `~/.impeccable/agents`, so `<home>/imphome/agents` doesn't exist.

A probe of every new step against 0.1.40-1 under the same runner: `designer --wait` prints the usage, `designer-hook` answers `Unknown command: "designer-hook"`, `loop` lists no `--upgrade|--check`, `loop connect --upgrade` and `--check` (with or without `--agent`) print the usage instead of the macOS line, `loop connect --upgrade --json` answers `{"ok":false,"error":…}` with no `cliVersion`, `loop connect --check now` prints the usage without the `--upgrade and --check go with loop connect …` line, `switches` lists `Claude Code (~/.claude/CLAUDE.md)` and no opencode, the catalog's loop line is the 0.1.40 one, the Antigravity approval spec is refused with `MCP approvals require Codex or Cursor`, and the unsupported-harness message names Cursor. account.mjs's `FOUNDATIONS_CONNECT` / `LOOP_ROUND` step passes with 0.1.40-1 too, which has neither line; upstream's router clears `IMPECCABLE_CONTEXT_FOUNDATIONS_CONNECT` on every target, so it guards that no build prints a connect URL that came from outside.

CI's patch rejected three hunks: `loop_connect.rs`'s `launcher_path` (13, upstream's new Windows branch) and two of `router.rs`'s: the plan clear (4), beside which upstream now clears `IMPECCABLE_CONTEXT_FOUNDATIONS_CONNECT`, and the skills, loop, designer and harnesses arms (11), where the new `designer-hook` arm sits. Others applied only with fuzz: `lib.rs`'s second module gate, `loop_connect.rs`'s `mcp_lock`, `loop_install.rs`'s `after_login`, and `router.rs`'s `logout` arm and wasm `detect`. 0001 is regenerated against a clean engine-v0.1.41 by a three-way merge (0.1.40 → 0.1.40 + 0001 → 0.1.41, `git merge-file` per file). Two spots conflicted: `launcher_path`, which keeps upstream's new body over the cli's account `config.rs`, and the plan clear, which keeps 0001's wasm clear of `IMPECCABLE_CONTEXT_PLAN` beside upstream's new line. Every hunk applies at its own line with no offset or fuzz (`patch -F0`, GNU patch and `git apply --check`), the patched tree is byte-identical to the merge result, and 0002 applies unchanged.

Resolving the conflicts was not enough to build for wasm. 0001 also:
- keeps `connect_text`'s new sign-in handoff (`impeccable_account::login_for_loop`, `loop_signin.rs`) native;
- keeps `disconnect`'s session hook reinstall after a recorded sign-in (`impeccable_account::sign_in_recorded`) native;
- keeps the router's `is_build_finish_ship`, `foundations_connect_url` and `foundations_connect_hint` native, with the build-phase arm (browser capture) and the plan they read;
- builds `install_sign_in.rs` on wasm, since `loop_connect.rs` and the new `claude_session.rs` read its `own_home`, with `add_mcp` and `signed_in_service` (account) left out and the rest allowed to go unused.

`cargo check -p impeccable` passes for wasm32-wasip1-threads; the only new warnings are unused code in `loop_signin.rs`, `claude_session.rs` and `loop_connect.rs`.

The hunks that moved stay in their functions and keep their gates: `agent_block.rs`'s `write` (+2) and `git` (−1); `loop_connect.rs`'s `target_env`, `signed_in` and the sign-in step (+355), `tell_how_we_build` (+419), `resolve`'s `PATH` split (+477) and `mcp_lock` (+942); `loop_install.rs`'s `after_login` (+81); `router.rs`'s `run_inner` arms (+1 to +15), `detect`, `sign_in_summary`, `on_stderr`, `register_browser_host`, the wasm `detect` and `is_scan` (+15), `KNOWN_VERBS` (+16) and `root_usage` (+126); and `serve_question.rs`'s gates (+10 to +64). `context_cli.rs`'s `path_search_dirs` `PATH` split (0.1.40) applies at its own line, unchanged, and the account and MCP refusals are the same list: 0.1.41 adds no account verb.

The code new in 0.1.41 reaches no `std::process::id()`, `split_paths`, `std::process::Command` or Unix socket on wasm: `designer_hook.rs`'s socket check and `loop_signin.rs` are `cfg(target_os = "macos")`, `designer --wait` is in the designer's macOS half, `loop connect --upgrade` / `--check` refuse off macOS before anything runs, and `launcher_path`'s non-unix `current_exe()` returns an error on WASI and is reached only from native or macOS-only code. No new crates for wasm: the lock only renumbers the workspace and adds `image` to the mcp crate.

### 0.1.41-1's heap (cert/stress.mjs)

On the cert kernel, six rounds of `detect --json` over the stress site's 600 pages end at exactly 80 MiB with the 80 MiB heap (0 traps): the memory never grows. Built with a 64 MiB heap (sha256 ad342d10…0e50a), 0.1.41 ends at 69184 kB in every round, as 0.1.40, 0.1.39 and 0.1.38 did, so recipe.yaml keeps 80 MiB and its 68 MiB measured peak.

## 0.1.42-2: hooks install-codex refuses on WASI (cert/codex.mjs, homescoop#2579, 2026-12-17)

engine-v0.1.42 adds `impeccable hooks install-codex`, which installs Impeccable's user-level Codex design hooks (`PostToolUse` and `Stop` in `$CODEX_HOME/hooks.json`) around a launcher under `~/.impeccable/codex-hooks/` that runs a staged copy of the running engine binary. It finds that binary with `std::env::current_exe()`, which errs on WASI, so 0.1.42-1's `--help` promised the install and the install itself failed. 0001 now answers `hooks install-codex` on wasm (also as `hook-admin`, in any case, and with `--help` or `-h`) with `impeccable hooks install-codex: Codex's hooks run the native engine binary, which this WASI build for SLICC doesn't have; not available in this build yet` and exit 1, in the router, before the hooks admin runs.

`cert/codex.mjs` against the published 0.1.42-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.42-1`, `bin/impeccable.wasm` sha256 54a93c0d…91261) through `scripts/browser-cert/run.mjs --spec codex.mjs` on the cert kernel (slicc-kernel 1.134.3, users enforce):

```text
browser-cert: FAIL packages/wasi-impeccable/cert/codex.mjs
AssertionError [ERR_ASSERTION]: hooks install-codex → rc=1
--- stdout

--- stderr
Error: Could not resolve engine binary: operation not supported on this platform

+ actual - expected

+ 'Error: Could not resolve engine binary: operation not supported on this platform\n'
- "impeccable hooks install-codex: Codex's hooks run the native engine binary, which this WASI build for SLICC doesn't have; not available in this build yet\n"
```

The spec's other steps (nothing written, `hooks status`, `uninstall-codex`, an unknown action and `decline-codex-offer`) pass with 0.1.42-1 too: upstream fails before it writes anything, and the rest of `hooks` is upstream's in both. A local `host-run.sh` build of 0.1.42-2 (sha256 eff5ee79…a8fd4f) passes codex.mjs, checklist.mjs, account.mjs and mcp.mjs under the same runner.

The other code new in 0.1.42 that could reach the native engine doesn't on wasm. `uninstall-codex` and `decline-codex-offer` only edit files. `context`'s Codex plugin offer (`OPENAI_PLUGIN_LOCAL_HOOKS_OFFER`, which names `hooks install-codex`) needs upstream's host check to see a local Codex, and that check answers macOS or Windows only. The Codex hook trust after `install` and `update` (`codex_trust::trust_user_skill_hooks`) is called only from the native `login`, `skills`, `install` and `update` arms, and returns off unix upstream. No other `current_exe()` is new.

0.1.42-1 took 0001 unchanged from 0.1.41-1. Its hunks matched, but GNU `patch -F0` placed `router.rs`'s hunks 8 to 31 (+2 to +5), `loop_connect.rs`'s 11 to 15 (+38 to +52), `context_cli.rs`'s one (+65) and the context crate's `lib.rs` (+1) at an offset. 0001 is regenerated with `diff -u` against a clean engine-v0.1.42 per file. Only those hunk headers and the new arm change, every hunk applies at its own line with no offset or fuzz, and 0002 applies unchanged.

## 0.1.43-1: empty and commented opencode.json (cert/journal.mjs, homescoop#2588, 2026-12-18)

engine-v0.1.43 changes how the agents engine reads the JSON files it journals entries into. An empty or whitespace-only file now reads as `{}` for every harness, and Antigravity, Cursor and opencode files are read as JSONC: `//` and `/* */` comments and trailing commas (the new `crates/common/src/jsonc.rs`, `render.rs`'s `parse_unique_json_for`). On a commented file, apply and undo splice the one entry into the text and keep every comment. 0001 doesn't touch this code, and 0.1.43-1 took it as upstream has it. This is cert-only: the package isn't rebuilt, and the rows run against the published 0.1.43-1.

cert/journal.mjs's new rows, for an opencode spec with the local entry upstream's `loop connect` writes:
- an empty and a whitespace-only `opencode.json`: apply writes exactly the pretty-printed `{mcp: {impeccable: …}}`, and undo puts the empty file back byte for byte;
- a commented `opencode.json` (a `//` and a `/* */` comment, trailing commas, `$schema`, a theme and the person's own `mine` server): apply keeps every byte and adds the entry after the comment that ends `mcp`. Apply again adds one more whitespace-only line before the entry: upstream's splice keeps the closing brace's indent as a line each time it writes. The cert pins that, so an upstream fix fails it on a later bump. Undo puts the file back byte for byte;
- the same file with a comment the person added after apply: undo takes out only the entry. The new comment and the rest stay, `mine`'s trailing comma is dropped, and conflicts is `[]`;
- an `opencode.json` that isn't JSON (unclosed braces, an unterminated block comment, a duplicate key): plan and apply exit 4 with empty stderr and exactly `{"schemaVersion":1,"ok":false,"error":{"code":"invalid_settings","message":"Invalid MCP JSON"}}`. The file is unchanged, status says not installed, and undo answers `{"removed":false,"conflicts":[]}`.

`scripts/browser-cert/run.mjs --spec journal.mjs` on the cert kernel (slicc-kernel 1.134.3, users enforce), with the published tarballs (`npm pack`):
- **0.1.43-1** (tarball sha256 de949a93…b7c12, `bin/impeccable.wasm` 9b95eca9…1c605e) passes.
- **0.1.42-2** (tarball sha256 c34cd6f8…12f5f2, `bin/impeccable.wasm` b4784e1a…a2c914c) passes every earlier row and fails at the first new one:

```text
browser-cert: FAIL packages/wasi-impeccable/cert/journal.mjs
AssertionError [ERR_ASSERTION]: agents apply (ocempty/opencode.json) → rc=4
--- stdout
{"schemaVersion":1,"ok":false,"error":{"code":"invalid_settings","message":"Invalid MCP JSON"}}
--- stderr


4 !== 0
```

A probe of every new step against 0.1.42-2, under the same runner: plan and apply refuse the empty, the whitespace-only and both commented files (with and without an `mcp` section) with that same `Invalid MCP JSON` answer (exit 4). Nothing is written, status says not installed, and undo removes nothing. The three invalid files get the same answer from both builds, so those rows guard that 0.1.43 still refuses them and leaves them alone. They are not part of this NEGATIVE.

## 0.1.46-1: comp-spec --inspect-map, and #2098's cert rows (homescoop#2098, 2026-12-19)

All runs below are `scripts/browser-cert/run.mjs --spec <file>` on the cert kernel (slicc-kernel 1.134.3, users enforce), against the published tarballs (`npm pack`) and CI's host build of 0.1.46-1 (run 50456629649, head 36c182f7, tarball sha256 055236f1…09d31d, `bin/impeccable.wasm` 1ece4254…a6d81a).

### comp-spec --inspect-map (cert/compmap.mjs)

`comp-spec --comp <png> --regions <json> --inspect-map` names its default output folder `.impeccable/build/map-inspections/<nanos>-<pid>` with `std::process::id()`, which panics on wasm32-wasip1. It builds that name before it reads `--out-dir`, so every map inspection trapped. 0001 now takes `impeccable_common::process_id()` there.

- **0.1.46-1** passes.
- **0.1.44-1** (tarball sha256 7b8c8052…340bde) fails at the first step, and `--out-dir insp` traps the same way:

```text
browser-cert: FAIL packages/wasi-impeccable/cert/compmap.mjs
AssertionError [ERR_ASSERTION]: comp-spec --inspect-map → rc=134
--- stdout

--- stderr

thread 'main' (1) panicked at /rustc/48a229ceaefd4985c50990b14116b6d856af0985/library/std/src/sys/process/unsupported.rs:336:5:
no pids on this platform
note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace
impeccable: wasm trap: unreachable
```

The other `std::process::id()` calls #2098 names are in code the wasm never runs, so 0001 leaves them alone. `build-phase` refuses on wasm with `needs browser capture` before comp-verbs' `atomic_report` or its quarantine runs. `capture_service.rs` and the browser crate (`cdp.rs`, `screenshot_contrast.rs`) aren't built for wasm. The remaining calls outside tests in 0.1.46 + 0001 are native or macOS-only: loop install and connect, designer, the engine download (it returns first: no platform tag on WASI), hooks install-codex, codex_session's hook writes, engine_cleanup, and the account, mcp, setup_report and walkthrough code.

### 0.1.43's JSONC and empty files for the other harnesses (cert/journal.mjs)

New rows: a commented Cursor `mcp.json` and Antigravity `config/mcp_config.json`, where apply and undo keep every comment; a commented Antigravity `antigravity-cli/settings.json`, whose approval apply refuses with `Refusing to strip comments from <path>` (exit 4) and leaves the file alone; and an empty Copilot `mcp-config.json`, Claude Code `settings.json` and Codex `hooks.json`, which apply fills and undo empties again.

- **0.1.46-1** and **0.1.44-1** pass.
- **0.1.42-2** (tarball sha256 c34cd6f8…12f5f2) already fails at 0.1.43's opencode rows. With those rows taken out, it fails at the first new one:

```text
AssertionError [ERR_ASSERTION]: agents plan (a commented mcp.json) → rc=4
--- stdout
{"schemaVersion":1,"ok":false,"error":{"code":"invalid_settings","message":"Invalid MCP JSON"}}
```

With the JSONC rows taken out too, it fails at the first empty hooks file: `agents apply (an empty claude settings.json) → rc=4`, `Refusing non-plain JSON at /home/impjournal/clempty/settings.json`. A probe of each new step on 0.1.42-2 gives `Invalid MCP JSON` (exit 4) for the commented Cursor and Antigravity files, the commented approvals file (instead of the strip-comments refusal) and the empty Copilot file, and writes nothing.

### Memory past the initial heap (cert/stress.mjs) and the innermost finding (cert/deep.mjs)

These rows cover code 0.1.44-1 already has, so 0.1.44-1 passes them, as 0.1.46-1 does. They aren't vacuous:
- **stress.mjs:** the seventh run is the 600-page site twice. It ends at 125 MiB, past the 80 MiB initial heap, with 0 traps, and each half's findings are exactly the 600-page run's. The six 600-page rounds end at exactly 80 MiB, so the grew-past-the-heap check fails on that site. The row now exercises 0002's refresh path, which the earlier rounds never reach.
- **deep.mjs:** the 2000-deep page with plain text where the `<p>` sits is clean (rc 0), so the one low-contrast finding is the innermost element's.

Timings on this Mac: 1200 pages in 25 to 40 s, the deep page in 3.3 to 3.7 s.

## 0.1.47-1: hooks trust and --trust-hooks refuse, design-file-refresh refuses, uploads is gone, update without --yes (cert/trust.mjs, cert/update.mjs, cert/account.mjs, 2026-12-20)

All runs below are `scripts/browser-cert/run.mjs --spec <file>` on the cert kernel (slicc-kernel 1.134.3, users enforce), against the published 0.1.46-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.46-1`, tarball sha256 055236f1…09d31d) and a local `host-run.sh` build of 0.1.47-1 (tarball sha256 45db7fa5…7f8660, `bin/impeccable.wasm` 019f0c89…10bdd87).

### hooks trust and --trust-hooks (cert/trust.mjs)

engine-v0.1.47 adds `impeccable hooks trust`, which approves Impeccable's user-level hooks by starting `codex app-server` and `hermes plugins enable`, and a `--trust-hooks` flag that does the same after `install`, `update` and `skills install|update`. Neither CLI is in SLICC, so 0001 answers all of them with `needs the codex and hermes CLIs; not available in this build yet` and exit 1, in the router, before anything is installed.

- **0.1.47-1** passes.
- **0.1.46-1** fails at the first step:

```text
browser-cert: FAIL packages/wasi-impeccable/cert/trust.mjs
AssertionError [ERR_ASSERTION]: hooks trust → rc=1
--- stdout

--- stderr
Unknown action: trust
Valid: status, on, off, ignore-rule, ignore-file, ignore-value, reset
```

With the three `hooks trust` rows taken out, it fails at the first `--trust-hooks` row, having installed the bundle's skill into the site:

```text
AssertionError [ERR_ASSERTION]: install --trust-hooks -y --providers=claude --scope=project → rc=0
--- stdout
Installing for this project only, in ~/site.

Downloading impeccable skills...
Installed impeccable into: .claude (project)
```

A probe of every new step on 0.1.46-1 gives `Unknown action: trust` for `hooks trust --help` and `hook-admin trust`, and rc 0 for the `update` and `skills install|update` rows with `--trust-hooks`, which it ignores.

### update without --yes (cert/update.mjs)

Upstream's `update` now fails fast when stdin isn't a terminal and names the command to rerun with `--yes`. A WASI program's stdin is never a terminal here (0001's `Prompt::new`), so on WASI every `update` without `-y` stops there. This is upstream's behaviour, pinned so that a change to it shows up on a later bump.

- **0.1.47-1** passes.
- **0.1.46-1** asks and reads the closed stdin as yes:

```text
browser-cert: FAIL packages/wasi-impeccable/cert/update.mjs
AssertionError [ERR_ASSERTION]: update --project --providers=claude --no-hooks → rc=0
--- stdout
Updating the project install: ~/site (.claude)
Checking for updates...
Found skills in: .claude
Update skills in 1 provider folder(s)? (Y/n) Updated 1 skill(s) to v9.9.9.
Done!
```

### design-file-refresh and uploads (cert/account.mjs)

engine-v0.1.47 adds the hidden `design-file-refresh` (the worker that caches a signed-in account's DESIGN.md for a repository without one), which refuses with the other account verbs, and removes `uploads`, which now answers upstream's `Unknown command`.

- **0.1.47-1** passes.
- **0.1.46-1** fails at `design-file-refresh`:

```text
browser-cert: FAIL packages/wasi-impeccable/cert/account.mjs
AssertionError [ERR_ASSERTION]: design-file-refresh → rc=1
--- stdout

--- stderr
Unknown command: "design-file-refresh"
```

and answers `uploads` with `impeccable uploads: needs Impeccable account sign-in; not available in this build yet`.

### The rest of the checklist and the heap

The local 0.1.47-1 build passes all 31 specs on the same kernel. `cert/stress.mjs`: the six 600-page rounds end at exactly 80 MiB (0 traps, 12 to 13 s each) and the 1200-page run at 125 MiB (0 traps, 27 s). Under Node's WASI, `detect --json` over the 600-page site prints the same 15,274 findings, byte for byte, from 0.1.46-1 and 0.1.47-1, and both end at 80 MiB.

The new `std::process::id()` calls in 0.1.47 are all in tests (codex_trust.rs, context_cli.rs, design_map.rs, skills' commands.rs) or in the account crate, which isn't built for wasm.

## 0.1.49-1: the usage question in World Builder, the PATH probe for older engines, loop disconnect's flags and upstream's text changes (cert/telemetry.mjs, cert/stale.mjs, cert/designer.mjs, cert/setup.mjs, cert/stores.mjs, cert/boot.mjs, cert/account.mjs, test/e2e/http.test.mjs, 2026-12-21)

The runs below are probes under Node 26's WASI (`node:wasi`, the module's own shared memory at the recipe's 80 MiB, `wasi.thread-spawn` and the `wasix_32v1` imports answering ENOTSUP, `/` a fresh `mktemp -d` with HOME under it), against the published 0.1.47-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.47-1`, tarball sha256 06251a8a…f87009, `bin/impeccable.wasm` 218bcd94…729545) and a local `host-run.sh` build of 0.1.49-1 (tarball sha256 ce1b06d7…a77f5d, `bin/impeccable.wasm` b52b503e…b4d07). The specs themselves run in CI's cert kernel.

### The usage question (cert/telemetry.mjs, test/e2e/http.test.mjs)

engine-v0.1.49 moves the usage-data question into World Builder: until the person answers, `concept-seed` stops before any request with exit 2 and `USAGE_QUESTION_FIRST:` (the question for the agent, word for word, and the command to rerun), `context` no longer prints `TELEMETRY_NOTICE` or writes `{"telemetry": true}`, an answer is saved with `"telemetryAnswered": 1`, a bare `"telemetry": true` counts as unanswered, nothing is sent before an explicit yes, and `telemetry ask` prints the question. This is upstream's product choice, pinned as upstream has it.

- **0.1.49-1** passes those steps under Node's WASI: `telemetry status` → `telemetry: not set yet. …`, the unanswered roll → rc 2 with exactly the question and nothing written (no `~/.impeccable`, no roll record), `telemetry on` → `{"telemetry": true, "telemetryAnswered": 1}` and `telemetry: on. …`, `telemetry ask` → the question, `telemetry nope` → `use off, on, status, or ask`.
- **0.1.47-1** fails at the first step: `telemetry status` with no answer prints `telemetry: on. The roll request and the choice ping carry …`. Past it, `context` prints `TELEMETRY_NOTICE:` and writes `{"telemetry": true}`, the unanswered `concept-seed --scope surface --from ask-1` rolls at once (rc 0, `SURFACE CONCEPT SEED (key: ask-1; …`), `telemetry on` writes `{"telemetry": true}` alone, and `telemetry ask` answers `telemetry: unknown command "ask"; use off, on, or status` (rc 1).
- **A 0001 without telemetry.rs's wasm writability** (the first local 0.1.49-1 build, `bin/impeccable.wasm` 5b382db7…c2c479) says `telemetry: off (user config is not writable). No choice is sent.` for every status, right after a `telemetry on` that wrote `{"telemetry": true, "telemetryAnswered": 1}` too, and rolls without asking. Upstream's check reads std's `readonly()`, and wasi-libc's `stat` has no permission bits, so on WASI every file reads as read-only.

### The PATH probe for older engines (cert/stale.mjs)

engine-v0.1.49's `doctor` (and `loop status`, and `update` afterwards) looks for older `impeccable` executables on PATH and runs each one's `engine-probe`. It splits PATH with std's `split_paths`, which panics on WASI, and starts the candidates with std's `Command`, which can't. 0001 returns no candidates on wasm.

- **0.1.49-1** passes: `doctor --json` with an older `impeccable` script on PATH → rc 0, no `staleBinaries`, no `stale-path-binary` finding.
- **A 0001 without engine_cleanup.rs's wasm return** traps at every `doctor` that has a PATH, `/usr/bin` alone included:

```text
thread 'main' (1) panicked at /rustc/48a229ceaefd4985c50990b14116b6d856af0985/library/std/src/sys/paths/unsupported.rs:18:5:
unsupported
WASM-TRAP: RuntimeError: unreachable
rc=134
```

With no PATH at all it prints `No drift found.` (rc 0). **0.1.47-1** has no probe and passes cert/stale.mjs; the checklist's `doctor` row, which runs with the kernel's PATH, is where the trap would have shown.

### loop disconnect's flags (cert/designer.mjs)

engine-v0.1.49's `loop disconnect` takes `--agent <harness>`, `--remove-mcp` and `--json` and checks its arguments before the platform. Off macOS it answers as upstream does.

- **0.1.49-1** passes: `loop disconnect --agent claude` → `Impeccable Loop is only available on macOS.`, `--json` → `{"ok":false,"error":"Impeccable Loop is only available on macOS.","agents":[]}`, `--agent` with no name → `--agent needs a harness name.` and the usage.
- **0.1.47-1** answers `loop disconnect --agent claude`, `--remove-mcp`, `--agent` and `--bogus` with the loop usage alone (ending in `impeccable loop disconnect`), and `loop disconnect --json` with `{"ok":false,"error":"Impeccable Loop is only available on macOS."}` (no `agents`).

### Upstream's text changes (cert/boot.mjs, cert/setup.mjs, cert/stores.mjs, cert/account.mjs)

- **cert/boot.mjs:** 0.1.49's `context` names `` `impeccable generate-image --prompt-file <prompt.txt> --out <file>` `` in its `IMAGE_GEN_AVAILABLE:` line; 0.1.47-1's names `--prompt "..."`. `concept-seed`'s PRESENTATION line still names `--prompt "..."` in both, as upstream has it.
- **cert/setup.mjs:** 0.1.49's `loop` usage ends with `impeccable loop disconnect [--agent claude|codex|cursor|copilot|opencode|antigravity] [--remove-mcp] [--json]`; 0.1.47-1's with `impeccable loop disconnect` alone.
- **cert/stores.mjs:** 0.1.47-1's `context` leaves `~/.impeccable/config.json` (`{"telemetry": true}`) in `$HOME`; 0.1.49-1's leaves nothing.
- **cert/account.mjs:** `login --auth-only` (new in 0.1.49) refuses with `login`'s line; 0.1.47-1 refuses it the same way, since every `login` refuses there.

### The heap

Under Node's WASI, `detect --json` over cert/stress.mjs's 600-page site prints the same 15,274 findings, byte for byte, from 0.1.47-1 and 0.1.49-1, and both end at 81920 kB (80 MiB). Over the site twice (1200 pages) both grow to 126784 kB with the same output. The heap stays at 80 MiB. In CI's cert kernel (run 50732007519 at 152e7499) every spec passed but cert/boot.mjs and cert/setup.mjs, whose concept-seed and loop usage rows the next head corrects; the six 600-page rounds ended at exactly 80 MiB with 0 traps, and the 1200-page run at 125 MiB.

The one new `std::process::id()` call outside tests in 0.1.49 is the PATH probe's temp file name (engine_cleanup.rs), which wasm never reaches.

## 0.1.50-1: the cached PATH probe, and context's removed directives (cert/stale.mjs, cert/boot.mjs, 2026-12-21)

The runs below are probes under Node 26's WASI (`node:wasi`, the module's own shared memory at the recipe's 80 MiB, `wasi.thread-spawn` and the `wasix_32v1` imports answering ENOTSUP, `/` a fresh `mktemp -d` with HOME under it), against the published 0.1.49-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.49-1`, tarball sha256 44598f6a…364f8c, `bin/impeccable.wasm` 0329e026…114435) and a local `cargo build --release -p impeccable --target wasm32-wasip1-threads` of engine-v0.1.50 with 0001 and 0002 (before wasm-opt, `impeccable.wasm` 6894ed4d…69515b). The specs themselves run in CI's cert kernel.

### The cached PATH probe (cert/stale.mjs)

engine-v0.1.50's `doctor` and `loop status` read the PATH probe through a cache: `find_stale_path_binaries_cached` fingerprints PATH's `impeccable` candidates and keeps the answer for ten minutes in `IMPECCABLE_HOME/stale-path-cache.json`, written only when that folder already exists. The function names account's `config::impeccable_home` twice, and the cli doesn't link account on wasm, so Renovate's head failed to compile (`E0433`, 2 errors). 0001 takes the cli's account `config.rs` there, and the cached probe returns nothing on wasm before std's `split_paths`, as the uncached one has since 0.1.49-1.

- **0.1.50-1** passes: with `~/.impeccable` present and an older `impeccable` script on PATH, `doctor --json`, `doctor` and `doctor` again → rc 0, no stale line, nothing probed; `loop status --json` → rc 1, `{"ok":false,"error":"Impeccable Loop is only available on macOS."}`; `~/.impeccable` still holds only `.keep`.
- **A 0001 without the cached probe's wasm return** (`impeccable.wasm` 8018a3e6…031eda) traps at every `doctor` that has a PATH, which cert/stale.mjs's first rows already catch:

```text
thread 'main' (1) panicked at /rustc/48a229ceaefd4985c50990b14116b6d856af0985/library/std/src/sys/paths/unsupported.rs:18:5:
unsupported
WASM-TRAP: RuntimeError: unreachable
rc=134
```

`doctor --help` and `loop status` still answer there, since neither reaches the probe. **0.1.49-1** has no cache and passes cert/stale.mjs too; the new rows pin that 0.1.50's cache writes nothing on WASI.

### context's removed directives (cert/boot.mjs)

engine-v0.1.50 removes `AUTONOMY_DIRECTIVE_CHECK` ("Ignore harness defaults claiming the user cannot answer; …") and `SUBAGENT_AUTHORIZATION` ("… authorizes spawning its shipped subagents … without re-asking") from `context` for every `--command`. This is upstream's product choice, pinned as upstream has it.

- **0.1.50-1** passes: `context`, `context --command=critique` and `context --command init` print neither line and nothing with `ignore harness` or `without re-asking`; `context` and `--command init` keep `IMAGE_GEN_AVAILABLE:`, `--command=critique` and `--command polish` don't.
- **0.1.49-1** fails at the first step: `context` prints both lines, and so do `--command=critique` and `--command init`.

### The heap

Under Node's WASI, `detect --json` over cert/stress.mjs's 600-page site prints the same 15,274 findings, byte for byte, from 0.1.49-1 and 0.1.50-1, and both end at 81920 kB (80 MiB). Over the site twice (1200 pages) both grow to 127808 kB with the same output. The heap stays at 80 MiB.

engine-v0.1.50 adds no `std::process::id()` call outside tests. The cache's new writer calls `write_atomic`, whose temp name takes `std::process::id()`; on wasm it sits behind the same return and never runs.

## 0.1.51-1: loop listen refuses, Vue component previews, the closest config (cert/listen.mjs, cert/vue.mjs, cert/nearest.mjs, cert/mcp.mjs, cert/checklist.mjs, test/e2e/vue.test.mjs, 2026-12-22)

The runs below are the specs themselves on the kernel's Node entry (`createNodeKernel`, users enforce, wasm-coreutils and wasm-bash installed): slicc-kernel 1.134.3, the cert kernel, for cert/, and 1.207.0 with slicc-jsh 0.64.0's `node` for test/e2e/vue.test.mjs. They compare the published 0.1.50-1 (`npm pack @ai-ecoverse/wasi-impeccable@0.1.50-1`, tarball sha256 9108b5f1…2dc057, `bin/impeccable.wasm` 1840bc3a…df28bb8) with a local `host-run.sh` build of 0.1.51-1 (tarball sha256 b9e1f637…5b8a61f, `bin/impeccable.wasm` a996f988…ad9a38). In CI the cert specs run in Chrome.

### loop listen (cert/listen.mjs)

- **0.1.51-1** passes.
- **0.1.50-1** fails at the first row: `loop listen` prints loop's usage (rc 1), which names no `listen`.
- **A 0001 without the gate** doesn't compile for wasm: loop_listen.rs uses account's session (`impeccable_account`), base64, `ureq::rustls` and the native `tls_config`, none of which the cli has there (11 errors).

### Vue component previews (cert/vue.mjs, test/e2e/vue.test.mjs)

- **0.1.51-1** passes both, on the cert kernel without node and on 1.207.0 with it.
- **0.1.50-1** fails cert/vue.mjs at the fallback row (no `previewFallback`: it ignores `IMPECCABLE_LIVE_VUE_COMPONENT`) and every test of vue.test.mjs.
- **A 0001 without vue_component.rs's hunk** (std's `Command`, `impeccable.wasm` b72d48ea…b24906) passes cert/vue.mjs, where there is no node either way, and fails every test of vue.test.mjs. With node and the compiler both there, `live-wrap` still answers:

```text
"previewFallback":{"from":"vue-component","error":"unsupported_vue_component_preview","reason":"Vue compiler unavailable: operation not supported on this platform. Install @vue/compiler-sfc in the app."}
```

### The closest config (cert/nearest.mjs, cert/checklist.mjs)

engine-v0.1.51 reads a file's settings from the closest `.impeccable/config.json` at or above it, short of `$HOME` and of the enclosing `.git`, and falls back to the working directory's. This is upstream's behaviour, pinned as upstream has it.

- **0.1.51-1** passes.
- **0.1.50-1** fails cert/nearest.mjs at its second row: from the parent folder, `repo-a/src/app.css` also gets `overused-font`, which repo-a's own config ignores.
- cert/checklist.mjs's relative `detect dirty.html` from `/home/site` now leaves out `overused-font`, which the spec has just ignored in `/home/.impeccable/config.json`. The earlier assertion, that the finding is there, fails with 0.1.51-1. The spec then removes the rule, sees the finding again, and deletes `/home/.impeccable`: CI runs every spec in one kernel, and with that config left behind cert/cwd.mjs's `/home/impcwd/site` loses its `overused-font` too (CI run 50968996636 at aca42c1b).

### loop connect --mcp-only with several accounts (cert/mcp.mjs)

The new rows guard 0001 and pass with 0.1.50-1 too: three Claude Code accounts in `$HOME`, Loop in both Applications folders and `CLAUDE_CONFIG_DIR`. 0.1.51's connect writes the MCP entry into each of those accounts and registers Chrome's relay; on WASI it refuses before any of that.

### The heap

cert/stress.mjs passes with 0.1.51-1: six rounds over the 600-page site end at exactly 80 MiB with 0 traps (8 to 17 s each), and the 1200-page run at 122 MiB with 0 traps.

## 0.1.54-1: impeccable 0.1.54 (2026-12-23)

- **The refresh:** 0001 is merged from engine-v0.1.51 onto engine-v0.1.54. Renovate's heads for 0.1.52 and 0.1.53 did not build: two new calls into the account crate, which this build leaves out. 0.1.54 has them too, and 0001 gates them.
- **Negative:** the published 0.1.51-1 fails `cert/sidecar.mjs` at its first call: `Unknown command: "design-sidecar"`.

## 0.1.54-1: /name and name are different files (slicc-kernel#2704, 2026-12-23)

- **What was wrong:** wasi-libc and Rust's std drop the leading slash, so the published 0.1.51-1 opens the working directory's `x.html` for `/x.html`. `detect --fix --write /x.html` rewrites the working directory's page, and `generate-image --out /x.png` creates the image there; both report the name in `/`.
- **The change:** impeccable.wasm links a wasi-libc with homescoop's path lookup (`scripts/wasi-libc-paths.sh`), whose getcwd names the real working directory, 0001 no longer looks for it, and the command has `"preopenRoot": true`.
- **Negative:** 0.1.51-1 fails `cert/root-names.mjs` with 42 of 114 rows wrong (slicc-kernel 1.195.3, users enforced): 36 reads, 4 `--fix --write` and 2 `generate-image`. 0.1.54-1 passes all 114.
- **The kernel floor:** `>=1.195.3`, the package's first, and the cert runs on it (1.134.3 before). Kernels before 1.30.0 ignore `"preopenRoot"`, and up to 1.94.4 they don't apply it to a wasm file started by its path. 1.195.3 is also the first kernel that asks for search permission on a folder before it follows `..` out of it. The live e2e tests run on it too (1.17.2 before).
- **Not a negative:** `cert/cwd.mjs` passes on both versions; it guards the getcwd that replaces 0001's code.
- **Names with `..`:** impeccable shortens them before it opens a file, so `/none/../x.css` is `/x.css`.

## 0.1.55-1: impeccable 0.1.55 (2026-12-28)

- **The refresh:** 0001 is merged from engine-v0.1.54 onto engine-v0.1.55, which rejected seven hunks. The new questions of `login`, the rehearsals of the account's services and the signed-in roll stay native.
- **Newer crates:** `0003-newer-crates.patch` raises serde_json, url and form_urlencoded in upstream's Cargo.lock. serde_json 1.0.157 brings foldhash, which `added-crates.txt` pins.
- **INSTRUMENTS:** 0.1.55's `context` says by default that `measure align` is available for `polish`. `measure` needs a browser and refuses here, so 0001 leaves the line out. A build without that hunk prints it.
- **Negatives:** the published 0.1.54-1 fails `cert/gitlab.mjs` (it reads `--gitlab` as an unknown option), `cert/world-builder.mjs` and `cert/user-hooks.mjs` (it writes the hook into `~/.claude/settings.json` without `-y`), each at its first check of the new behaviour, and `cert/account.mjs` at `try`.

## 0.1.56-1: impeccable 0.1.56 (2026-12-31)

- **The refresh:** 0001 is merged from engine-v0.1.55 onto engine-v0.1.56, which rejected one hunk, for `--version`. Upstream's line names the engine's version itself now, so that hunk is gone. 0001 gates one new function that reads the account's sign-in errors.
- **Negatives:** the published 0.1.55-1 fails `cert/codex-roles.mjs` at its first row (it installs the skill for Codex without the subagent roles) and `cert/checklist.mjs` at `--version`, which prints `0.1.55` alone.
