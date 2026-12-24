# `@ai-ecoverse/slicc-box64`

box64 0.3.4 from Debian 13 with its x86-64 libraries, as an erofs layer for slicc-linux's Debian box: run x86-64 Linux programs.

[box64](https://github.com/ptitSeb/box64) runs x86-64 Linux programs on
aarch64 Linux, translating their code and calling the host's own libraries
where it can. This package is Debian 13's build of it, with the x86-64
runtime libraries it falls back on, as a read-only erofs image that
`@ai-ecoverse/slicc-linux` mounts in its Debian box (`@ai-ecoverse/slicc-debian`).
It is also what `@ai-ecoverse/slicc-windows` runs 64-bit Wine on
(`@ai-ecoverse/wine64-fs`). Nothing in it is a slicc command.

## What's in it

`layer/box64.erofs` (7.7 MB, 31.7 MB of files; zstd), the merged data of
five Debian packages, a tree relative to `/`:

| Path in the image | From |
| --- | --- |
| `usr/bin/box64`, `etc/box64.box64rc` | `box64` 0.3.4+dfsg-1 (arm64) |
| `usr/x86_64-linux-gnu/lib/`: `libc.so.6`, `ld-linux-x86-64.so.2`, … ; `lib64/` | `libc6` 2.41-12+deb13u6 (amd64), at the cross packages' paths |
| `usr/x86_64-linux-gnu/lib/libgcc_s.so.1` | `libgcc-s1-amd64-cross` 14.2.0-19cross1 |
| `usr/x86_64-linux-gnu/lib/libstdc++.so.6` | `libstdc++6-amd64-cross` 14.2.0-19cross1 |
| `usr/share/doc/*` | the packages' docs and copyright files (`gcc-14-cross-base` too) |

box64 is linked against Debian 13's glibc 2.41, so the layer is for the
Debian image only.

## Mounting it

`package.json` describes the layer in `slicc.layer`:

```json
{
  "id": "box64",
  "image": "layer/box64.erofs",
  "format": "erofs",
  "rootfs": "debian",
  "size": 7708672,
  "sha256": "5d6a7d7e9f88779025e50493485d6b50299b9641689d869e1c4c8d944097c651",
  "unpacked": 31711362,
  "binds": {
    "/usr/bin/box64": "usr/bin/box64",
    "/etc/box64.box64rc": "etc/box64.box64rc",
    "/usr/x86_64-linux-gnu": "usr/x86_64-linux-gnu"
  }
}
```

Attach the image as a disk of the box (with unkernel's SDK, a read-only
`disks` entry after the distro: `/dev/wdb`), mount it as root, and bind each
`binds` entry over the root file system, target first:

```sh
mkdir -p /opt/slicc/layers/box64
mount -t erofs -o ro /dev/wdb /opt/slicc/layers/box64
touch /usr/bin/box64 /etc/box64.box64rc && mkdir -p /usr/x86_64-linux-gnu
mount --bind /opt/slicc/layers/box64/usr/bin/box64 /usr/bin/box64
mount --bind /opt/slicc/layers/box64/etc/box64.box64rc /etc/box64.box64rc
mount --bind /opt/slicc/layers/box64/usr/x86_64-linux-gnu /usr/x86_64-linux-gnu
box64 ./program-x86_64 args…
```

These are the five
packages' files, with glibc at the cross packages' paths, mounted instead of
unpacked. Under Node, box64 starts an x86-64 program in about 0.1 s.

## Why a layer

The Debian image stays unkernel's release asset byte for byte, with the
kernel ABI it was made for (`slicc-debian`'s `slicc.rootfs`), and box64 moves
on its own: a newer box64 is a new layer, not a new root image.

## Known limits

box64 0.3.4's wrapper of glibc's `error()` crashes (a program that reports a
bad option with `error()` exits 139), and static x86-64 glibc programs can
exit with the wrong status. A 64-bit Wine needs Wine 10 (Wine 11 asserts
under this box64 in unkernel's 48-bit address space).

## Licence

`MIT AND LGPL-2.1-or-later AND GPL-3.0-or-later WITH GCC-exception-3.1`:
box64 is MIT, glibc LGPL-2.1-or-later, libgcc and libstdc++ GPL-3.0 with the
GCC Runtime Library Exception. `LICENSE` is the packages' Debian copyright
files. Their sources are Debian's source packages `box64` 0.3.4+dfsg-1,
`glibc` 2.41-12+deb13u6 and `gcc-14-cross` 14.2.0-19cross1.
