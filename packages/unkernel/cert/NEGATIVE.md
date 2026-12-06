# Negative proof (wasm-unkernel)

**Date:** 2026-12-06, for 0.2.0-261128-df6d726-1 (the first cert was 2026-11-30, for 0.2.0-261127-3b71fa5-1). Run with `node packages/unkernel/cert/check.mjs`, darwin-arm64, Node 26.11.

## The previous release fails this spec

`--tarball @ai-ecoverse/wasm-unkernel@0.2.0-261127-3b71fa5-1` (the published package, unkernel v0.2.0-261127-3b71fa5 with base-1790052c697a11d3) fails at once:

```text
AssertionError [ERR_ASSERTION]: homescoop.upstream is the npm version repackaged
+ '0.2.0-261127-3b71fa5'
- '0.2.0-261128-df6d726'
```

## Upstream's own tarball is not this package

`--tarball unkernel@0.2.0-261128-df6d726` (npm's tarball, which has no homescoop metadata, no distros.json and no slicc.unkernel) fails at once:

```text
TypeError: Cannot read properties of undefined (reading 'upstream')
```

## A base that isn't the release's

The 0.2.0-261128-df6d726-1 tarball with `slicc.unkernel.base` set back to `base-1790052c697a11d3` (the base of the previous release, v0.2.0-261127-3b71fa5) passes the file rows and fails before anything boots:

```text
AssertionError [ERR_ASSERTION]: slicc.unkernel is distros.json's abi and base
+   base: 'base-1790052c697a11d3',
-   base: 'base-3d0b295ec4a7926a',
```

slicc-linux refuses a root image whose `slicc.rootfs` abi or base differ from `slicc.unkernel`, so a wrong value here would turn away the matching images or let in images made for another kernel. Note that the kernel itself doesn't refuse: at the first cert, v0.2.0-261128's alpine.erofs booted on the v0.2.0-261127 kernel (tried under Node), and its guest reported that kernel's base in `/usr/lib/kw-base`. The check is slicc-linux's.
