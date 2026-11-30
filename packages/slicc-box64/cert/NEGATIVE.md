# Negative proof (slicc-box64)

**Date:** 2026-11-30, for 0.3.4-1, the package's first cert. Run with `node packages/slicc-box64/cert/check.mjs`, darwin-arm64, Node 26.11.

## In-spec

Before the layer is mounted, the spec runs Debian's amd64 `hello` directly and requires the guest kernel's `Exec format error`, and requires that the Debian image has no `box64`: what runs afterwards runs through this layer.

## A layer with the build machine's block size

The first build of this layer on Apple silicon let mkfs.erofs pick its block size, the host's 16 KiB page. The guest kernel (4 KiB pages) refuses it (`erofs (device wdb): blkszbits 14 isn't supported`), and the cert fails on its block size row:

```text
AssertionError [ERR_ASSERTION]: the image has 4 KiB blocks (blkszbits 12), which the guest kernel mounts
  actual: 14,
  expected: 12,
```

Without that row, it fails at the mount, as slicc-linux would:

```text
AssertionError [ERR_ASSERTION]: mount layer/box64.erofs at /opt/slicc/layers/box64: mount: /opt/slicc/layers/box64: wrong fs type, bad option, bad superblock on /dev/wdb, ...
```

scripts/erofs-layer.sh now passes `-b4096`.

## What box64 0.3.4 gets wrong (not checked)

Found while writing the spec, and left out of it: box64's wrapper of glibc's `error()` segfaults (`hello --no-such-option` exits 139, `SIGSEGV @… (my_error(/mnt/x86/hello))`), and static x86-64 glibc programs (Debian's busybox-static) come back with wrong exit statuses (`true` 128). Both are box64's, the same with Debian's .debs installed by dpkg.
