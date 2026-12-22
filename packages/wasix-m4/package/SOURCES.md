# Sources

bin/m4.wasm is GNU m4 1.4.21, built from the upstream tarball with `patches/` applied:

| file | sha256 |
| --- | --- |
| [m4-1.4.21.tar.xz](https://mirrors.kernel.org/gnu/m4/m4-1.4.21.tar.xz) | `f25c6ab51548a73a75558742fb031e0625d6485fe5f9155949d6486a2408ab66` |
| patches/getlocalename-wasix.patch | in this package |

It links wasix-libc from @ai-ecoverse/wasix-sysroot (THIRD-PARTY-NOTICES.md).

Build recipe: https://github.com/ai-ecoverse/homescoop/tree/main/packages/wasix-m4
