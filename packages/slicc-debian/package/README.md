# `@ai-ecoverse/slicc-debian`

The Debian 13.8 root image (aarch64, glibc) for slicc-linux, unkernel 0.3.0-261211-8c60aa6's debian.erofs with Debian's updates of 24 December 2026.

[unkernel](https://github.com/pithings/unkernel)'s Debian image, a read-only
erofs file system (zstd), from the GitHub release `v0.3.0-261211-8c60aa6`,
with Debian's own updates of 24 December 2026 for 21 of its packages.
`@ai-ecoverse/slicc-linux` boots it as the root of its Linux box (under an
overlay, so the guest can write) to run
dynamically linked glibc programs: an aarch64 ELF whose `PT_INTERP` is
`/lib/ld-linux-aarch64.so.1`. It has apt and dpkg (`sudo` for root). Nothing in it is a slicc command.

## Updating it in the guest

Between two releases of this package you can install Debian's updates
yourself. In seven's shell, with Debian as the image that `linux` uses:

```sh
sudo linux env TMPDIR=/var/tmp apt-get update
sudo linux env TMPDIR=/var/tmp apt-get upgrade
```

`TMPDIR` is needed with slicc-linux up to 1.1.2, where apt can't use the
guest's `/tmp`, which is seven's folder. Debian's servers don't answer requests from a web page, so seven needs
slicc-extension or a linked slicc CLI for this. What you install or change
stays when this package is updated. The packages you installed or upgraded
yourself stay at your version too, so run both commands again after an update.

## What's in it

| Path | What |
| --- | --- |
| `rootfs/debian.erofs` | The image, 77,955,072 bytes (78 MB, 216 MB of files) |
| `THIRD-PARTY-NOTICES.md` | The image's packages, and which of them are updated |
| `LICENSE` | What the image's licences are, and where the sources are |

`package.json` describes the image in `slicc.rootfs`:

```json
{
  "distro": "debian",
  "image": "rootfs/debian.erofs",
  "abi": 7,
  "base": "base-58433386540cfb09",
  "id": "debian-13.8-53986a801f6dc614",
  "size": 77955072,
  "sha256": "75ae637cef8691b0b3521eaad14d0916c8d8d70a2a9bce68945369144208615c"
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
