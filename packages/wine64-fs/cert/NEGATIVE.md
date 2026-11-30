# Negative proof (wine64-fs)

**Date:** 2026-11-30, for 10.0.0-1, the package's first cert. Run with `node packages/wine64-fs/cert/check.mjs`, darwin-arm64, Node 26.11.

## Why Wine 10.0

The polyglot spike (slicc-bios `spike/polyglot-windows`, README "Windows programs…") ran Kron4ek's Wine 11.23 under box64 0.3.4 in the same Debian box first. It aborts at its first start, `set_mem_area_state: Assertion !(size & granularity_mask)`, because unkernel gives programs a 48-bit address space where Wine expects 47. Wine 10.0 runs.

## Failures of the spec while it was written

- `box64 <layer>/bin/wineboot -i` fails: bin/wineboot is a shell script, which box64 can't load (`Error: Reading elf header of /opt/slicc/layers/wine64/bin/wineboot`). The spec runs `box64 <layer>/bin/wine wineboot -i`.
- With a world-writable `/var/lib/wine64` and no prefix directory, Wine refuses: `wine: '/var/lib/wine64' is not owned by you, refusing to create a configuration directory there`. The spec makes the prefix directory first, owned by the user, as slicc-windows must.

## The layer's own checks

The size, sha256 and block size rows are slicc-box64's (its NEGATIVE.md: a 16 KiB-block layer fails them, and the guest can't mount it). The spec also requires that lib/wine holds only x86_64-unix and x86_64-windows, so a build that kept the i386 parts fails.
