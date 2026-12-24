# `@ai-ecoverse/wasm-gmake`

GNU make 4.4.1 linked for [SLICC](https://github.com/ai-ecoverse/slicc)'s
wasm realm (`posix_spawn` / `execve` / `environ` via vendored `shims/slicc`).

```bash
pnpm add -g @ai-ecoverse/wasm-gmake
make --version
```

File times in the output of `make -p` and `make --debug` are in the time zone that
`TZ` names, since 4.4.1-12. Older versions use the browser's zone.
