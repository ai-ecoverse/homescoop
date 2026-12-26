# wasi-fnox: negative proof

Each run below is a build with patches removed, checked against the cert. Every one fails in the case that maps to the removed patches (`meta.json` `patches`). The full series (0001–0013) passes both `cert/checklist.mjs` and `test/sealed.mjs`. All runs were on slicc-kernel 1.83.0 (Node entry, macOS arm64, 2026-10-14).

## 1.54.0-1: `fnox set`'s new flags (2026-12-24)

The published 1.53.0-2 fails `cert/set-fields.mjs` at its first row: it doesn't know `--env`. CI runs this (`negatives` in `meta.json`).

## 1.53.0-2: `/name` and `name` (slicc-kernel#2704, 2026-12-22)

wasi-libc drops the leading slash before it chooses a preopened folder, so `/name` and `name` were the same file. The published 1.53.0-1 fails 27 of `cert/root-names.mjs`'s 140 rows (slicc-kernel 1.175.0, users enforce, run on `createNodeKernel()`; `cert/meta.json` `negatives` runs it in the browser). From a folder below `/`:

| Command | 1.53.0-1 | Expected |
| --- | --- | --- |
| `fnox -c /name.toml get KEY` | the working directory's value | the root's |
| the same, the file only in the working directory | its value | No such file or directory |
| the same, the root's file 0600, as a user | the working directory's value | Permission denied |
| `fnox -c /name.toml set KEY v`, `fnox export -o /name` | written into the working directory, reported as done | written to `/`; for a user, Permission denied and nothing written |
| `fnox get KEY`, only `/fnox.toml` has it | No configuration file found | its value |

**One command that worked can stop:** with a `/fnox.toml` the user may not read, `fnox get` in the user's own project is Permission denied. 1.53.0-1 never looked at `/fnox.toml`. fnox does the same with an unreadable `fnox.toml` in any other parent folder, in 1.53.0-1 too. fnox creates `fnox.toml` readable (0644), and `root = true` in the project's file stops the search.

**Known result before slicc-kernel 1.195.3, not a passed permission check:** a user may leave a folder it may not search through `..`, as in `/locked/../name.toml` (slicc-kernel#1975): 6 rows on 1.175.0, the same in 1.53.0-1. The spec records them on 1.175.0 and requires Permission denied on 1.208.0.

178 further rows, the controls of wasi-ripgrep and wasi-bat run as `fnox -c <name> get`, on three kernels:

| slicc-kernel | 1.53.0-1 wrong, with or without `"preopenRoot"` | 1.53.0-2 wrong | Right in 1.53.0-1, wrong in 1.53.0-2 | Permission denied in 1.53.0-1, readable in 1.53.0-2 |
| --- | --- | --- | --- | --- |
| 1.175.0 | 30 | 6 | 0 | 0 |
| 1.195.3, 1.208.0 | 24 | 0 | 0 | 0 |

## Shared build only (0001–0005, no seven patches)

`cert/checklist.mjs` fails at its first seven-specific assertion. 0003 compiles the proxy command out on WASI and 0009 brings it back, so `fnox --help` has no `proxy` command:

```text
CERT FAIL The input did not match the regular expression /\n  proxy /.
```

## Without 0013 (terminal detection on WASI)

`test/sealed.mjs` fails at case 6, `set` on a terminal. atty reports no terminal on wasm, so fnox waits for stdin to end and never sends `request {kind: "value"}`:

```text
ok   re-seal by uid 0 over a human-entered value is allowed (the double enforces EEXIST for others)
AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
'hung' !== 0
    at …/packages/wasi-fnox/test/sealed.mjs:100:8
```

## Without 0012 (`exec --shell-grants`)

`test/sealed.mjs` fails at case 9: fnox rejects the unknown flag, so no `materialize {shellGrants: true}` is sent:

```text
ok   exec sends materialize {names, path /usr/bin/fnox, argv, cwd} and fails closed on the vault's refusal
AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  actual: undefined,
    at …/packages/wasi-fnox/test/sealed.mjs:153:8   (sg.shellGrants === true)
```

## 1.39.0-1 (without 0014): `fnox edit` traps

`cert/checklist.mjs` fails at the `fnox edit` case. 1.39.0-1, the published package, panics in `std::env::temp_dir()` and traps (homescoop#376):

```text
Error:   × Main thread panicked.
  ├─▶ at /rustc/48a229ce…/library/std/src/sys/paths/wasi.rs:44:5
  ╰─▶ not supported by WASI yet
fnox: wasm trap: unreachable          (status 134)
```

## 1.39.0-2: `proxy run` hands a disabled provider's credentials to the child

`cert/checklist.mjs` fails at the homescoop#401 case on the published 1.39.0-2 (slicc-kernel 1.83.0, 2026-10-16). Its 0002 gave every provider the WASI build compiles out an empty `env_dependencies()`, so `proxy run` removed only its fixed list (`OP_SERVICE_ACCOUNT_TOKEN`, `BW_SESSION`, `VAULT_TOKEN`, …) and not the configured providers' own names, as upstream does:

```text
browser-cert: FAIL packages/wasi-fnox/cert/checklist.mjs
AssertionError [ERR_ASSERTION]: proxy run handed FNOX_OP_SERVICE_ACCOUNT_TOKEN to the child (homescoop#401)
```

1.39.0-2's child also got `FNOX_BW_SESSION` and `FNOX_VAULT_NAMESPACE`. `fnox exec` is not part of this case: upstream v1.39.0's `exec` passes these variables through to the child as well (it removes only `FNOX_AGE_KEY`, `FNOX_AGE_KEY_FILE` and Enpass's password), and so does the WASI build.

## 1.39.0-3 (without 0015): `fnox hook-env` traps, `fnox activate` recurses

`cert/checklist.mjs` fails at the homescoop#400 case on 1.39.0-3 (slicc-kernel 1.83.0, 2026-10-16). hook-env keys its session with `std::process::id()`, which panics on WASI:

```text
browser-cert: FAIL packages/wasi-fnox/cert/checklist.mjs
AssertionError [ERR_ASSERTION]: hook-env trapped: Error:   × Main thread panicked.
  ├─▶ at /rustc/48a229ce…/library/std/src/sys/process/unsupported.rs:336:5
  ╰─▶ no pids on this platform
```

With only the hook-env half of 0015, `eval "$(fnox activate bash)"; _fnox_hook` in wasm-bash ran out of stack (`RangeError: Maximum call stack size exceeded` in bash.wasm, `LVL` empty): the printed hook called a bare `fnox` inside its own `fnox()` function. 0015 prints `/usr/bin/fnox`.

## 1.39.0-4 (0015 before #554): `fnox activate` with no fnox on PATH

`cert/checklist.mjs` fails at the new `activate` case. The published 1.39.0-4, run as `/usr/bin/fnox activate bash` with `PATH=/nonexistent`, falls back to a bare `fnox`, which the `fnox()` wrapper it prints calls recursively (slicc-kernel 1.102.6, users kernel default, 2026-10-17):

```text
browser-cert: FAIL cert/checklist.mjs
AssertionError [ERR_ASSERTION]: activate with no fnox on PATH: export FNOX_SHELL=bash

fnox() {
  …
  if [ "$#" = 0 ]; then
    fnox
    return
  fi
  …
    fnox "$command" "$@"
  …
  eval "$(fnox hook-env -s bash)"
```

1.39.0-5 names `/usr/bin/fnox` there. The `export` case with an `as_file` secret passes on 1.39.0-4 too: it fills a test gap and isn't a fix.

cert/shell.mjs (homescoop#946) runs the same hook end to end in bash. On 2026-12-21 the published 1.39.0-4 ran it on slicc-kernel 1.175.0 (browser harness, users enforce, wasm-bash 5.3.0-25, wasm-coreutils 9.12.0-19): with `PATH=/nonexistent`, `eval "$(/usr/bin/fnox activate bash)"; _fnox_hook` fails at the first assertion.

```text
AssertionError [ERR_ASSERTION]: activate with PATH=/nonexistent, in bash: RangeError: Maximum call stack size exceeded
    at bash.wasm.xmalloc (wasm://wasm/bash.wasm-007cdae6:wasm-function[1274]:0xdcc3b)
```

The published 1.52.0-1 and the head build pass cert/shell.mjs.

## 1.39.0-6: exec with an as_file secret, activate and the exec bit (homescoop#945, #1129, 2026-10-20)

The published 1.39.0-5 against -6's checklist (slicc-kernel 1.134.3, users enforce): **FAIL, 6 of 94 assertions.**
- `fnox exec -- printenv LVL` in a project that also has an `as_file` secret fails with `fnox::seven × not available in seven: the value would be in a program (use a header rule)`.
- With a mode-644 `/tmp/bin/fnox` ahead of `/usr/bin` on PATH, `fnox activate bash` pins `/tmp/bin/fnox` into the hook.

A first -6 build that only dropped the file secrets from the plan still passed `CERT=pem-data` to the child: fnox's own environment held the resolved value. -6 removes the key from the child's environment.


## 1.40.0-1: the series on v1.40.0 (2026-10-23)

The published 1.39.0-6 against 1.40.0-1's checklist (slicc-kernel 1.134.3, users kernel default): **FAIL, 11 of 118 assertions.**
- `fnox --version` prints 1.39.0.
- A `fnox.toml` with a `kubernetes` or a `lua` provider, or a `plain` provider with `file` and `format`, doesn't parse (`unknown variant 'kubernetes'`). So `get` of the file-backed plain secrets (absolute and relative), the kubernetes provider's "not available in the WASI build" error and `proxy run` with those providers configured all fail.

## 1.40.0-1 without 0017: a plain provider with a file traps

The series on v1.40.0 without 0017 passes the checklist up to the new `file` case, where `fnox get FROMFILE` traps. v1.40.0's plain provider reads the file with tokio::fs, on a blocking-pool thread WASI can't spawn:

```text
AssertionError [ERR_ASSERTION]: 1.40.0 plain provider with a file: Error:   × Main thread panicked.
  ├─▶ at /cargo/registry/src/index.crates.io-1949cf8c6b5b557f/tokio-1.53.2/
  │   src/fs/mod.rs:317:11
  ╰─▶ OS can't spawn worker thread: Not supported (os error 58)
fnox: wasm trap: unreachable
134 !== 0
```

With 0017 the checklist and `test/sealed.mjs` pass (slicc-kernel 1.134.3 and 1.83.0, macOS arm64).

## 1.40.0-1: Azure's SERVICE_PRINCIPAL_ENV_VARS through 0002's const_list

From v1.40.0, the Azure providers' `env_dependencies()` returns the constant `SERVICE_PRINCIPAL_ENV_VARS` (`AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`) instead of a literal list. 0002's build-time reader resolves that constant from azure_shared.rs. The checklist configures an `azure-sm` provider in `v140scrub` and asserts that `proxy run` keeps all three variables from the child.

**No runtime leak can be shown.** A 1.40.0-1 build whose const_list returns `&[]` for every named constant was checked: the generated `env_dependencies()` had no AZURE name for azure-sm, azure-kms or azure-ac. That build still passes the checklist, all 118 assertions (slicc-kernel 1.134.3, 2026-10-23). The three names are also in `proxy run`'s fixed `AMBIENT_CREDENTIAL_ENV_VARS`, so the child never gets them either way. The row guards against upstream renaming the constant or the fixed list; it can't catch const_list alone.

A const_list that is missing or broken fails the build instead. The 1.39.0 series' 0002 on v1.40.0 panics in build.rs with `src/providers/azure_kms.rs: env_dependencies() is not a literal list: SERVICE_PRINCIPAL_ENV_VARS`. A constant no provider module defines panics with `env_dependencies() names <X>, which no provider module defines`.

## 1.40.0-1: a relative plain `file`

`file = "conf/secrets.json"` (`format = "json"`) resolves against the config file's directory: `fnox get` prints the file's value from the project root and from `sub/dir`, with PWD set to each (0004's cwd). 1.39.0-6 fails both, because a `plain` provider with `file` doesn't parse.

## 1.41.0-1: the series on v1.41.0 (2026-10-26)

The published 1.40.0-1 against 1.41.0-1's checklist (slicc-kernel 1.134.3, users kernel default, `run.mjs --soft`): **FAIL, 17 of 149 assertions.** 1.41.0-1 passes all 149.
- `fnox --version` prints 1.40.0.
- **gopass:** a `fnox.toml` with a `gopass` provider doesn't parse (`unknown variant 'gopass'`). So `get` of a gopass secret doesn't fail with "provider type 'gopass' is not available in the WASI build of fnox", and `proxy run` with a gopass provider configured fails before it runs the child. 1.41.0-1's 0002 compiles the provider out and reads its `env_dependencies()` (`GNUPGHOME`, `GOPASS_HOMEDIR`, `GOPASS_CONFIG_NOWRAP`) from gopass.rs. None of the three is on `proxy run`'s fixed list (`AMBIENT_CREDENTIAL_ENV_VARS`), so unlike Azure's const_list row this one can show a leak: a 1.41.0-1 build whose gopass.rs `env_dependencies()` returns `&[]` fails the checklist at exactly these 3 assertions (`proxy run handed a configured gopass provider's GNUPGHOME to the child`, and the same for `GOPASS_HOMEDIR` and `GOPASS_CONFIG_NOWRAP`; 146 of 149 pass). A list the reader can't parse fails the build instead, as before.
- **Templates:** `fnox get STAGE` (`default = "{{ fnox.profile }}"`) prints `{{ fnox.profile }}`, with and without `-P staging`, instead of `default` and `staging`. A `{% raw %}` block isn't unwrapped. `default = "{{ nope }}"` prints itself and exits 0 instead of failing with "default of secret 'BAD'". A plain provider with `file = "conf/{{ fnox.profile }}.json"` fails with `failed to read '/home/v141/conf/{{ fnox.profile }}.json'`. `fnox -P staging exec -- printenv STAGE TPLTOKEN` doesn't print `staging` and `token-for-staging`.
- **exec and an unused `env = false` secret:** `fnox exec --if-missing error -- printenv LVL`, in a project that also has `UNUSED = { provider = "k8s", value = "app-secret", env = false }`, fails with `Error resolving secret 'UNUSED': ... provider type 'kubernetes' is not available`. 1.40.0's exec resolves every secret in the profile; 1.41.0's resolves only the ones it injects and what they depend on (upstream #984). `UNUSED` stays out of the command's environment on both.

`test/sealed.mjs` passes on 1.41.0-1 (slicc-kernel 1.83.0, macOS arm64).

## 1.42.0-1: the series on v1.42.0 (2026-10-28)

The published 1.41.0-1 against 1.42.0-1's checklist (slicc-kernel 1.134.3, users kernel default, `run.mjs --soft`): **FAIL, 10 of 176 assertions.** 1.42.0-1 passes all 176.
- `fnox --version` prints 1.41.0.
- **export with named keys** (upstream #1002): `fnox export --if-missing error LVL`, `fnox export --if-missing error --format json URL GH`, `fnox export --if-missing error HIDDEN`, `fnox export --if-missing error GF` and `fnox export LVX` all fail with `error: unexpected argument 'LVL' found` (and the same for `URL`, `HIDDEN`, `GF` and `LVX`), so the row's checks fail: only LVL printed although the unnamed `UNUSED` (a kubernetes secret) can't resolve, URL with its interpolated HOST resolved but not exported and the sealed GH as its placeholder, the named `env = false` HIDDEN exported, the named sealed `as_file` GF exported as its placeholder only, and `Did you mean 'LVL'?` for the unknown key.

Two parts of the new row pass on 1.41.0-1 too. They show that 1.42.0's new code stays gated out on WASI, and they don't fix anything:
- **azure-token with managed identity** (upstream #1003): `fnox exec -- printenv LVL` and `fnox get AI_ACCESS_TOKEN`, in a project whose azure-token lease sets `auth = "managed-identity"` and `managed_identity_client_id`, fail with "leases are not available in the WASI build of fnox", without a trap, and print nothing. 1.41.0-1 ignores the two new fields and fails the same way. On 1.42.0-1, the lease's `check_prerequisites` now reads its `auth` setting (`AzureAuth`, which azure_shared builds on WASI) and passes, so the refusal comes from 0003's lease ledger, as for every other lease. The managed-identity credential (azure_identity's IMDS client) is never built, because 0003 compiles out `AzureTokenBackend`.
- **`fnox sync --local-file`** (upstream #1004) is refused with 0010's message, like `fnox sync`. Only `sync` loads a config without the local sync cache, so 1.42.0's `local_source` handling never runs on WASI.

Before the fix in 0003, the series on v1.42.0 didn't build: `git apply` stopped at `crates/fnox-core/src/lease_backends/azure_token.rs:32`. A three-way rebase applied 0003's hunks, but `cargo check --target wasm32-wasip1` then failed with `cannot find type AzureAuth in this scope` (E0433, three times in `check_prerequisites`), because 0003 imported `AzureAuth` only off WASI. 0003 now keeps the import on all targets.

`test/sealed.mjs` passes on 1.42.0-1 (slicc-kernel 1.83.0, macOS arm64).

## 1.42.1-1: the series on v1.42.1 (2026-11-01)

The published 1.42.0-1 against this checklist (slicc-kernel 1.134.3, users kernel default, `run.mjs --soft`): **FAIL, 2 of 177 assertions.** 1.42.1-1 passes all 177.
- `fnox --version` prints 1.42.0, and the checklist now reads the version from `recipe.yaml`.
- **`fnox deactivate` after the binary is gone** (upstream #1016): activate names an executable `/tmp/bin/fnox`, which is then removed. 1.42.0-1 still runs it, so `fnox()` stays defined and `FNOX_SHELL` stays set:

```text
1.42.1 fnox deactivate after the binary is gone removes the hooks and the function: fnox
rc=0 shell=bash
 bash: line 14: /tmp/bin/fnox: No such file or directory
```

Before the rebase, the series didn't apply to v1.42.1: `git apply` stopped 0001 at `crates/fnox-core/Cargo.toml:11`, and 0003, 0015 and 0016 at `src/commands/activate.rs`.

`test/sealed.mjs` passes on 1.42.1-1 (slicc-kernel 1.83.0, macOS arm64).

## 1.43.0-1: exec filtering and WASI refusals

The new `exec-filter.mjs` exercises 1.43.0 `exec --only` and `--except`: an unavailable kubernetes secret must never resolve, an interpolation dependency must resolve without being exported, and excluded configured values must not be injected. The previous published 1.42.1-1 does not recognize these flags, so its selected commands fail before printing URL. It also lacks the new explicit WASI refusals for exec redaction and proxy OS sandbox requests. On 2026-11-02 the published 1.42.1-1 was run against `exec-filter.mjs` using the Node entry of slicc-kernel 1.134.3. It failed at the first assertion: `unexpected argument '--only' found`, status 2 instead of 0. This is a behavior failure independent of the version assertion. The head verdict comes from ladder-build certification.

The first 1.43.0 build (a7bae57e) passed the existing checklist but failed the new `--only URL` case: the child also received `HOST=db.internal`. Resolving URL sets HOST in fnox's process environment, and the WASI command inherited that mutation. Patch 0016 now snapshots the inherited environment before resolving secrets and applies the child plan to that snapshot, including after the sealed ticket path rebuilds the command. The spec also asserts that an originally inherited HOST survives with its original value.

## 1.45.0-1: secret files and MCP request_secret refused on WASI

The published 1.43.0-1 against this checklist fails the new 0018 rows: it has no `fnox files` command and no `set|get --file`, so those invocations exit with clap's "unexpected argument" / "unrecognized subcommand" instead of the seven refusal messages (`fnox files is not available in seven: use fnox set`, and the matching set/get --file lines). It also prints version 1.43.0. The head build refuses all three without a trap and keeps the MCP `request_secret` page compiled out with the rest of `mcp`.

## 1.45.0-2 (without 0019): `fnox set` on `request` and `status`, no `--ask`

On 2026-11-06 the published 1.43.0-1 was run against both specs on macOS arm64. `test/sealed.mjs` (then on slicc-kernel 1.83.0 with a SPEC.md fake of `ask`; the head runs on 1.175.0, which has the op) passes cases 1–5 and fails at case 6: `fnox set DIALOG_TOKEN` on a terminal sends `request {kind: "value"}` and polls `status`, which the double leaves pending for an `ask` it never gets, so the terminal is still waiting after 20 s (`actual: 'hung'`). `cert/checklist.mjs` (slicc-kernel 1.172.2) fails at the first `--ask` case: `set ASKED --ask without a vault: error: unexpected argument '--ask' found`. On 2026-11-07 the published 1.45.0-1, which has no 0019, failed the same two places on slicc-kernel 1.175.0, the real `ask` op: `test/sealed.mjs` case 6 hung (`actual: 'hung'`), and the checklist stopped at `unexpected argument '--ask' found`. With 0019 on 1.45.0, both pass.

## 1.46.0-1: push compiled out, proxy lease rules refused, port allow_private

The published 1.45.0-2 against this checklist fails the new 1.46.0 rows: it prints version 1.45.0; a `[[proxy.rules]]` entry with `lease = "forge"` does not fail with `rule for lease 'forge' is not available in seven` (1.45.0 has no lease field on proxy rules); and `allow_private = ["127.0.0.1:4790"]` fails config validation in the WASI stub (1.45.0's `parse_network` rejects the port). The head build keeps `fnox push` compiled out, refuses lease rules fail-closed, and accepts port-specific `allow_private` entries in `proxy rules --json`.

## 1.46.0-2: the working directory, not a stale PWD (2026-11-09)

0004 took `PWD` as it was. A parent that sets a child's working directory without rewriting `PWD` (Node's `spawnSync` with `{ cwd }`, on real Node too) made fnox look for `fnox.toml` from the parent's directory. 0004 now changes into `PWD` only when it is absolute, not `/`, has no `..` and is `.`'s device and inode, and otherwise into the path found by walking `..` up to the root, as getcwd(3) does (wasi-libc's `current_dir()` is `/` in every case, measured with a Rust probe on slicc-kernel 1.134.3 and 1.176.2; see homescoop#2012).

The published 1.46.0-1 fails `cert/cwd.mjs` at `PWD=/tmp` (`No configuration file found in /tmp or any parent directory`, `browser-cert --spec cwd.mjs`, slicc-kernel 1.175.0). Run to the end, 10 of its 14 assertions fail: `PWD=/tmp`, `/nonexistent`, `dir` and `/` find no configuration, and with the cwd `/` and `PWD` naming the project fnox reads the project's. The cwd spelt with `..` passes on 1.46.0-1 (the chdir resolves it). 1.46.0-2 passes all 14, the whole cert and `test/sealed.mjs`.

## 1.47.0-1: [targets] parses and is ignored on WASI (homescoop#2009)

Since 1.46.0-1, 0003 gated `Config.targets` and `ProfileConfig.targets` off on WASI with `push_targets`. Config deserialisation rejects unknown fields, so a project `fnox.toml` with an upstream `[targets.<name>]` table failed to load (`unknown field \`targets\``) and every command failed. 1.47.0-1 keeps an opaque `IndexMap<String, serde_json::Value>` for `targets` on WASI so the table parses and is ignored, and only the code that writes to targets stays compiled out.

The published 1.46.0-2 against the new checklist row fails at `fnox get LVL` in `/home/v147targets` with `unknown field \`targets\`` (status non-zero). The head build's `get` and `exec` succeed with the plain value.

## 1.48.0-1: secret urls load, set --open is refused on WASI

fnox 1.48.0 adds a `url` field on secrets and `fnox set --url` / `--open` (upstream #1145). `--open` launches the platform's browser opener through `fnox_core::browser`, which has no WASI arm, so 0003 compiles that module out and refuses `fnox set --open` on WASI before any value is read, with `fnox set --open is not available in seven: open the url yourself, then run fnox set`. The `url` field and `--url` work as upstream.

The published 1.47.0-1 against the new checklist rows fails at `fnox get LVL` in `/home/v148url`: its `SecretConfig` has `deny_unknown_fields` and no `url`, so the project's `fnox.toml` fails to load with `unknown field \`url\``. It also has no `--open` or `--url` flag on `fnox set`, so the refusal message and the recorded url are missing, and `--version` prints 1.47.0 where the recipe says 1.48.0. The head build loads the file, lists the url, refuses `--open` without a trap and records `--url`.

## 1.50.0-1: 1.49 and 1.50 config, set --walk-up, check --strict, proxy validation

fnox 1.49.0 adds `sensitive = false` on secrets (upstream #1148), daemon cache TTLs (`cache_ttl` and `max_cache_ttl` on secrets, providers and `[daemon]`, upstream #1177), a configurable proxy body limit (`[proxy] max_body_bytes`, upstream #1171, which upstream's `validate_config` refuses at 0), the reserved `FNOX_PROXY_MCP_WALK_UP` relay variable, and the global `--walk-up` / `FNOX_WALK_UP` for `set`, `remove` and `import` (upstream #1172). fnox 1.50.0 adds `fnox check --strict` (upstream #1187). There is no daemon in seven, so the TTLs parse and are ignored; the WASI proxy stub (0009) now refuses `max_body_bytes = 0` and a rule on `FNOX_PROXY_MCP_WALK_UP` as upstream does, so `proxy rules --json` hands seven only what host fnox accepts.

On 2026-11-25 the published 1.48.0-1 (run under Node's WASI with the project as its working directory) failed every new row. `fnox get LVL` in `/home/v150` failed with `unknown field \`cache_ttl\`, expected one of \`file\`, \`format\`, \`auth_command\`, \`daemon_cache\``, as `ProviderConfig` and `SecretConfig` reject unknown fields; `[proxy] max_body_bytes = 0` failed with `unknown field \`max_body_bytes\`` rather than the range refusal; a rule with `env = "FNOX_PROXY_MCP_WALK_UP"` was accepted and printed by `proxy rules --json`; and `fnox check --strict` and `fnox set --walk-up` exited 2 with `unexpected argument`. The head build loads the file, prints the value through get and exec, leaves the `sensitive = false` value out of `ci-redact`'s masks, keeps `max_body_bytes` in `proxy rules --json`, refuses `max_body_bytes = 0` and the reserved variable without a trap, writes `set --walk-up` and `FNOX_WALK_UP=1` values to the parent's `fnox.toml`, and fails `check --strict` on an unknown-provider warning that plain `check` passes.

## 1.51.0-1: rename, secret source files, git-credential, passage, the landlock sandbox

Before the rebase, the series didn't apply to v1.51.0: `git apply` stopped 0001 at `Cargo.toml:174` and `crates/fnox-core/Cargo.toml:36` (host-build on the Renovate head).

fnox 1.51.0 adds `fnox rename` (upstream #1225), secret `source` files and `fnox set --source` without `--file` (#1231), the `fnox git-credential` helper for lease tokens (#1255), the `passage` provider (#1200), Azure's `tenant_id` (#1246), `[daemon] share_across_commands` and `socket_scope` (#1259), the landlock proxy sandbox with `--sandbox-backend` and `[proxy] sandbox_backend` (#1264), and `fnox set` keeping an existing entry's field order (#1212). The checklist's 1.51.0 rows hold 71 assertions.

On 2026-12-10 the published 1.50.0-1 ran those rows on slicc-kernel 1.175.0's Node entry (wasm-bash 5.3.0-18, wasm-coreutils 9.12.0-5, every assertion run to the end): **36 of 71 fail.** `--help` lists neither `rename` nor `git-credential`, and both exit 2 with `unrecognized subcommand`. A config with `type = "passage"` fails to load with ``unknown variant `passage` ``, so the passage and azure-sm refusals and the `proxy run` scrub are never reached. A secret with `source` fails with ``unknown field `source` ``, and `set --source` without `--file` exits 2 (`the following required arguments were not provided: --file`). `[daemon] share_across_commands` fails with ``unknown field `share_across_commands` ``, and `proxy run --sandbox-backend` exits 2 with `unexpected argument '--sandbox-backend' found`. `fnox set` rewrites `LVL = { value = "old-order", description = "kept first", provider = "plain" }` as `LVL= { provider = "plain", value = "new-order", description = "kept first" }`.

The same rows on a 1.51.0 build without 0020: **8 of 71 fail.** `fnox rename GH GH_NEW` and `fnox rename GHD GHD_NEW` print `✓ Renamed secret GH to GH_NEW`, although the vault keeps both records under their old names. `fnox set GH2 --ask --source gh2.ph` opens the vault dialog (`Enter the value for GH2 in seven's vault dialog`) before upstream's `--source` check fails. A real vault would then store or rotate the value, and fnox.toml would not change.

The head build passes all 71 assertions, the whole checklist, `cwd.mjs`, `exec-filter.mjs` and `test/sealed.mjs`.

## 1.52.0-1: forwarding, read_only, expires, --timeout, post-quantum age, binary values

Before the rebase, the series didn't apply to v1.52.0: `git apply` stopped 0001 at `Cargo.toml:17` (host-build on the Renovate head), where upstream moved age to 0.13.

fnox 1.52.0 adds `fnox forward serve` and `[forward] secrets`, read through `FNOX_FORWARD_SOCK` (upstream #1323, #1330), `read_only` secrets (#1310), `expires` dates with warnings and `fnox set --expires` (#1332), `--timeout` / `FNOX_TIMEOUT` for get, exec and export (#1349), storage kinds in `env --json --describe` (#1341), post-quantum age recipients (#1297, age 0.13), binary values through `set --base64-encode` and `get --base64-decode` (#1292), `merge = true` for provider entries (#1296), `provider add --vault` for 1password (#1347), and a warning for a provider secret that has no `value` (#1283). The checklist's 1.52.0 rows hold 76 assertions, and test/sealed.mjs case 8c holds 19.

On 2026-12-15 the published 1.51.0-1 ran those rows on slicc-kernel 1.175.0's Node entry (wasm-bash 5.3.0-18, wasm-coreutils 9.12.0-5, every assertion run to the end): **43 of 76 fail.** `--help` lists no `forward`, and `fnox forward serve` exits 2 with `unrecognized subcommand 'forward'`. A config with `[forward]`, `read_only` or `expires` fails to load (`invalid_toml`), so none of those rows is reached. `proxy run -- printenv FNOX_FORWARD_SOCK` prints `/tmp/fnox-forward-152.sock`: the child gets the forwarding socket. `--timeout` and `--expires` exit 2 with `unexpected argument`. `env --json --describe` has no `storage` or `provider`. `set` with an `age1pq1…` recipient fails with `fnox::encryption::age::encrypt_failed`, because 1.51.0's age reads it as a plugin recipient. `set --base64-encode --from-file` of binary data fails with `secret_file_read_failed`. A project age provider with `merge = true` fails to load, and `provider add op 1password --vault Engineering` is refused (`--vault is only supported for provider type 'proton-pass'`). A provider secret without a value only says `Secret 'NOVAL' not found and no default provided`. In test/sealed.mjs case 8c, **7 of 19 fail**, all at the `read_only` field or `--expires`.

The same rows on a 1.52.0 build without 0021: **2 of 76 fail** in the checklist, and **14 of 19** in case 8c. Upstream's `read_only` check doesn't know `--ask`, so `fnox set GH --ask --description token` on a `read_only = true` sealed secret opens the vault dialog (`Enter the value for GH in seven's vault dialog`) instead of refusing. With the vault double answering, `set RO_PLAIN --ask -d level` and `set RO_SEALED --ask -d token` or `--expires 2031-01-01` exit 0, print a placeholder and write the `read_only` secrets. Upstream 1.52.0 also moved `--base64-encode` before 0019's dialog, so `set B64_TOKEN --provider local --ask --base64-encode` stores the typed text as it is, and `get B64_TOKEN --base64-decode` fails with `decode_failed`.

The head build passes all 76 assertions and all 19, the whole checklist, `cwd.mjs`, `exec-filter.mjs` and `test/sealed.mjs`.

## 1.52.0-2: files fnox writes for itself are private on WASI (0022)

On WASI, files fnox writes for itself (such as `--source` age files) are created private (0600) and kept so, as upstream does on Unix. 0022 creates `write_file`'s temporary file under umask 077 and puts the umask back once it exists, and its `set_private` sets a file that isn't 0600 to 0600 through slicc-kernel's `slicc_fs` `fd_mode` and `fd_chmod`.

On 2026-12-21 the published 1.52.0-1 ran cert/modes.mjs and cert/users.mjs on slicc-kernel 1.175.0 (browser harness, users enforce, wasm-bash 5.3.0-25, wasm-coreutils 9.12.0-19). Under umask 022, `fnox set AGEKEY --provider team --source secrets/AGEKEY.age` creates `secrets/AGEKEY.age` 0644, and modes.mjs fails at its first mode check:

```text
AssertionError [ERR_ASSERTION]: fnox set --source creates the source file 0600 under umask 022, as upstream on Unix
+   '644 1000:1000 secrets/AGEKEY.age\n' +
-   '600 1000:1000 secrets/AGEKEY.age\n' +
```

users.mjs fails on 1.52.0-1 at the mode of cone's age source file in `/srv/cone` (`644 1001:1001 secrets/AGEKEY.age`, expected 600).

The head build passes cert/modes.mjs, cert/users.mjs, cert/shell.mjs and the rest of the cert, with users enforce.

## 1.53.0-1: what 1.53.0 adds stays compiled out

Before the rebase, the series didn't apply to v1.53.0: `git apply` stopped 0003 at `crates/fnox-core/src/lease_backends/azure_token.rs` and `crates/fnox-core/src/lib.rs` (host-build on the Renovate head).

fnox 1.53.0 keeps a Vault `credential_command` login in a secret and renews it (upstream #1379, #1383), creates `as_file` files private with random names and hands Bitwarden and Infisical tokens to their CLIs through the environment (#1380), lets daemon reads use values cached under a stricter `--if-missing` (#1373), fixes Bitwarden collections and Bitwarden Secrets Manager field references (#1376, #1382), and reports a provider CLI's own error when it exits without reading its stdin (#1364). None of that code runs in the WASI build: the providers, push targets and the daemon are compiled out, and an `as_file` secret is refused before a file is made.

So cert/native-only.mjs pins what must not change, and the published 1.52.0-2 passes it (slicc-kernel 1.175.0, Node entry, 2026-12-22). The only new behaviour 1.52.0-2 fails is the version, at the checklist's first assertion; CI's cert job runs it (`negatives` in meta.json):

```text
AssertionError [ERR_ASSERTION]: --version names the recipe's 1.53.0: fnox 1.52.0
```
