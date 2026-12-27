# `@ai-ecoverse/wasm-boxedwine`

Boxedwine 26.1.1 (danoon2/Boxedwine 41560d5d) as a headless WebAssembly engine with host-exec stdio, which runs 32-bit Windows programs in Wine for slicc-windows.

[Boxedwine](https://github.com/danoon2/Boxedwine) emulates an x86 Linux
kernel and CPU, and runs Wine on it. This package is its `headless`
Emscripten build: the single-threaded WASM JIT, for a dedicated worker, with
no window and no SDL audio. One booted engine runs many guest processes, each
with its stdin, stdout and stderr on host channels. It's the engine
[`@ai-ecoverse/slicc-windows`](https://github.com/ai-ecoverse/slicc-windows)
runs PE32 (i386) programs in; it has no commands of its own. The Wine
filesystem it boots is a separate package,
[`@ai-ecoverse/boxedwine-fs`](https://github.com/ai-ecoverse/homescoop/tree/main/packages/boxedwine-fs).

## Files

```text
engine/boxedwine.js     Emscripten glue (ENVIRONMENT=web,worker,node)
engine/boxedwine.wasm   the engine
patches/                the four patches on upstream (below)
source/                 the rest of the GPL corresponding source (below)
```

`package.json` names them in `slicc.boxedwine` (`engine`, `glue`, `wasm`).
Load the glue with `locateFile` pointing into `engine/`.

## Booting it

The engine boots from a filesystem zip that it reads through Emscripten's
`WORKERFS`, so a `File` from OPFS is never copied into the heap:

```js
globalThis.Module = {
  arguments: ['-root', '/root', '-zip', '/zips/TinyCore15Wine11.0-web.zip',
    '-novideo', '-nosound', '/opt/wine/bin/wineserver', '-p', '-f'],
  locateFile: (path) => `${engineUrl}${path}`,
  preRun: [() => {
    Module.FS.mkdir('/zips');
    Module.FS.mount(Module.WORKERFS, { files: [zipFile] }, '/zips');
    Module.FS.mkdirTree('/root');
  }],
  boxedwineNetworking: { enabled: true, transport },
  boxedwineHost: {
    output(id, fd, bytes) {},          // fd 1 or 2 of run `id`
    exit(id, code, signal) {},         // run `id` ended
  },
};
importScripts(`${engineUrl}boxedwine.js`);
```

In a worker the glue still touches a few page globals (SDL2's Emscripten
port): give it `screen` (`{ width: 1024, height: 768 }`), a `document` stub
that answers every property, `window` (the worker's global) and an
`AudioContext` with `createScriptProcessor`, before `importScripts`. A
`setImmediate` on a `MessageChannel` keeps the main loop from waiting on
`setTimeout`'s clamp. The package's cert
(`packages/boxedwine/cert/lib/engine.mjs` in homescoop) is a complete worker
that does all of this.

## Host exec

Exported functions (strings are NUL-terminated in the heap, lists are
NUL-separated with a count):

| Export | Does |
| --- | --- |
| `_boxedwine_host_spawn(id, cwd, argv, argc, env, envc)` | starts a guest process with stdio on host pipes; returns its pid, `-1` for a bad or reused id, `-2` when it can't start |
| `_boxedwine_host_input(id, ptr, len)` | queues bytes on its stdin |
| `_boxedwine_host_end_input(id)` | closes its stdin once the queue drains |
| `_boxedwine_host_kill(id, signal)` | signals it |
| `_boxedwine_host_write(path, ptr, len)` | writes a file into the guest filesystem, creating its directories, also inside directories the zip already has (26.1.0-2) |

The main loop drains each run's stdout and stderr into
`Module.boxedwineHost.output` and reports its end to
`Module.boxedwineHost.exit`, after the last output. The exit is reported when
the spawned process ends, and the host ends of its pipes close with it: a
background child it leaves running (`sh -c 'sleep 1 & echo x'`) loses what it
writes to the inherited stdout or stderr later.

## Networking

A custom `boxedwineNetworking.transport` gets the engine's socket table as
`transport.net` and its heap as `transport.heap()` (unless it brings its own),
so a page can carry guest sockets over its own connections, such as
slicc's proxy.

## How it's built

From the pinned commit, with four patches:

- `0001-headless-host-exec.patch`: the `headless` make target, the
  host-exec exports (`source/sdl/emscripten/hostexec.cpp`), the main-loop
  check that drives them, and the custom transport's `net` and `heap`.
  It's proposed upstream.
- `0002-sorted-sources.patch`: sorts the makefile's source list, so the link
  order doesn't depend on how `find` lists the tree (homescoop only, for
  reproducible builds).
- `0003-current-zlib.patch`: builds the engine with zlib 1.4, both libz and
  the minizip that reads the filesystem zip, instead of Boxedwine's zlib
  1.2.11 (homescoop only, since 26.1.1-1).
- `0004-zip-read-cache.patch`: reads the filesystem zip in blocks of 128 KiB and
  keeps the last 64, so the engine starts faster (homescoop only, since
  26.1.1-1).

`make -C project/emscripten headless` with Emscripten 6.0.9 builds it, with
`SOURCE_DATE_EPOCH` at the commit's time. Browsers need WebAssembly
exception handling in the exnref encoding, SIMD and tail calls (Chrome 137+,
Firefox 131+, Safari 18.4+).

## License

Boxedwine is GPL-2.0-or-later (`LICENSE`). `THIRD-PARTY-NOTICES.md` has the
notices for what it compiles in (zlib and minizip, Berkeley SoftFloat,
SIMDe, libudfread) and links (Emscripten's runtime and its SDL2 port), and
lists the modifications.

`source/` and `patches/` are the complete corresponding source: the
upstream tree at the pinned commit (`source/boxedwine-<commit>.tar.xz`),
zlib's (`source/zlib-1.4.tar.gz`), the four patches (`patches/`), the
`build.sh` that built this package, our patches to Emscripten
(`source/emscripten-patches/`), and `pins.json`: the commit, its git tree,
the `SOURCE_DATE_EPOCH`, the make target, and zlib's and Emscripten's
versions with their sha256s. The recipe is in
[homescoop](https://github.com/ai-ecoverse/homescoop/tree/main/packages/boxedwine).
