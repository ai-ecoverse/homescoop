# `@ai-ecoverse/wasm-go-std-wasip1`

Go 1.27 standard-library export archives for `wasip1/wasm`.

```text
goroot/pkg/wasip1_wasm/<import path>.a
```

Tools-free: declares `slicc.go.std` only. Pair with `@ai-ecoverse/wasm-go`.
Split from the tools package because one target's std is ~30 MB gzipped
(over the 40 MiB npm cap when combined with tools).

## Changes to Go's library

Two patches, both in wasm-go's recipe:

- **`runtime`:** a nil interface as a map key no longer traps in large maps.
  It is Go's own fix, taken from its next version.
- **`syscall`:** relative names follow the folder the program runs in, and a
  granted folder matches a name only as a whole. Build older programs again to
  get that.

## Licence

Go is BSD-3-Clause (`LICENSE`), and Google's additional patent grant ships next to it as `PATENTS`, both from Go's source tree. Up to 1.27.2-1 the package carried `LICENSE` alone (homescoop#897).
