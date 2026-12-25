# `@ai-ecoverse/wasm-screen`

GNU screen 5.0.4 for slicc's wasm realm (Emscripten ABI, Asyncify fork), on
slicc-kernel's pseudo-terminals.

```bash
pnpm add -g @ai-ecoverse/wasm-screen
screen -S work            # C-a d detaches
screen -ls                # lists your sessions (sockets in ~/.screen)
screen -r work            # reattach, from any terminal
screen -dmS job make      # detached session; screen -S job -X quit ends it
```

Each user's sockets live in `~/.screen` (mode 700; `$SCREENDIR` overrides
it), so one user's `screen -ls`, `-r` or `-x` never sees another's sessions.
Since 5.0.1-10 screen also knows who it runs as (slicc-kernel's process
credentials), as root or as any user. Up to 5.0.1-9 the package set
`SCREENDIR=/tmp/screens` for everyone and screen saw Emscripten's fixed ids:
the first user to start a session owned `/tmp/screens`, and every other
user's `screen -dmS` then failed silently.

## New in 5.0.4

`screen -d work` and `screen -d -r work` now take a session away from another
terminal. Accented letters written with combining characters show up right.
Programs in a window can put short texts (up to about 570 bytes) on the
clipboard, if your terminal allows it. screen sends a window's last copy again
when you return to that window or reattach.

A session that an older version started keeps running after an update, and
`-ls`, `-r` and `-X` work on it. `screen -d` can detach it from another
terminal only once it has been restarted.

## Known limits

- **Reattaching from another terminal needs slicc-kernel ≥ 1.35.1.**
  The server opens the attaching terminal's device by path (screen's Linux
  route, passing the terminal over its socket with `SCM_RIGHTS`, is not
  available on the kernel's sockets), and older kernels hide other
  terminals' `/dev/ttyN` ([slicc-kernel#192](https://github.com/ai-ecoverse/slicc-kernel/issues/192)).
  On 1.35.1 `screen -r`, `-d -r` and `-x` attach from any terminal; on
  older kernels they return 0 without attaching, and the session stays
  Detached for its original terminal.
- `screen -Q windows` on a detached session prints nothing, as in upstream
  screen. Pass a format instead: `screen -Q windows '%n %t'`.
- Password protection (`auth on`, `screen -P`) is refused: there is no password
  that screen could check here. Your sessions are private to your user anyway.
