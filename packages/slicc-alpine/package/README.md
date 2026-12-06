# `@ai-ecoverse/slicc-alpine`

The Alpine Linux 3.24.4 root image (aarch64, musl) for slicc-linux, unkernel 0.2.0-261128-df6d726's alpine.erofs.

[unkernel](https://github.com/pithings/unkernel)'s Alpine Linux 3.24.4 image, a
read-only erofs file system (zstd), from the GitHub release
`v0.2.0-261128-df6d726`, byte for byte. `@ai-ecoverse/slicc-linux` boots it as
the root of its Linux box (under an overlay, so the guest can write) to run
dynamically linked musl programs: an aarch64 ELF whose `PT_INTERP` is
`/lib/ld-musl-aarch64.so.1`. It has apk (`doas` for root). Nothing in it is a slicc command.

## What's in it

| Path | What |
| --- | --- |
| `rootfs/alpine.erofs` | The image, 4,046,848 bytes (4 MB) |
| `THIRD-PARTY-NOTICES.md` | The image's packages, from its own package database |
| `LICENSE` | What the image's licences are, and where the sources are |

`package.json` describes the image in `slicc.rootfs`:

```json
{
  "distro": "alpine",
  "image": "rootfs/alpine.erofs",
  "abi": 4,
  "base": "base-3d0b295ec4a7926a",
  "id": "alpine-3.24.4-67cbd790ef2e3107",
  "size": 4046848,
  "sha256": "9d6c94d4bede21d514c1648d82a148b9033445de5e9cf2016ac1ba272b8ce961"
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
