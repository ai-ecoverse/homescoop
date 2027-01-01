# @ai-ecoverse/wasi-typescript

[TypeScript](https://www.typescriptlang.org) 7, the native compiler that
`typescript@7` ships, as a WASI preview1 command for SLICC: `tsc`.

```sh
tsc --noEmit -p .   # type-check the project in tsconfig.json
tsc -p .            # and emit
```

Content mappers (type checking inside `.vue`, `.svelte` or `.astro` files, new
in 7.1) don't work: tsc can't start their programs here and says so.

`bin/tsc.wasm` is `tsc/cmd/tsc` from microsoft/TypeScript `v7.1.2`, built by
homescoop with Go 1.27.5 (`GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0
-trimpath`). Two changes make
relative names follow the folder tsc runs in, since 7.1.2-2 and on slicc-kernel
1.196.0 or later: a small patch to tsc, and wasm-go's patches to Go's library.
Otherwise tsc is upstream's. The `lib.*.d.ts` files are embedded in it, so it needs
no `node_modules/typescript`; `@types/*` packages resolve from the project's
`node_modules` as usual.

Certified: project type checking with cross-file errors, emit (JS and
declarations), and `--version`. `--watch`, `--build` and the language server
are not certified.

Apache-2.0; see `LICENSE`, `NOTICE` and `THIRD-PARTY-NOTICES.md`.
