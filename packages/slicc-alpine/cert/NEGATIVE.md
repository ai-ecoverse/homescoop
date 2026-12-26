# Negative proof (slicc-alpine)

**0.3.0-261211-8c60aa6-2 (2026-12-24):** `--tarball @ai-ecoverse/slicc-alpine@0.3.0-261211-8c60aa6-1`, the published package, fails before the image is used, because none of its packages is updated:

```text
AssertionError [ERR_ASSERTION]: the packages that differ from upstream's image are updates.json's, at its versions
+ {}
```

An image made with another volume label than `kwroot` fails the same row: the guest doesn't find it.

**Date:** 2026-12-22, for 0.3.0-261211-8c60aa6-1 (the first cert was 2026-11-30, for 0.2.0-261127-3b71fa5-1). Run with `node packages/slicc-alpine/cert/check.mjs`, darwin-arm64, Node 26.11.

## The previous release fails this spec

`--tarball @ai-ecoverse/slicc-alpine@0.2.0-261128-df6d726-1` (the published package, made for abi 4 and base-3d0b295ec4a7926a) fails at the abi and base row, before it boots:

```text
AssertionError [ERR_ASSERTION]: slicc.rootfs's abi and base are wasm-unkernel's slicc.unkernel
+   abi: 4,
+   base: 'base-3d0b295ec4a7926a'
-   abi: 7,
-   base: 'base-58433386540cfb09'
```

## An image from another release

The 0.3.0-261211-8c60aa6-1 tarball with `rootfs/alpine.erofs` replaced by v0.2.0-261128-df6d726's alpine.erofs (the same size, 4,046,848 bytes, made for base-3d0b295ec4a7926a) fails before it boots:

```text
AssertionError [ERR_ASSERTION]: slicc.rootfs.sha256 is the image sha256
+ '9d6c94d4bede21d514c1648d82a148b9033445de5e9cf2016ac1ba272b8ce961'
- '562fe5903b78ff621cb06ba89c16a07a62eb951fbbad3a2873975a09541c28bc'
```

With slicc.rootfs edited to that image's sha256, it fails on the next row (`slicc.rootfs is the release's distros.json`), since the release's distros.json (the recipe's pin) names other bytes. Booting it anyway works (unkernel doesn't refuse an image of another base or abi), which is why slicc-linux checks slicc.rootfs against wasm-unkernel's slicc.unkernel.
