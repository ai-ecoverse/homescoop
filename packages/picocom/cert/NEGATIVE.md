# picocom negatives

## 2024.7.0-2: a current Emscripten and libc (2026-12-23)

picocom is built with Emscripten 6.0.9 and its libc, through `scripts/emscripten-6-env.sh`. The `cert` job runs `libc.mjs` on the published 2024.7.0-1, which fails with `THIRD-PARTY-NOTICES.md names Emscripten 4.0.23, not 6.0.9`. The spec's other rows pass there: they cover the new libc.
