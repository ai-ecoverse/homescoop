# Negative proof (slicc-alpine)

**Date:** 2026-11-30, for 0.2.0-261127-3b71fa5-1, the package's first cert. Run with `node packages/slicc-alpine/cert/check.mjs`, darwin-arm64, Node 26.11.

## An image from another release

The tarball with `rootfs/alpine.erofs` replaced by v0.2.0-261128-df6d726's alpine.erofs (the same size, 4,046,848 bytes, made for base-3d0b295ec4a7926a) fails before it boots:

```text
AssertionError [ERR_ASSERTION]: slicc.rootfs.sha256 is the image sha256
  actual: '9d6c94d4bede21d514c1648d82a148b9033445de5e9cf2016ac1ba272b8ce961',
```

With slicc.rootfs edited to that image's size and sha256, it fails on the next row, since the release's distros.json (the recipe's pin) names other bytes. Booting it anyway works (unkernel doesn't refuse an image of another base), which is why slicc-linux checks slicc.rootfs against wasm-unkernel's slicc.unkernel.
