# Negative proof (unkernel-pam-slicc)

## 0.1.0-1: the first release (2026-11-30)

There is no earlier version. The module is homescoop's `spike/unkernel-pam`
(8e6acfcd) recipe, renamed to its npm name and built with the recipe's pinned
zig instead of whatever zig was on the path. `cert/elf.mjs` fails a module
built for another machine, one that exports more than the two PAM entry
points (built without `-fvisibility=hidden`), and a glibc module built against
a newer glibc than 2.17 (plain `-target aarch64-linux-gnu` asks for the
newest symbol versions zig knows).
