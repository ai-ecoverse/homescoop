# Negative proof (slicc-box64)

## 0.3.4-2: Debian's current glibc, 2026-12-24

The published 0.3.4-1 fails: its x86-64 glibc is `Debian GLIBC 2.41-11`, not the recipe's 2.41-12+deb13u6. Programs and Wine run the same with it.

box64 0.3.4 runs programs on the guest's own arm64 glibc. With `BOX64_LOG=1`, coreutils, groff and Wine loaded only libgcc_s and libstdc++ from this layer, in 0.3.4-1 and in 0.3.4-2. So the glibc that matters for them is the one in slicc-debian.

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

## A layer that depends on the build machine (the first CI run of #2263)

The first push pinned the layer's sha256 from a darwin-arm64 build. CI's host-build and rebuild (ubuntu x86-64, the runner user) agreed with each other but not with the pin, and build.sh failed closed (`slicc-box64: the layer is {… "sha256":"5a9f86cd…"}; package.json slicc.layer says {… "sha256":"b57ff634…"}`). An arm64 Ubuntu container gave a third sha256. The tar streams were identical everywhere. The images differed in 7 bytes: the superblock checksum, and the root directory's uid and gid, which mkfs.erofs takes from the process when the stream has no `.` entry (501:20 on the Mac, 0:0 as root). Built as a user with umask 002, one more byte differed: the packed inode's mode, 0664 instead of 0644, from the umask.

erofs-layer.py now writes a `.` entry first (root:root 0755), erofs-layer.sh sets `umask 022` and fails unless the image's root is `Uid: 0 Gid: 0 Access: 0755`. After that, darwin-arm64 (umask 002 and 077), and an arm64 Ubuntu container as root and as a user with umask 002, give the same bytes, for this layer (b90ee31c…) and for wine64-fs (547de0db…).
