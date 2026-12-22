# Negative proof (wasi-protoc-gen-go-grpc cert/, homescoop#488)

**Date:** 2026-10-16, slicc-kernel 1.94.0, users enforce. No patches: the plugin is built from upstream as it is.

- **Empty wasm:** `prove-negative.mjs --package wasi-protoc-gen-go-grpc` on the published tarball: `cert failed on bad wasi-protoc-gen-go-grpc tarball` (`WebAssembly.compile(): BufferSource argument is empty`, at `protoc-gen-go-grpc --version`).
- **Wrong output:** `buf generate`'s files are compared byte for byte with `test/fixtures/golden`, native protoc-gen-go-grpc's output. Any difference fails the spec, naming the file.
- **Non-zero exit:** a `local:` plugin that isn't installed must make `buf generate` exit 1 with `executable file not found in $PATH`.

## 1.6.2-2: a Go 1.27 build fails the golden files (homescoop#1295)

**Date:** 2026-12-22. Go 1.27 changed `go/printer`, which formats the
generated code, so a Go 1.27 build of the same source writes other files. The
golden files before 1.6.2-2 had no code it formats differently, and a Go
1.27.5 build passed. Now they do:

- **Comments (`pet_grpc.pb.go`):** the two methods in `pet.proto` have an
  indented block and a bulleted list in their comments. Go 1.26 writes the
  block with a tab after an empty `//` line, and indents the bullets. Go
  1.27.5 leaves both as they are in the `.proto` file.
- **Map keys:** not covered, because the plugin writes no map or list whose
  keys come from the `.proto` file.

The plugin writes the same code as upstream's own release binary. Upstream's
v1.6.2 binary (built with Go 1.25.0) and the published 1.6.2-1 both write these
golden files.

`test/e2e/generate.test.mjs` compares the same files as `cert/generate.mjs`.
On the Node entry it passes with the published 1.6.2-1 (Go 1.26.7,
`protoc-gen-go-grpc.wasm` sha256 `881e7f64…`) and fails with this PR's first
build (Go 1.27.5, `061b2e2e…`):

```text
AssertionError [ERR_ASSERTION]: acme/pet/v1/pet_grpc.pb.go
  +   '\t//   NOT_FOUND\n' +
  -   '\t//\n' +
  -   '\t//\tNOT_FOUND\n' +
```
