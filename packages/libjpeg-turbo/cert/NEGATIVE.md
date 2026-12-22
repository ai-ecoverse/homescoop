# Negative proof (wasm-libjpeg-turbo)

The first cert that runs the codec (homescoop#1954). The published 3.2.1-1 passes it as is; the package itself doesn't change. The cert's `ci` commands run every negative below with `em-lib-cert.mjs --expect`, so a row that stops failing on its broken package fails the cert.

| package | the row it fails | what it prints |
| --- | --- | --- |
| the published 3.2.0-2 | version | `libjpeg.pc Version is the recipe version` |
| `encoder-transposes-dct` | encode and decode | `baseline: 4:4:4 pixels within 4 of the source, 1 on average (got 39, 7.932)` |
| `decoder-transposes-dct` | encode and decode | `baseline: 4:4:4 pixels within 4 of the source, 1 on average (got 39, 7.935)` |
| `both-transpose-dct` | independent decoder | `independent decoder: baseline.jpg holds the source pixels within 4, 1 on average (max 38.252 mean 7.955)` |
| `no-progressive` | progressive | `progressive: decode: Requested feature was omitted at compile time` |
| `archive-of-3.1.2-4` | 12-bit output | `12-bit output: samples / 16 within 4 of the source, 1 on average (got 101.312, 42.766)` |
| `silent-eof` | malformed input | `malformed: a file cut in its scan is reported as a premature end` |
| `crash-at-eof` | malformed input | the probe exits on `RuntimeError: unreachable` after `malformed: a file cut before its scan` |
| this package, kernel `users: 'off'` | users | `users: the non-root user is refused root's 600 JPEG` |

`cert/broken-archives.mjs` makes the named ones from the tarball under test. It replaces objects in `lib/libjpeg.a` with ones compiled from `cert/broken.c`, or the whole archive with the published 3.1.2-4's, which predates 8-bit JPEG to 12-bit output.

`both-transpose-dct` passes every row of `test/probe.c`: the library reads its own files back correctly. Only the decoder in `test/check.mjs` sees that the files are wrong.

The build stamp's negative (homescoop#1977) is in the package README.
