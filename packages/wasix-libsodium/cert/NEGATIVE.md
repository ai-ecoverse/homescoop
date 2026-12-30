# Negative proof (wasix-libsodium)

**Date:** 2026-11-17 (1.0.22-1). New package, so it needs human cert first.

`node scripts/wasix-lib-cert.mjs wasix-libsodium --tarball <tgz>` and
`node packages/wasix-libsodium/test/upstream-tests.mjs --tarball <tgz>` on
slicc-kernel 1.189.2's Node entry. The good tarball passes both: `sodiumprobe`
and `sodiumprobe-pic`, and 202 of 202 upstream tests (101 x 2 flavours).

## The fork row (1.0.23-1, 2026-12-29)

`cert/probe.mjs` fails on 1.0.22-1 at its `fork` row, in both flavours. With
`libsodium-wasi-getentropy.patch` it passes, on slicc-kernel 1.227.7.

## Argon2

1.0.22-1 needed upstream's 1b37a23c55 (the wasm32 SIMD `fBlaMka`) as a patch.
Without it `sodiumprobe` failed at `argon2id 8 MiB`, and upstream's
`pwhash_argon2i` and `pwhash_argon2id` failed. 1.0.23 has that commit.

## Empty probe

A 0-byte `sodiumprobe.wasm` fails at `WebAssembly.compile` (`BufferSource
argument is empty`), as with every package's empty-wasm check.
