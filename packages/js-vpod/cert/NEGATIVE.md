# Negative proof (js-vpod)

**Date:** 2026-12-19, for 0.8.6-2 (first written 2026-12-18 for 0.8.6-1), with `node scripts/browser-cert/run.mjs --package js-vpod` on slicc-kernel 1.205.2 (the root package.json's cert kernel), users enforce, darwin-arm64, Chrome for Testing from playwright-core 1.66.0. Every spec passes on the 0.8.6-2 build (npm's aot engine): on 1.205.2, and on the floor kernel 1.125.4 (`extra_kernels`).

## The published version fails the specs

`@ai-ecoverse/js-vpod@0.0.0`, the name reservation (a package.json and a README, no command), fails every spec at its first command, and the tarball check fails too:

```text
browser-cert: FAIL tarball notices (homescoop#893, #906): THIRD-PARTY-NOTICES.md is not in the tarball (build.sh calls homescoop_notices_begin)
browser-cert: FAIL packages/js-vpod/cert/checklist.mjs
AssertionError [ERR_ASSERTION]: vpod: command not found
  actual: 127,
  expected: 0,
browser-cert: FAIL packages/js-vpod/cert/live.mjs
AssertionError [ERR_ASSERTION]: vpod: command not found
```

## The guest's network (network.mjs, 2026-12-24)

Cert only: the published 0.8.6-2 passes, on slicc-kernel 1.222.5 and on 1.125.4. The same package with `network: false` taken out of `bin/vpod.mjs` fails in a new session: port 443 of 1.1.1.1 and of the gateway answers `connected`, because the engine then accepts the guest's connection in its TLS gateway.

That gateway is the only user of the TLS crates in `vpod.core.wasm`: rustls 0.23.40, rustls-webpki 0.102.8 and 0.103.13, webpki-roots 1.0.7. They are behind on security fixes, and upstream has no newer build. **Accepted for 0.8.6, because they are not reachable:** the `vpod` command always starts and resumes the guest with `network: false`, so the engine refuses every connection before it creates its TLS gateway. Look at this again with the next vpod.

## 0.8.6-1 fails users.mjs (homescoop#2616)

`@ai-ecoverse/js-vpod@0.8.6-1`, run with `--spec users.mjs`: once the second user has created `/tmp/vpod-1000` with a record in it, cone's `vpod run` fails, because 0.8.6-1 keeps live-session records there and can't remove another user's file:

```text
browser-cert: FAIL packages/js-vpod/cert/users.mjs
AssertionError [ERR_ASSERTION]: another user's /tmp/vpod-1000 does not break vpod run: vpod: JsCallError: rm: EACCES
  actual: 1,
  expected: 0,
```

snapshots.mjs (homescoop#2613) adds coverage of `vpod import` and `vpod clean`, which 0.8.6-1 already had: it passes on 0.8.6-1. Its guards are in the table below.

## Each guard has a spec that fails without it

Each row is a 0.8.6-1 or 0.8.6-2 tarball with one change to `bin/vpod.mjs`, run with `--spec <file>`:

| change | spec | failure |
| --- | --- | --- |
| the live server's idle loop never starts (`tick()` not called) | live.mjs | `a background process keeps running between commands of a live session (1 then 1 after 4 s)` |
| the check that the guest's shell still answers after a command always says yes | exit.mjs | the "shell exited" notice is missing: `actual: ''`, and the session saved after `exit 3` no longer runs commands |
| a downloaded snapshot's sha256 is not compared with the pin | checksum.mjs | the download with one byte changed exits 0 instead of 1 |
| an imported snapshot isn't refused when its sha256 changed on disk | snapshots.mjs | `an imported snapshot that changed on disk is refused` |
| `vpod clean --sessions` doesn't check for sessions in use | snapshots.mjs | no `sessions in use: imp; nothing was removed` |
| the runtime dir's owner isn't checked | users.mjs | another user's XDG_RUNTIME_DIR is not refused: `vpod: JsCallError: lstat: EACCES` instead of `refusing /tmp/mallory-run: it belongs to uid …` |

The draft's first build (head 6ea18e2e: upstream's interpreter engine from the PyPI wheel, `"license": "Apache-2.0"`, no guest notices) passes the four behaviour specs and fails the two licence specs:

```text
browser-cert: FAIL packages/js-vpod/cert/gpl.mjs
AssertionError [ERR_ASSERTION]: package.json's licence names GPL-2.0-only: Apache-2.0
browser-cert: FAIL packages/js-vpod/cert/notices.mjs
AssertionError [ERR_ASSERTION]: THIRD-PARTY-NOTICES.md: Linux: no "## " heading names it
```

`scripts/browser-cert/prove-negative.mjs` doesn't apply: the engine is `dist/component/vpod.core*.wasm`, which no `slicc.commands` entry names (`prove-negative: no WebAssembly module to corrupt`).
