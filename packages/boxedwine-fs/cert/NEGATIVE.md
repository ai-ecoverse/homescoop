# boxedwine-fs: negative proof

The package has no WebAssembly, so `prove-negative.mjs` proves nothing
here. Recorded on slicc-kernel 1.194.5 with wasm-boxedwine 26.1.0-1
(2026-11-30, the first release, 48.0.0-1):

1. **No image.** The tarball with `fs/TinyCore15Wine11.0-web.zip` replaced
   by an empty file:

   ```text
   browser-cert: FAIL packages/boxedwine-fs/cert/boot.mjs
   AssertionError [ERR_ASSERTION]: the engine reads the whole zip from OPFS
   browser-cert: ok packages/boxedwine-fs/cert/licence.mjs
   cert-run: FAIL boxedwine-fs fail
   ```

2. **In every run:** `dir /b C:\no-such-dir` must exit non-zero, so the
   `C:\webgl\wined3d.dll` hit comes from this image, not from something the
   engine brings.

3. **48.0.0-1, exit codes (homescoop#3308, 2026-12-27).** The `cert` job runs
   `cert/exit.mjs` on the published 48.0.0-1 (`negatives` in `meta.json`),
   which fails with `exits with 60 after a socket, and got 0`.
