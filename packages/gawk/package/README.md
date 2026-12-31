# `@ai-ecoverse/wasm-gawk`

GNU awk for slicc.

```bash
pnpm add -g @ai-ecoverse/wasm-gawk
```

Since 5.4.2-3 `strftime()` and `mktime()` follow `TZ`:
`TZ=Asia/Tokyo gawk 'BEGIN { print strftime("%T %Z") }'`. Older versions use the
browser's zone.

Since 5.4.2-4 a time that the clock skips in spring moves forward, as with
glibc: `TZ=Europe/Berlin gawk 'BEGIN { print mktime("2024 03 31 02 30 00") }'`
is 03:30 summer time, 1711848600. In 5.4.2-3 it was 01:30.

Since 5.4.2-5 the summer time flag at the end of `mktime()`'s argument works
for zone names too. It tells the two times apart in the hour that the clock
repeats in autumn:
`TZ=America/New_York gawk 'BEGIN { print mktime("2024 11 03 01 30 00 0") }'` is
1730615400, standard time, and with `1` at the end 1730611800, summer time.
Before, the flag only worked for rules such as `EST5EDT,M3.2.0,M11.1.0`.

## Not built: extensions and -M (homescoop#681)

gawk is configured with `--disable-extensions --disable-mpfr`, so none of the bundled extensions load:

- `gawk -i inplace …` fails with ``gawk: fatal: cannot open source file `inplace' for reading`` (rc 2), and the file is left alone. Instead, use `gawk '…' f > f.new && mv f.new f`, or `sed -i`.
- `-l filefuncs`, `@load "ordchr"` and the other extensions (`readdir`, `time`, `fork`, …) fail with ``cannot open shared library``.
- `-M` prints `gawk: warning: -M ignored: MPFR/GMP support not compiled in` and computes in double precision.

`cert/extensions.mjs` pins these messages and the workaround.

