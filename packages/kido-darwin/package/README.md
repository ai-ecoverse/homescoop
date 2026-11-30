# `@ai-ecoverse/kido-darwin`

kido's Darwin guest, KidoDarwin 26.5 (`Darwin 25.5.0 arm64`: Apple's
open-source XNU with a PureDarwin-derived userland), repackaged from kido's OCI
image [`ghcr.io/kido-sh/darwin`](https://github.com/kido-sh/darwin) so that
kido-wasm ([`@ai-ecoverse/wasm-kido`](https://www.npmjs.com/package/@ai-ecoverse/wasm-kido))
can cold-boot it. [slicc-darwin](https://github.com/ai-ecoverse/slicc-darwin)
uses both. It runs unmodified arm64 macOS command-line programs; Apple's own
arm64e binaries, x86_64 and GUI programs don't run.

`share/darwin/` is laid out as kido-wasm's own assets are
(`package.json` → `slicc.kido.assets`):

| file | what |
| --- | --- |
| `manifest.json` | kido-wasm's assets manifest: `guest`, `coldBoot` (`kernelPath`, `initrdPath`, `initrdGzip`, `bootArgs`, `ramMib`, `prompt`) and `disk`. No `snapshot`: take one after the first cold boot with `vm_save_snapshot` and restore it with the same kido-wasm build. `image` says which image and layers it came from, and `guest.setup` lists the commands a cold-booted guest needs before its network works |
| `disk.manifest.json` | the disk: 8 GiB in 256 KiB chunks, the present ones listed in `presentChunks`, `chunkPathTemplate` `chunks/{idx}.bin`, `compression` `deflate` |
| `chunks/<idx>.bin` | each present chunk, raw deflate, for `host_fetch_disk_chunk` |
| `kernel` | the image's kernel layer |
| `initrd.cpio.gz` | the image's initrd |

## Booting it

The guest boots single-user (`-s`) to zsh's `# ` prompt on the serial console,
in about 3.4 billion instructions (about 30 s in Chrome or Node). Then:

- the root file system is writable (kido-wasm keeps the writes in memory);
- `netsetup` configures `en0` (10.0.2.15, router 10.0.2.2, DNS 10.0.2.3), so
  the guest's TCP reaches the host as Wisp streams;
- `launchctl load` of `com.apple.notifyd.plist` and
  `com.apple.mDNSResponder.plist` starts the resolver, so names resolve (until
  then only IP addresses connect).

## Licences

The image combines code under many licences (APSL-2.0, Apache-2.0, BSD,
MPL-2.0 and others). `LICENSE` is kido-sh/darwin's `LICENSING.md` at the
image's revision, which says which licence covers which part; `NOTICE` holds
the attributions, and `share/licenses/` the full texts. kido-sh/darwin at that
revision is the source.

## Build

```bash
bash scripts/host-run.sh kido-darwin
```

Node only: `build.sh` fetches the image manifest and its three layers from
ghcr.io by digest, and `pack.mjs` streams `disk.img` through zstd into
chunks, as `kido-wasm-run --pack-disk` does.
