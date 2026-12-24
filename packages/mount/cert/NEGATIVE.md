# Negative proof (mount)

**Date:** 2026-10-08
New package, so it needs human cert first and is not in `scripts/ci-certified.json`.

## Empty wasm

`prove-negative.mjs --package mount` → FAIL. The cert fails at the first `mount`.

## Kernel without process mounts

On `@ai-ecoverse/slicc-kernel@1.16.0` (before #92), `run.mjs --package mount` fails at the first step:

```
mount -t tmpfs: rc=32 stderr=mount: /mnt/t: mount(2) is not available (needs a slicc-kernel with process mounts).
```

This shows that the shim's ENOSYS fallback works inside the real kernel, and that the checklist can't pass without #92.

## Spec non-vacuous

`cert/checklist.mjs` asserts the exact listing lines (including `nomedium` for fsa), an empty listing of the nomedium root, "No medium found" below it (`cat`/`ls /mnt/f/x`), that the unmounted file is gone, EROFS under `-o ro`, and an error plus rc ≠ 0 for each of: bad fstype, bad option value, `/proc` target, non-mount umount, and hostfs without a hook.

## 1.0.0-4: the inherited-ignore and flock shims (homescoop#973, #947; 2026-10-17)

1.0.0-4 links the updated `shims/slicc` (#960). A `constructor(101)` in `slicc_signals.c` seeds `SIG_IGN` for each signal the kernel's `sliccKernel.sigInherited()` reports; on a kernel without the hook it changes nothing. A strong `flock()` in `slicc_libc_gaps.c` goes through the `env.__syscall_flock` import, which answers 0 without the kernel half (slicc-kernel#967 and #968). The built wasm now imports `env.slicc_sig_inherited_js`, and `env.__syscall_flock` where the program calls `flock`. The published 1.0.0-3 imports neither, so on a hooked kernel it can't see an inherited ignore, and its `flock` never conflicts. The program code is unchanged, and the specs pass on 1.0.0-3 as well. The build also gets #908's prefix maps and DWARF strip.

## 1.0.0-5: the EPERM message (homescoop#666; 2026-10-20)

npm's 1.0.0-4 fails `cert/eperm.mjs` (1 of 3 assertions) on slicc-kernel 1.132.1 under users enforce. bob's mount over `/etc` says `Operation not permitted (process mounts are disabled here).`, while the same bob has just mounted and unmounted his own `/home/bob/m`. 1.0.0-5 says `(not your mount point, or refused by the kernel's mount policy)` for mount and umount; the kernel's EPERM covers both cases. The local build passes checklist.mjs and eperm.mjs.


## Non-root policy and umount's EPERM (homescoop#1849, #1183; 2026-12-22)

`cert/nonroot.mjs` and `cert/umount-eperm.mjs` have their NEGATIVE in `cert/meta.json` `negatives`, which the PR's `cert` job runs on npm's 1.0.0-4. There bob's mount over `/etc` and his umount of root's `/tmp/rt` are still rc 32, but both say `Operation not permitted (process mounts are disabled here).`, so each spec fails at that message. The refusals themselves, and root's files staying as they were, are the kernel's policy under users enforce; every published mount gets them, so no older version fails those rows.

## 1.0.0-6: a current Emscripten and libc (2026-12-23)

mount is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 1.0.0-5, which fails with `THIRD-PARTY-NOTICES.md names Emscripten 4.0.23, not 6.0.9`. The spec's other rows pass there: they cover the new libc.
