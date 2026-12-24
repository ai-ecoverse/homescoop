# @ai-ecoverse/wasm-procps

procps-ng for the slicc wasm realm (`ps`, `pgrep`, `pkill`, `kill`, `free`,
`uptime`, `pidof`). Built without ncurses (`top` / `watch` omitted).

Requires a slicc-kernel with Linux-shaped `/proc` (per-pid plus
`uptime` / `meminfo` / `loadavg` / `stat`). Certification is owned by the
homescoop BB thread; new package — not Renovate-automerge until certified.

## Users (4.0.5-3, slicc-kernel ≥ 1.44.0)

`ps` names each process's owner (`USER`) from slicc-kernel's process
credentials and its `/etc/passwd`. Root sees every user's processes; a user
added with `kernel.users.add` sees its own.

`ps -o lstart` and `uptime` show times in the time zone that `TZ` names (since
4.0.8-6).

## Known limits

`pidof -S ''` puts `\0` (a backslash and a zero) between PIDs, not a NUL byte,
as upstream's does, so `xargs -0` can't split its output.

## Licences

The package licence is `GPL-2.0-or-later AND LGPL-2.1-or-later`:

- `LICENSE` is procps-ng's `COPYING`, the GNU General Public License,
  version 2. It covers the commands (`ps`, `pgrep`, `pkill`, `kill`, `free`,
  `uptime`, `pidof`), which are GPL-2.0-or-later.
- `COPYING.LGPL-2.1` is the licence of libproc2 (procps-ng's `library/`), which
  every command links statically: the GNU Lesser General Public License,
  version 2.1 or later.
- `COPYING.LIB` is the older GNU Library General Public License, version 2,
  which upstream ships with libproc2.

`THIRD-PARTY-NOTICES.md` covers the Emscripten runtime and the homescoop shims
linked into the wasm.
