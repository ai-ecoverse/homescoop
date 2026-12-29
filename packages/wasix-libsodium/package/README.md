# @ai-ecoverse/wasix-libsodium

[libsodium](https://libsodium.org) 1.0.23 for [slicc](https://github.com/ai-ecoverse/slicc)
WASIX programs and side modules, built with the pinned wasixcc on
wasix-sysroot 2025.9.30-40 (the sysroot of wasix-python 3.15.0-8).
A build-time package: no commands. py-pynacl's `nacl._sodium` links it.

| directory | for |
| --- | --- |
| `lib/libsodium.a` | static-main programs (non-PIC), e.g. on the asyncify sysroot |
| `lib-pic/libsodium.a` | dynamic-main programs and side modules (`-fPIC`, legacy wasm EH), e.g. CPython extensions for wasix-python |
| `include/` | `sodium.h`, `sodium/*.h` |
| `lib/pkgconfig/libsodium.pc`, `lib-pic/pkgconfig/libsodium.pc` | pkg-config, relative to the package |

```sh
PKG_CONFIG_PATH=node_modules/@ai-ecoverse/wasix-libsodium/lib-pic/pkgconfig \
  wasixcc -fPIC app.c $(pkg-config --cflags --libs libsodium)
```

- **Tested:** libsodium's own test suite (`test/default`, 101 tests) passes on
  both flavours in slicc-kernel, plus known-answer probes (RFC 8032, RFC 7748,
  RFC 8439, RFC 7914, Argon2 against Node's crypto, ML-DSA-44 and
  SLH-DSA-SHA2-128s against OpenSSL).
- **Full build:** not `--enable-minimal`, so `crypto_box_seal`, `crypto_pwhash`
  (Argon2i/Argon2id and scrypt), `crypto_secretstream`, `crypto_kx`, the
  post-quantum signatures `crypto_pqsign` (since 1.0.23) and the rest are there.
- **Randomness:** `randombytes_buf` asks `getentropy` (WASI `random_get`, the
  kernel's CSPRNG) for every byte, so a forked child draws its own random
  numbers (since 1.0.23-1). Nothing opens `/dev/urandom`; the build refuses an
  archive that mentions it.
- **No assembly, SIMD128 on:** `--disable-asm` (no x86/ARM code paths). wasixcc
  builds every WASIX program with `simd128` (python.wasm too), so Argon2 uses
  libsodium's wasm32 SIMD `fill_segment`.
- **Deterministic Ed25519:** `ED25519_NONDETERMINISTIC` is not set, so
  signatures are RFC 8032's.
- **Threads:** pthreads on; `sodium_init()` is safe to call from several threads.

Recipe: [homescoop/packages/wasix-libsodium](https://github.com/ai-ecoverse/homescoop/tree/main/packages/wasix-libsodium).
