# `@ai-ecoverse/wine64-fs`

Wine 10.0 for x86-64 (Kron4ek's amd64 wow64 build), as an erofs layer that slicc-windows runs with box64 in slicc-linux's Debian box.

[Wine](https://www.winehq.org) runs Windows programs on Linux. This package
is [Kron4ek's](https://github.com/Kron4ek/Wine-Builds) prebuilt Wine 10.0 for
x86-64 Linux (`wine-10.0-amd64-wow64.tar.xz`) as a read-only erofs image.
`@ai-ecoverse/slicc-windows` mounts it in slicc-linux's Debian box and runs
it with box64 (`@ai-ecoverse/slicc-box64`) for 64-bit Windows programs
(PE32+). Nothing in it is a slicc command.

## What's in it

`layer/wine64.erofs`: 70 MB, **357.5 MB unpacked** (zstd), the tarball's tree
without its top directory:

| Path in the image | What |
| --- | --- |
| `bin/wine`, `bin/wineserver`, … | The loader and server (x86-64 ELF), and Kron4ek's scripts |
| `lib/wine/x86_64-unix/` | Wine's Unix side (`ntdll.so`, …) |
| `lib/wine/x86_64-windows/` | Wine's PE32+ DLLs and programs (`kernel32.dll`, `cmd.exe`, …) |
| `share/wine/` | `wine.inf`, fonts, NLS tables |

`lib/wine/i386-unix` and `lib/wine/i386-windows` are left out (the full
tree is 645 MB): they only serve 32-bit programs, which slicc-windows runs in
Boxedwine instead. Nothing is rebuilt; the binaries are Kron4ek's.

## Mounting it

`package.json` describes the layer in `slicc.layer`:

```json
{
  "id": "wine64",
  "image": "layer/wine64.erofs",
  "format": "erofs",
  "rootfs": "debian",
  "requires": ["box64"],
  "size": 70066176,
  "sha256": "0ba0f9e6e96f8652264e743e4288c25ae798123245252ed38bbbdc10bbaa7319",
  "unpacked": 357547185,
  "binds": {}
}
```

Attach it as a read-only disk of the Debian box after slicc-box64's layer,
mount it anywhere, and run Wine with box64:

```sh
mount -t erofs -o ro /dev/wdc /opt/slicc/layers/wine64
mkdir -p "$WINEPREFIX"            # owned by the user: Wine refuses a prefix under a directory it doesn't own
mount -t tmpfs -o mode=1777 tmpfs /tmp   # wineserver's socket lives in /tmp/.wine-<uid>
box64 /opt/slicc/layers/wine64/bin/wine wineboot -i
box64 /opt/slicc/layers/wine64/bin/wine ./program.exe args…
```

`bin/wineboot` and the other `bin/` helpers are shell scripts, which box64
can't load; run them as `wine <name>`. Under Node, `wineboot -i` takes about
47 s, then Wine's `cmd.exe` about 6 s per start. Use Wine 10 with box64
0.3.4: Wine 11 asserts in unkernel's 48-bit address space.

## Licence

LGPL-2.1-or-later. `LICENSE` is Wine 10.0's `LICENSE`, `COPYING.LIB` and
`AUTHORS`. The corresponding source is Wine's 10.0 release,
<https://dl.winehq.org/wine/source/10.0/wine-10.0.tar.xz>, from which
Kron4ek's `build_wine.sh` (<https://github.com/Kron4ek/Wine-Builds>) made
this build.
