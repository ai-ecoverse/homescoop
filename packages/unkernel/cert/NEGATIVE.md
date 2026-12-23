# Negative proof (wasm-unkernel)

**Date:** 2026-12-22, for 0.3.0-261211-8c60aa6-1 (the first cert was 2026-11-30, for 0.2.0-261127-3b71fa5-1). Run with `node packages/unkernel/cert/check.mjs`, darwin-arm64, Node 26.11.

## The previous release fails this spec

`--tarball @ai-ecoverse/wasm-unkernel@0.2.0-261128-df6d726-1` (the published package, unkernel v0.2.0-261128-df6d726 with abi 4 and base-3d0b295ec4a7926a) fails at once:

```text
AssertionError [ERR_ASSERTION]: homescoop.upstream is the npm version repackaged
+ '0.2.0-261128-df6d726'
- '0.3.0-261211-8c60aa6'
```

## Upstream's own tarball is not this package

`--tarball unkernel@0.3.0-261211-8c60aa6` (npm's tarball, which has no homescoop metadata, no distros.json and no slicc.unkernel) fails at once:

```text
TypeError: Cannot read properties of undefined (reading 'upstream')
```

## The previous release's Node floor

The 0.3.0-261211-8c60aa6-1 tarball with `engines.node` set back to `>=24` passes the file rows and fails, since upstream's package.json now asks for 24.20:

```text
AssertionError [ERR_ASSERTION]: upstream's Node floor

'>=24' !== '>=24.20'
```

## A base that isn't the release's

The 0.3.0-261211-8c60aa6-1 tarball with `slicc.unkernel.base` set back to `base-3d0b295ec4a7926a` (the base of v0.2.0-261128-df6d726) passes the file rows and fails before anything boots:

```text
AssertionError [ERR_ASSERTION]: slicc.unkernel is distros.json's abi and base
+   base: 'base-3d0b295ec4a7926a',
-   base: 'base-58433386540cfb09',
```

slicc-linux refuses a root image whose `slicc.rootfs` abi or base differ from `slicc.unkernel`, so a wrong value here would turn away the matching images or let in images made for another kernel. Note that the kernel itself doesn't refuse, even across the abi change from 4 to 7: under Node, v0.3.0-261211's alpine.erofs booted on the v0.2.0-261128 kernel and the other way round, and each guest reported its kernel's base in `/usr/lib/kw-base`. The check is slicc-linux's.

## One package, two releases

v0.2.0-261128's `node.mjs` with v0.3.0-261211's `unkernel.wasm` next to it doesn't boot: the new kernel imports 28 host functions the old SDK doesn't have (serial, USB, camera, Bluetooth, sound capture), and the kernel exits.

```text
[host] wasm trap: Error: unresolved kernel import unkernel.wasm_driver_serial_init called
PtyError ECONNABORTED kwtty: the kernel exited
```

The cert's file rows keep both from one tarball.
