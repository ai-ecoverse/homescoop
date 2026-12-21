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

## License

Homescoope packaging is Apache-2.0. Upstream remains under its own license.
