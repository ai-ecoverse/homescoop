# Negative proof (wasi-protoc-gen-connect-go cert/, homescoop#488)

**Date:** 2026-10-16, slicc-kernel 1.94.0, users enforce. No patches: the plugin is built from upstream as it is.

- **Empty wasm:** `prove-negative.mjs --package wasi-protoc-gen-connect-go` on the published tarball: `cert failed on bad wasi-protoc-gen-connect-go tarball` (`WebAssembly.compile(): BufferSource argument is empty`, at `protoc-gen-connect-go --version`).
- **Wrong output:** `buf generate`'s files are compared byte for byte with `test/fixtures/golden`, native protoc-gen-connect-go's output. Any difference fails the spec, naming the file.
- **Non-zero exit:** a `local:` plugin that isn't installed must make `buf generate` exit 1 with `executable file not found in $PATH`.

## 1.21.0-2: a Go 1.27 build fails the golden files (homescoop#1295)

**Date:** 2026-12-22. Go 1.27 changed `go/printer`, which formats the
generated code, so a Go 1.27 build of the same source writes other files. The
golden files before 1.21.0-2 had no code it formats differently, and a Go
1.27.5 build passed. Now they do:

- **Comments (`pet.connect.go`):** the two methods in `pet.proto` have an
  indented block and a bulleted list in their comments. Go 1.26 writes the
  block with a tab after an empty `//` line, and indents the bullets. Go
  1.27.5 leaves both as they are in the `.proto` file.
- **Map keys:** not covered, because the plugin writes no map or list whose
  keys come from the `.proto` file.

The golden file is what the published 1.21.0-1 (Go 1.26.7) writes. Upstream's
own v1.21.0 release binary is built with Go 1.27.1, so it writes the comments
as the Go 1.27.5 build does.

`test/e2e/generate.test.mjs` compares the same files as `cert/generate.mjs`.
On the Node entry it passes with the published 1.21.0-1 (Go 1.26.7,
`protoc-gen-connect-go.wasm` sha256 `9e2a4ff3…`) and fails with this PR's
first build (Go 1.27.5, `432c34f4…`):

```text
AssertionError [ERR_ASSERTION]: acme/pet/v1/petv1connect/pet.connect.go
  +   '\t//   NOT_FOUND\n' +
  -   '\t//\n' +
  -   '\t//\tNOT_FOUND\n' +
```
