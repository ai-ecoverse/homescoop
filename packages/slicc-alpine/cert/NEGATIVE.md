# Negative proof (slicc-alpine)

**Date:** 2026-12-06, for 0.2.0-261128-df6d726-1 (the first cert was 2026-11-30, for 0.2.0-261127-3b71fa5-1). Run with `node packages/slicc-alpine/cert/check.mjs`, darwin-arm64, Node 26.11.

## The previous release fails this spec

`--tarball @ai-ecoverse/slicc-alpine@0.2.0-261127-3b71fa5-1` (the published package, made for base-1790052c697a11d3) fails at the abi and base row, before it boots:

```text
AssertionError [ERR_ASSERTION]: slicc.rootfs's abi and base are wasm-unkernel's slicc.unkernel
+   base: 'base-1790052c697a11d3'
-   base: 'base-3d0b295ec4a7926a'
```

## An image from another release

The 0.2.0-261128-df6d726-1 tarball with `rootfs/alpine.erofs` replaced by v0.2.0-261127-3b71fa5's alpine.erofs (the same size, 4,046,848 bytes, made for base-1790052c697a11d3) fails before it boots:

```text
AssertionError [ERR_ASSERTION]: slicc.rootfs.sha256 is the image sha256
  actual: '2b4d5ce3a4eaec57d772bce26d15647b1fd9fd48d52eeb2563b3a1bd66735115',
```

With slicc.rootfs edited to that image's size and sha256, it fails on the next row, since the release's distros.json (the recipe's pin) names other bytes. Booting it anyway works (unkernel doesn't refuse an image of another base), which is why slicc-linux checks slicc.rootfs against wasm-unkernel's slicc.unkernel.
