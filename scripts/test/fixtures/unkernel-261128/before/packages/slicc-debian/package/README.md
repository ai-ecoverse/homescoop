# `@ai-ecoverse/slicc-debian`

The Debian 13.7 root image (aarch64, glibc) for slicc-linux, unkernel 0.2.0-261127-3b71fa5's debian.erofs.

[unkernel](https://github.com/pithings/unkernel)'s Debian 13.7 image, a
read-only erofs file system (zstd), from the GitHub release
`v0.2.0-261127-3b71fa5`, byte for byte. `@ai-ecoverse/slicc-linux` boots it as
the root of its Linux box (under an overlay, so the guest can write) to run
dynamically linked glibc programs: an aarch64 ELF whose `PT_INTERP` is
`/lib/ld-linux-aarch64.so.1`. It has apt and dpkg (`sudo` for root). Nothing in it is a slicc command.

## What's in it

| Path | What |
| --- | --- |
| `rootfs/debian.erofs` | The image, 77,819,904 bytes (78 MB, 216 MB of files) |
| `THIRD-PARTY-NOTICES.md` | The image's packages, from its own package database |
| `LICENSE` | What the image's licences are, and where the sources are |

`package.json` describes the image in `slicc.rootfs`:

```json
{
  "distro": "debian",
  "image": "rootfs/debian.erofs",
  "abi": 4,
  "base": "base-1790052c697a11d3",
  "id": "debian-13.7-19d99edab284a175",
  "size": 77819904,
  "sha256": "18e863fd85a63b26f1b017ad76f560f169e8dde74619f0378f72bfaae22db30d"
}
```

`abi` and `base` name the unkernel base bundle the image was made for,
from the release's `distros.json`; they must equal `slicc.unkernel` of the
`@ai-ecoverse/wasm-unkernel` that boots it, or slicc-linux refuses the image
and names both. `id` is the image's `/usr/lib/kw-image`.

The build checks the image against the recipe's sha256 and the release's
`distros.json` (size, sha256, id), reads every file with `fsck.erofs`,
and checks the image's `/usr/lib/kw-distro` and `/usr/lib/kw-image`. The
image comes from the GitHub release because `mirror.unkernel.dev` serves
only recent releases.
