# ctypes cert fixtures

`libside-add.so` is a wasixcc PIC / `dylink.0` side module exporting
`int side_add(int, int)`. Rebuild (sysroot-ehpic, `WASIXCC_PIC=yes`):

```bash
wasixcc -O2 -fPIC -matomics -mbulk-memory -pthread -shared \
  side-add.c -o libside-add.so
```

`libside-structs.so` passes 62 structures and unions by value, for
`ctypes-structs.mjs`. Rebuild with `@ai-ecoverse/wasm-clang` (24.0.0-30):

```bash
cc -O2 -fPIC -shared side-structs.c -o libside-structs.so
```
