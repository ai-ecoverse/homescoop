# `@ai-ecoverse/wasm-openjpeg`

OpenJPEG **2.5.4** built for WebAssembly / emscripten, packaged by
[homescoop](https://github.com/ai-ecoverse/homescoop).

| | |
| --- | --- |
| Upstream | [uclouvain/openjpeg](https://github.com/uclouvain/openjpeg) `v2.5.4` |
| Recipe | [`packages/openjpeg`](https://github.com/ai-ecoverse/homescoop/tree/main/packages/openjpeg) |
| Build | `build.sh` (ladder `emcmake`, `BUILD_CODEC=OFF`) |

## Contents

- `lib/libopenjp2.a`
- `include/openjpeg-2.5/openjpeg.h`, `opj_config.h`, where upstream installs them
- `lib/pkgconfig/libopenjp2.pc`: `pkg-config --cflags libopenjp2` gives
  `-I…/include/openjpeg-2.5`, so `#include <openjpeg.h>` works as with an
  upstream install

Since 2.5.4-2 the headers are no longer copied to `include/` itself. A build
that passed `-I…/include` by hand needs `-I…/include/openjpeg-2.5` (or
pkg-config) instead.

## Fixes that no OpenJPEG release has

Upstream calls its repository unmaintained, and its last release is from
September 2025. Since 2.5.4-3 the library has the fixes for CVE-2026-6192,
CVE-2026-107080 and Debian's TEMP-1153269-522F63 on top of it.

## License

Homescoope packaging is Apache-2.0. Upstream remains under its own license.
