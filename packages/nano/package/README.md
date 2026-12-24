# `@ai-ecoverse/wasm-nano`

[GNU nano](https://www.nano-editor.org/) 9.4, a small and friendly text editor, for [SLICC](https://github.com/ai-ecoverse/slicc)'s wasm realm.

```bash
pnpm add -g @ai-ecoverse/wasm-nano
nano notes.txt
```

## If you know nano 8

When the cursor moves past the edge of the screen, all lines now scroll sideways together; `--solosidescroll` brings back the old way, where only the current line moves. `M-<` and `M->` now scroll the view sideways, so use `M-,` and `M-.` to switch between open files. Files with old Mac line endings (a lone carriage return) are no longer converted.

## What doesn't work

nano can't start other programs here. Execute (`^T`), pipes, the formatter and the linter say "Could not fork", and your text stays as it was.
