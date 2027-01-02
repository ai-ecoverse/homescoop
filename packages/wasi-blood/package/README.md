# @ai-ecoverse/wasi-blood

[Blood](https://github.com/anomalyco/blood), a language with checked effects
and ownership, for SLICC: `blood`, its compiler, test runner, linter and guide
in one command. Programs are compiled in SLICC and run there.

```sh
pnpm add -g @ai-ecoverse/wasi-blood

blood new hello && cd hello
blood run
blood test
blood build --release -o hello.wasm && ./hello.wasm
blood run script.blood
blood guide            # the language, for people and agents
blood guide list       # more topics, such as: blood guide upgrading
blood pkg search csv   # Blood's own packages
blood pkg add csv      # needs git: @ai-ecoverse/wasm-git
```

`bin/blood.wasm` is Blood `0.0.30`, compiled by homescoop from the release
source with the release's own compiler. Upstream publishes it for Linux, macOS
and Windows, and has WebAssembly as a target for programs only; homescoop's
changes to the source and the layer below its standard library are in
[`packages/wasi-blood/src`](https://github.com/ai-ecoverse/homescoop/tree/main/packages/wasi-blood/src).

**Blood is pre-alpha.** Upstream releases often, and a new version can change
the language.

- **Programs are WebAssembly.** `blood build` writes a module for
  `wasm32-wasip1`, not a native program. One that uses only standard input and
  output, arguments and the environment runs in any WASI preview1 runtime; one
  that uses files or starts programs needs slicc-kernel.
- **clang and wasm-ld** come from `@ai-ecoverse/wasm-clang`, a dependency.
  Set `BLOOD_CC` or `BLOOD_WASM_LD` to use others.
- **The first command is slower:** Blood then fills its cache in `~/.cache`.
- **Missing:** sockets (so `std.net` and what builds on it), process groups and
  signal masks, `blood toolchain` updates, `blood profile`.
- **Packages from GitHub** are tested by hand with slicc-kernel in Node, not in
  a browser.
- **Copying without overwriting:** when your program calls
  `std.sys.Fs.copy_file_with` with `CopyOverwrite.FailIfExists`, the new file is
  empty for a moment before it has its content, and stays empty if the program
  is killed just then. slicc-kernel has no rename that keeps an existing file.
- **The guide is upstream's,** so it also describes what is missing here.

MIT; see `LICENSE` and `THIRD-PARTY-NOTICES.md`.
