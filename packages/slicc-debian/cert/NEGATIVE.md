# Negative proof (slicc-debian)

**0.3.0-261211-8c60aa6-2 (2026-12-24):** `--tarball @ai-ecoverse/slicc-debian@0.3.0-261211-8c60aa6-1`, the published package, fails before the image is used, because none of its packages is updated:

```text
AssertionError [ERR_ASSERTION]: the packages that differ from upstream's image are updates.json's, at its versions
+ {}
```

An image made with another volume label than `kwroot` fails the same row: the guest doesn't find it.

**Date:** 2026-12-22, for 0.3.0-261211-8c60aa6-1 (the first cert was 2026-11-30, for 0.2.0-261127-3b71fa5-1). Run with `node packages/slicc-debian/cert/check.mjs`, darwin-arm64, Node 26.11.

## The previous release fails this spec

`--tarball @ai-ecoverse/slicc-debian@0.2.0-261128-df6d726-1` (the published package, made for abi 4 and base-3d0b295ec4a7926a) fails at the abi and base row, before it boots:

```text
AssertionError [ERR_ASSERTION]: slicc.rootfs's abi and base are wasm-unkernel's slicc.unkernel
+   abi: 4,
+   base: 'base-3d0b295ec4a7926a'
-   abi: 7,
-   base: 'base-58433386540cfb09'
```

## The shared rows and the probe

The cert is slicc-alpine's (`rootfsCert` in packages/unkernel/cert/lib/unkernel.mjs), so slicc-alpine's NEGATIVE.md (an image from another release fails the sha256 and distros.json rows) holds for it too. Its own probe failed once while it was written: `dpkg-query -W libc6 apt dpkg` lists in name order (apt, dpkg, libc6), not in argument order:

```text
AssertionError [ERR_ASSERTION]: dpkg-query, a glibc program, reads the image's database
  actual: 'apt install ok installed\ndpkg install ok installed\nlibc6 install ok installed\nexit 1\n',
```

so the probe reads the guest's real output, and `dpkg-query -W no-such-package` exits 1.
