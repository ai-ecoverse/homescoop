# Negative proof (js-v86)

**Date:** 2026-12-19, for 0.5.494-1, with `node scripts/browser-cert/run.mjs --package js-v86` on slicc-kernel 1.205.3 (the root package.json's cert kernel), users enforce, darwin-arm64, Chrome for Testing from playwright-core 1.66.0. Every spec passes on the 0.5.494-1 build: on 1.205.3, and on the floor kernel 1.125.4 (`extra_kernels`).

## The published version fails the specs

`@ai-ecoverse/js-v86@0.0.0`, the name reservation (a package.json and a README, no command), fails every spec:

```text
browser-cert: FAIL tarball notices (homescoop#893, #906): THIRD-PARTY-NOTICES.md is not in the tarball (build.sh calls homescoop_notices_begin)
browser-cert: FAIL packages/js-v86/cert/bios.mjs
AssertionError [ERR_ASSERTION]: dist/bios/seabios.bin ships
browser-cert: FAIL packages/js-v86/cert/checklist.mjs
AssertionError [ERR_ASSERTION]: v86: command not found
browser-cert: FAIL packages/js-v86/cert/linux.mjs
AssertionError [ERR_ASSERTION]: v86: command not found
browser-cert: FAIL packages/js-v86/cert/notices.mjs
browser-cert: FAIL packages/js-v86/cert/screen.mjs
browser-cert: FAIL packages/js-v86/cert/serial.mjs
browser-cert: FAIL packages/js-v86/cert/users.mjs
```

## Each guard has a spec that fails without it

Each row is the 0.5.494-1 tarball with one change to `bin/v86.mjs`, run with `--spec <file>`:

| change | spec | failure |
| --- | --- | --- |
| the guest's fetch isn't routed to the kernel's `ctx.fetch` (upstream's adapter then calls the global `fetch`, which the kernel withholds) | linux.mjs | the VM's server dies at the guest's `wget`: `v86: VM 'linux' closed the connection` |
| plain http isn't upgraded to https | linux.mjs | the far end sees `GET http://cert.example/hello?x=1` |
| the run dir's owner isn't checked | users.mjs | `v86 text -n mine refuses another user's XDG_RUNTIME_DIR` |

In the full run of the first row, the specs after linux.mjs still pass: each spec that starts a VM stops every VM in a `finally`, so one spec's failure can't leave a VM behind for the next.

## The old cert lib fails linux.mjs (homescoop#2627)

linux.mjs plants a symlink at `js-v86-cert-<sha256>.bin` in a fresh tmp dir before it fetches the buildroot image. With the 0.5.494-1 tarball and the `lib/v86.mjs` that cached the image under that name, PR #2661's first CI run (slicc-kernel 1.205.4, users enforce) fails it, and every other spec passes:

```text
browser-cert: FAIL packages/js-v86/cert/linux.mjs
AssertionError [ERR_ASSERTION]: fetching the image writes nothing through a link planted at a fixed name in the tmp dir
```

`scripts/browser-cert/prove-negative.mjs` doesn't apply: the engine is `dist/v86.wasm`, which no `slicc.commands` entry names.
