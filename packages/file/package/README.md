# `@ai-ecoverse/wasm-file`

[file](https://www.darwinsys.com/file/) 5.48 for slicc, with compiled
`magic.mgc` and zlib/bzip2/xz decompression (`-z`). Default `MAGIC` points at
the package’s `share/misc/magic.mgc`.

A bug in file 5.48 gives a WebAssembly module the MIME type
`application/octet-stream` instead of `application/wasm`. To recognise one,
use plain `file x.wasm`, which still says `WebAssembly (wasm) binary`.

```bash
pnpm add -g @ai-ecoverse/wasm-file
file README.md
file -i -z archive.tar.xz
```
