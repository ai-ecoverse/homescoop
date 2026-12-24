# `@ai-ecoverse/slicc-alpine`

The Alpine Linux 3.24.4 root image (aarch64, musl) for slicc-linux, unkernel 0.3.0-261211-8c60aa6's alpine.erofs with Alpine Linux's updates of 24 December 2026.

[unkernel](https://github.com/pithings/unkernel)'s Alpine Linux image, a read-only
erofs file system (zstd), from the GitHub release `v0.3.0-261211-8c60aa6`,
with Alpine Linux's own updates of 24 December 2026 for 8 of its packages.
`@ai-ecoverse/slicc-linux` boots it as the root of its Linux box (under an
overlay, so the guest can write) to run
dynamically linked musl programs: an aarch64 ELF whose `PT_INTERP` is
`/lib/ld-musl-aarch64.so.1`. It has apk (`doas` for root). Nothing in it is a slicc command.

## Updating it in the guest

Between two releases of this package you can install Alpine's updates
yourself. In seven's shell:

```sh
sudo linux apk update
sudo linux apk upgrade
```

Alpine's servers don't answer requests from a web page, so seven needs
slicc-extension or a linked slicc CLI for this. What you install or change
stays when this package is updated. The packages you installed or upgraded
yourself stay at your version too, so run both commands again after an update.

## What's in it

| Path | What |
| --- | --- |
| `rootfs/alpine.erofs` | The image, 4,075,520 bytes (4 MB) |
| `THIRD-PARTY-NOTICES.md` | The image's packages, and which of them are updated |
| `LICENSE` | What the image's licences are, and where the sources are |

`package.json` describes the image in `slicc.rootfs`:

```json
{
  "distro": "alpine",
  "image": "rootfs/alpine.erofs",
  "abi": 7,
  "base": "base-58433386540cfb09",
  "id": "alpine-3.24.4-fcf85a46807f886c",
  "size": 4075520,
  "sha256": "0cccf44593205608547c53885b27a0b36e5cb21c23cf2ac65b4ef869fe1c80b8"
}
```

`abi` and `base` name the unkernel base bundle the image was made for,
from the release's `distros.json`; they must equal `slicc.unkernel` of the
`@ai-ecoverse/wasm-unkernel` that boots it, or slicc-linux refuses the image
and names both. `id` is the image's `/usr/lib/kw-image`.

The build takes the image from the GitHub release, checks it against the
release's `distros.json`, boots it in unkernel without a network and installs
the packages listed in `updates.json` there. Apart from those packages' files,
the package database and the image's id, everything is as in unkernel's image.
