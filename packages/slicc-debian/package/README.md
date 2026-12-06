# `@ai-ecoverse/slicc-debian`

The Debian 13.7 root image (aarch64, glibc) for slicc-linux, unkernel 0.2.0-261128-df6d726's debian.erofs.

[unkernel](https://github.com/pithings/unkernel)'s Debian 13.7 image, a
read-only erofs file system (zstd), from the GitHub release
`v0.2.0-261128-df6d726`, byte for byte. `@ai-ecoverse/slicc-linux` boots it as
the root of its Linux box (under an overlay, so the guest can write) to run
dynamically linked glibc programs: an aarch64 ELF whose `PT_INTERP` is
`/lib/ld-linux-aarch64.so.1`. It has apt and dpkg (`sudo` for root). Nothing in it is a slicc command.

## What's in it

| Path | What |
| --- | --- |
| `rootfs/debian.erofs` | The image, 77,783,040 bytes (78 MB, 216 MB of files) |
| `THIRD-PARTY-NOTICES.md` | The image's packages, from its own package database |
| `LICENSE` | What the image's licences are, and where the sources are |

`package.json` describes the image in `slicc.rootfs`:

```json
{
  "distro": "debian",
  "image": "rootfs/debian.erofs",
  "abi": 4,
  "base": "base-3d0b295ec4a7926a",
  "id": "debian-13.7-d52108f96c62d403",
  "size": 77783040,
  "sha256": "220c005af53267f26ab23afe540ca1ae8416463012f9ed1b7de2d19f0e055ab9"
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
