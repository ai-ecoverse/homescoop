# `@ai-ecoverse/wasi-ripgrep`

[ripgrep](https://github.com/BurntSushi/ripgrep) 16 for
[slicc](https://github.com/ai-ecoverse/slicc)'s WASI preview1 realm
(`abi: "wasi"` — module only, no Emscripten glue).

```bash
pnpm add -g @ai-ecoverse/wasi-ripgrep
rg -n TODO .
```

15.2.0-3 reads piped stdin. It requires slicc-kernel ≥ 1.34.1, where a run
with no stdin gets /dev/null; on older kernels `rg pattern` without a path
searches nothing, so stay on 15.2.0-2 there (or pass a path, e.g.
`rg pattern .`).

16.0.0-1 brings ripgrep 16's `--in FILE` / `--in0 FILE` (search the paths
listed in FILE, one per line or NUL-separated; `-` reads them from stdin, so
`rg -l0 foo | rg bar --in0 -` chains), `-G/--glob-not GLOB` (the same as
`-g '!GLOB'`), `--max-bytes NUM` and the `RIPGREP_THREADS` environment
variable.

WASI preview1 has no threads, so rg searches with one thread whatever
`-j/--threads` or `RIPGREP_THREADS` asks for: they are accepted and print
what the default prints, and an invalid `RIPGREP_THREADS` is still an
error (rc 2), as upstream. Without that (15.2.0-5 and earlier), `-j N` with
N above 1 failed with `rg: unsupported platform` and `rg --files -j N`
crashed. Output comes in the order the directory is read, as `rg -j1` does
on other systems; `--sort=path` sorts it.

A WASI module cannot start other programs, so `-z/--search-zip` searches
compressed files as they are (no `gzip -d`), and `--pre COMMAND` reports
`preprocessor command could not start` for each file.
