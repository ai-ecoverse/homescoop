# Negative proof (wasm-unkernel)

**Date:** 2026-11-30, for 0.2.0-261127-3b71fa5-1, the package's first cert. Run with `node packages/unkernel/cert/check.mjs`, darwin-arm64, Node 26.11.

## Upstream's own tarball is not this package

`--tarball unkernel@0.2.0-261127-3b71fa5` (npm's tarball, which has no homescoop metadata, no distros.json and no slicc.unkernel) fails at once:

```text
TypeError: Cannot read properties of undefined (reading 'upstream')
```

## A base that isn't the release's

The same tarball with `slicc.unkernel.base` set to `base-3d0b295ec4a7926a` (the base of the next release, v0.2.0-261128-df6d726) fails before anything boots:

```text
AssertionError [ERR_ASSERTION]: slicc.unkernel is distros.json's abi and base
```

slicc-linux refuses a root image whose `slicc.rootfs` abi or base differ from `slicc.unkernel`, so a wrong value here would turn away the matching images or let in images made for another kernel. Note that the kernel itself doesn't refuse: v0.2.0-261128's alpine.erofs boots on this kernel (tried under Node), and its guest reports this kernel's base in `/usr/lib/kw-base`. The check is slicc-linux's.
