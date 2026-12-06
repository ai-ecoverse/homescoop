# Negative proof (slicc-debian)

**Date:** 2026-12-06, for 0.2.0-261128-df6d726-1 (the first cert was 2026-11-30, for 0.2.0-261127-3b71fa5-1). Run with `node packages/slicc-debian/cert/check.mjs`, darwin-arm64, Node 26.11.

## The previous release fails this spec

`--tarball @ai-ecoverse/slicc-debian@0.2.0-261127-3b71fa5-1` (the published package, made for base-1790052c697a11d3) fails at the abi and base row, before it boots:

```text
AssertionError [ERR_ASSERTION]: slicc.rootfs's abi and base are wasm-unkernel's slicc.unkernel
+   base: 'base-1790052c697a11d3'
-   base: 'base-3d0b295ec4a7926a'
```

## The shared rows and the probe

The cert is slicc-alpine's (`rootfsCert` in packages/unkernel/cert/lib/unkernel.mjs), so slicc-alpine's NEGATIVE.md (an image from another release fails the sha256 and distros.json rows) holds for it too. Its own probe failed once while it was written: `dpkg-query -W libc6 apt dpkg` lists in name order (apt, dpkg, libc6), not in argument order:

```text
AssertionError [ERR_ASSERTION]: dpkg-query, a glibc program, reads the image's database
  actual: 'apt install ok installed\ndpkg install ok installed\nlibc6 install ok installed\nexit 1\n',
```

so the probe reads the guest's real output, and `dpkg-query -W no-such-package` exits 1.
