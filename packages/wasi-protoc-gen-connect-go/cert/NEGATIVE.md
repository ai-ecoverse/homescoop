# Negative proof (wasi-protoc-gen-connect-go cert/, homescoop#488)

**Date:** 2026-10-16, slicc-kernel 1.94.0, users enforce. No patches: the plugin is built from upstream as it is.

- **Empty wasm:** `prove-negative.mjs --package wasi-protoc-gen-connect-go` on the published tarball: `cert failed on bad wasi-protoc-gen-connect-go tarball` (`WebAssembly.compile(): BufferSource argument is empty`, at `protoc-gen-connect-go --version`).
- **Wrong output:** `buf generate`'s files are compared byte for byte with `test/fixtures/golden`, native protoc-gen-connect-go's output. Any difference fails the spec, naming the file.
- **Non-zero exit:** a `local:` plugin that isn't installed must make `buf generate` exit 1 with `executable file not found in $PATH`.

## 1.21.0-2: 1.21.0-1 fails the golden file (homescoop#1295)

**Date:** 2026-12-22. The plugin writes the same code as upstream's own release
binary. Upstream's v1.21.0 binary is built with Go 1.27.1, and 1.21.0-1 was
built with Go 1.26.7. Go 1.27 changed `go/printer`, which formats the generated
code, so 1.21.0-1 writes some comments differently from upstream. 1.21.0-2 is
built with Go 1.27.5.

The golden file before 1.21.0-2 had no such comments, so both builds passed.
Now the two methods in `pet.proto` have an indented block and a bulleted list in
their comments, and the golden file is what upstream's binary writes. Go 1.26
puts an empty `//` line and a tab before the block, and indents the bullets. Go
1.27 leaves both as they are in the `.proto` file.

Map keys, which Go 1.27 aligns differently in protoc-gen-go's output, aren't
covered: this plugin writes no map or list whose keys come from the `.proto`
file.

`cert/meta.json`'s `negatives` runs `generate.mjs` on 1.21.0-1 in CI.
`test/e2e/generate.test.mjs` compares the same file on the Node entry. It passes
with a Go 1.27.5 build and fails with the published 1.21.0-1
(`protoc-gen-connect-go.wasm` sha256 `9e2a4ff3…`):

```text
AssertionError [ERR_ASSERTION]: acme/pet/v1/petv1connect/pet.connect.go
  +   '\t//\n' +
  +   '\t//\tNOT_FOUND\n' +
  -   '\t//   NOT_FOUND\n' +
```
