# `@ai-ecoverse/wasm-zip`

[Info-ZIP](http://infozip.sourceforge.net/) `zip` 3.0 and `unzip` 6.0 for
slicc's wasm realm.

```bash
pnpm add -g @ai-ecoverse/wasm-zip
zip out.zip file.txt
unzip -l out.zip
```

- `zip -T` runs `unzip` itself, without a shell. A `-TT` command is a shell
  command, so it needs one (`@ai-ecoverse/wasm-bash`).
- Non-ASCII names are UTF-8. `zip` sets the UTF-8 flag on them, and `unzip`
  shows them and reads Info-ZIP's Unicode path field.
- **Archives from Windows:** names without the UTF-8 flag are converted to
  UTF-8. unzip reads them in the code page of your locale's language
  (`LANG=ja_JP.UTF-8`: CP932, `en_US`: CP437), and in CP850 without one.
  `unzip -O CHARSET` names another code page, also for archives from Unix, for
  example `-O CP866` or `-O ISO-8859-1`; `zipinfo` takes it too, and `-I` is
  the same. CP437, CP850, CP866, CP932, CP936, CP949, CP950, CP1250 to
  CP1258 and the ISO 8859 sets are there; CP852 (Polish, Czech, Hungarian),
  CP737, CP775, CP855, CP857 and CP862 are not. A name that is valid UTF-8 is
  left alone unless you give `-O`.
- **Names that can't be converted** are escaped, with a warning and exit code
  1: each byte outside a valid UTF-8 sequence becomes `%XX` (two upper-case hex
  digits), and a `%` in that name becomes `%25`. So `caf\xe9.txt` from a Unix
  archive is written as `caf%E9.txt`. To get the stored name back, replace
  every `%XX` with the byte XX, e.g. in Python
  `urllib.parse.unquote_to_bytes(name)`. An escaped name never replaces
  anything: if its path exists already (on disk, or from an earlier entry), the
  entry is refused by name, and a later entry whose path an escaped entry took
  is refused too. unzip then exits 2, also under `-o` and `-n`. With `-%` there
  is no warning and the exit code is 0. `unzip --%` skips such entries with
  `Illegal byte sequence` and exits 50, as up to 3.0.0-13. Symlink targets are
  neither converted nor escaped: a link whose target isn't UTF-8 is refused.
- **Times follow `TZ`,** in `zip` and `unzip`, and `/etc/localtime` without it.
- A Unix entry with the PKWARE verification bit (internal attribute bit 2)
  carries a checksum where its mode would be, so it is extracted as a regular
  file with 0666 (0444 if marked read-only) less your umask, not with the
  mode 000 that Debian's handling of the bit leaves.
- `zip - … > file` and `zip - … | …` write valid archives, and `zip -s 0`
  merges split archives (`zip -s 1m`) back with every byte.
- `zipinfo` is unzip's zipinfo mode, the same as `unzip -Z`.
- unzip carries Debian's unzip 6.0 security patches, and Ubuntu's for
  CVE-2021-4217 and for names in other encodings.
