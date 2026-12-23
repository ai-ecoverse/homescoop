# `@ai-ecoverse/wasm-unkernel`

unkernel 0.3.0-261211-8c60aa6, Linux on WebAssembly: the kernel and its JavaScript SDK, for slicc-linux.

[unkernel](https://github.com/pithings/unkernel) runs an aarch64 Linux
kernel and its userland in WebAssembly, in Node or a browser. This package is
the npm tarball `unkernel@0.3.0-261211-8c60aa6`, unchanged, republished by
homescoop with npm provenance, so that slicc's optional-package gate can
install it. It is the engine of `@ai-ecoverse/slicc-linux`; nothing in it is
a slicc command.

## What's in it

| Path | What |
| --- | --- |
| `dist/web.mjs`, `dist/node.mjs` | The SDK (`createKernel`, `openHttpDisk`, …); `unkernel.wasm` loads from next to the entry |
| `dist/unkernel.wasm` | The kernel with its base bundle (busybox and unkernel's tools) |
| `dist/virgl.*`, `dist/kwvk-naga.wasm` | The guest GL renderer and Vulkan translator |
| `distros.json` | The release's index of the distro images that go with this base bundle |
| `LICENSE`, `LICENSE-MIT`, `THIRD-PARTY.md` | Upstream's licences and notices |

`dist/` and the licence files are the npm tarball's bytes; the build checks
the tarball against npm's `dist.integrity` (sha512) and the recipe's sha256.
`package.json` keeps upstream's `exports` (`.`, `./node`, `./web`,
`./unkernel.wasm`, …) and adds `./distros.json`. It has no `bin`: unkernel's
CLI is for Node.

## The ABI of the root images

A distro image works with the kernel whose base bundle it was made for.
`distros.json` names that bundle, and `package.json` carries it as
`slicc.unkernel`:

```json
{ "abi": 7, "base": "base-58433386540cfb09", "release": "v0.3.0-261211-8c60aa6" }
```

`@ai-ecoverse/slicc-alpine` and `@ai-ecoverse/slicc-debian` carry the same
`abi` and `base` in `slicc.rootfs`, and slicc-linux refuses an image whose
values differ, naming both. The three packages move to a new unkernel
release together.

## Licence

`MIT AND GPL-2.0-only`, as upstream: the SDK is MIT (`LICENSE-MIT`), the
kernel and its base system are GPL-2.0 (`LICENSE`), and `THIRD-PARTY.md`
lists the rest. The kernel's source is Linux plus unkernel's patches, at
[pithings/unkernel](https://github.com/pithings/unkernel) tag
`v0.3.0-261211-8c60aa6`.
