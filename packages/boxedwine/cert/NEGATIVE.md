# wasm-boxedwine: negative proof

Recorded on slicc-kernel 1.194.5 with boxedwine-fs 48.0.0-1 (2026-11-30,
the first release, 26.1.0-1):

1. **No engine.** The tarball with `engine/boxedwine.wasm` emptied (what
   `prove-negative.mjs` does):

   ```text
   browser-cert: FAIL packages/boxedwine/cert/exec.mjs
   AssertionError [ERR_ASSERTION]: the engine boots from the zip in OPFS: {"type":"abort","what":"CompileError: WebAssembly.instantiate(): BufferSource argument is empty", …}
   browser-cert: ok packages/boxedwine/cert/source.mjs
   cert-run: FAIL boxedwine fail
   ```

2. **Without `0001-headless-host-exec.patch`** there is no `headless` make
   target and no `_boxedwine_host_*` export: `make headless` fails, and so
   does build.sh's check that `engine/boxedwine.js` exports each of them.
   Upstream's `jit` target, the nearest one, has none of the five, so
   `cert/exec.mjs` could not start a single run on it.

3. **26.1.0-1 (homescoop#2271).** `_boxedwine_host_write('/home/username/host-note.txt', …)`
   returns -2 on 26.1.0-1: the host write created native directories only
   for guest directories that didn't exist, so a directory the zip has had
   no native directory to `fopen` in. `cert/exec.mjs` on the published
   26.1.0-1 (2026-11-30):

   ```text
   browser-cert: FAIL packages/boxedwine/cert/exec.mjs
   AssertionError [ERR_ASSERTION]: host write into a directory the image already has (homescoop#2271)
   browser-cert: ok packages/boxedwine/cert/source.mjs
   cert-run: FAIL boxedwine fail
   ```

4. **In every run** (`cert/exec.mjs`): a missing program fails, a run id
   that is still running and an empty argv are refused (-1), and a
   connection the custom transport refuses fails `wget`, so the passing
   runs are the engine's and the transport's own.

5. **26.1.0-2, a current qsort from musl (2026-12-24).** `cert/libc.mjs` failed
   on the published 26.1.0-2 with
   `musl-qsort: FAIL engine/boxedwine.wasm: … musl current qsort 0 time(s), want 1`.

6. **26.1.0-3, zlib 1.4 (2026-12-27).** The `cert` job runs `cert/zlib.mjs` on
   the published 26.1.0-3 (`negatives` in `meta.json`), which fails with
   `the engine opens its zip with zlib 1.4: 1.2.11`.

7. **26.1.0-3, reads of the zip (2026-12-27).** `cert/exec.mjs` fails on the
   published 26.1.0-3 with `the engine starts with fewer than 1,000 reads of
   the zip: …`: about 60,000.

`0002-sorted-sources.patch` changes no behaviour; the `reproducible` job
checks it (host-build and rebuild link the same wasm).
