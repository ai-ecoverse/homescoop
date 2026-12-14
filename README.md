# homescoop

Homebrew-shaped recipes that build command-line tools, languages and
libraries as WebAssembly npm packages for [SLICC](https://github.com/ai-ecoverse/slicc#get-slicc-7).
SLICC runs a whole Unix-like system in the browser on
[slicc-kernel](https://github.com/ai-ecoverse/slicc-kernel); homescoop is
where its bash, git, Python, curl, ImageMagick, compilers and the rest come
from. Each recipe pins an upstream release, builds it to wasm and publishes
it to npm as `@ai-ecoverse/<name>`.

## Use a package

In a SLICC terminal, install a package globally and its commands work in the
same shell:

```bash
pnpm add -g @ai-ecoverse/wasm-jq
echo '{"a":1}' | jq '.a'
```

A package's commands come from the `slicc.commands` block of its
`package.json`, which slicc-kernel reads
([Commands](https://github.com/ai-ecoverse/slicc-kernel#commands)). Each
package's own README on npm says what it ships and what it doesn't. The full
list is in [Packages](#packages) below. The name says how a package is built:

| Prefix | Built with | Examples |
| --- | --- | --- |
| `wasm-*` | Emscripten | bash, coreutils, git, curl, ImageMagick |
| `wasi-*` | WASI preview1 (Rust, Go, Zig) | ripgrep, gh, esbuild, pnpm, rustc |
| `wasix-*` | WASIX, on `wasix-sysroot` | Python, Perl, Ruby, PHP, OpenSSL |
| `py-*` | Python extensions for `wasix-python` | NumPy, pandas, Matplotlib, SciPy |

A few others are data or images for SLICC's neighbours, such as the
`slicc-alpine` and `slicc-debian` root images for
[slicc-linux](https://github.com/ai-ecoverse/slicc-linux).

## Add or change a recipe

A recipe is a directory under `packages/`: a `recipe.yaml` that pins the
upstream version and its sha256, a build script, and the npm package root.

```yaml
name: zlib
builder: host
version: "1.4"
npm: "@ai-ecoverse/wasm-zlib"
source:
  url: "https://zlib.net/fossils/zlib-{{version}}.tar.gz"
  sha256: "02dd1597…"
about:
  license: Zlib
```

Build one on a laptop or runner (Node 26 or later):

```bash
node scripts/read-recipe.mjs zlib --field builder
bash scripts/host-run.sh zlib
```

Open a pull request and CI does the rest: it builds the recipes you touched,
certifies them in a real browser on slicc-kernel, runs the AI review, and
publishes on merge ([CI](#ci)). Renovate opens the version bumps
([Upstream bumps](#upstream-bumps)).

## Where to go next

- [docs/ladder-builds.md](docs/ladder-builds.md): recipe shape, the build
  helpers, CI, repacks and dist-tags.
- [docs/ci-cert.md](docs/ci-cert.md): the browser certification specs under
  `packages/<name>/cert/`.
- [docs/versioning.md](docs/versioning.md): how package versions are formed.
- [docs/renovate.md](docs/renovate.md) and [docs/OIDC.md](docs/OIDC.md):
  upstream bumps and trusted publishing.
- [shims/slicc/README.md](shims/slicc/README.md): the libc shims for spawn,
  signals and job control.
- [slicc-kernel](https://github.com/ai-ecoverse/slicc-kernel): the runtime
  every package runs on.
- [slicc-shared-web's pipeline](https://github.com/ai-ecoverse/slicc-shared-web#pipeline):
  the shared lint, test and review workflow.

## Release notes

- [Python 3.15 for slicc](docs/release-notes/python-3.15.md): wasix-python moves to CPython 3.15, along with pandas 3 and Pillow 13, and what changes for your code.

---

## Reference

The rules below are part of the repo's contract with CI and its reviewers.

### Build kinds

Each `recipe.yaml` names its `builder` ([details](docs/ladder-builds.md)):

| `builder` | Script | Runs |
| --- | --- | --- |
| `slicc` | `build.jsh` | Inside a SLICC cone (`packages/github-workflow`) |
| `host` | `build.sh` | GHA runner / laptop — native `emsdk` / emcc |
| `host` with `emsdk: false` | `build.sh` | The same runner, with no emsdk: the recipe installs its own toolchain (zig, Rust) |
| `retired` | — | Not built or published (e.g. ffmpeg) |

`slicc` is the default until an in-cone emcc exists; flip a recipe to `host`
for the runner path. Higher rungs install forge deps with
`ipk mamba install` (into `/shared/lib/conda`), so only the library under
build is compiled; npm `@ai-ecoverse/wasm-*` specs still use `ipk add -g`.

### Layout

```text
packages/<name>/
  recipe.yaml     # builder, version, source.url ({{version}}), sha, SPDX license
  *.patch         # optional upstream patches (homescoop_apply_patches)
  build.jsh       # slicc body
  build.sh        # host body — loads recipe via homescoop_load_recipe
  package/        # npm package root (LICENSE required in files[])
shims/slicc/      # vendored slicc libc shims (spawn/exec/fork/select/jobs/signals/gaps)
```

### CI

One workflow, [`ladder-build.yml`](.github/workflows/ladder-build.yml), on
[slicc-shared-web's pipeline](https://github.com/ai-ecoverse/slicc-shared-web#pipeline)
([details](docs/ladder-builds.md#ci-one-workflow-ladder-buildyml)):

- **Pull request:** host-builds only the recipes the change touches (no
  publish) and checks them (reproducible, npm parity, tests, cert specs),
  then runs lint, `scripts/test` and the Claude + Codex review with the built
  tarballs loaded in the reviewers' browsers. `ci` is the one required check
  and needs all of it, both approvals included.
- **Merge queue:** builds nothing; checks that each queued PR's artifact
  still binds to the group head.
- **Push to `main`:** publishes each touched `recipe.yaml` / `package/` from
  its PR's green, reviewed `host-<pkg>-prN` artifact over OIDC. A version
  already on npm is skipped (bump `-N` to rebuild), and a `build.sh`-only
  change does not republish.

```bash
node scripts/list-touched-packages.mjs --base origin/main --head HEAD
jsh scripts/ladder-run.jsh zlib        # slicc path (in-cone)
bash scripts/host-run.sh zlib          # only after flipping builder: host
```

**Exact pins.** Every `@ai-ecoverse/*` dependency in a package's
`package.json` is an exact version (`scripts/check-exact-pins.mjs`,
[versioning](docs/versioning.md#exact-ai-ecoverse-pins)). A pin-only bump is
a [packaging-only repack](docs/ladder-builds.md#packaging-only-repack) of the
published tarball.

**Kernel import floors.** A package whose wasm imports a kernel function that
older kernels lack must set a floor in its own `engines.slicc-kernel`
(slicc-kernel refuses a package's commands when it is older than that range:
[Commands](https://github.com/ai-ecoverse/slicc-kernel#commands)).
[`scripts/kernel-import-floors.json`](scripts/kernel-import-floors.json)
lists each such import with the first kernel that has it; today that is
`slicc.posix_spawn1` at 1.195.29, which wasix-sysroot links into
`posix_spawn`, `posix_spawnp` and `system()` (an older kernel stubs it with
ENOSYS, so the program loads and then fails to spawn). `host-run.sh` runs
`scripts/kernel-import-floor.mjs` on every `package.tgz` it packs, built or
repacked. It reads every wasm file in the tarball (extensionless commands and
`.so` side modules included), and a package that imports a listed pair fails
unless its range admits no kernel below the floor: `>=1.195.29` passes;
`>=1.195.28`, `*` and no field fail. An unreadable import section fails too.
A package the PR doesn't rebuild isn't checked. The next kernel import is one
more line in the JSON.

### Reserve / trust

```bash
npm run reserve   # 0.0.0 stubs (NPM_TOKEN)
npm login && npm run trust   # fledgling → ladder-build.yml (scripts/trust.mjs)
```

### Upstream bumps

[Renovate](docs/renovate.md) opens PRs on recipe versions, and the push to
`main` publishes them like any recipe change. Versions:
[docs/versioning.md](docs/versioning.md).

---

## Packages

Generated from `packages/*/package/package.json` by
`node scripts/readme-table.mjs --write`; the pull request's `recipe-sha` job
fails when it is stale. Current versions are on npm.

<!-- packages:start (generated by scripts/readme-table.mjs --write; do not edit) -->
| npm | recipe | description |
| --- | --- | --- |
| [`@ai-ecoverse/aws-cli`](https://www.npmjs.com/package/@ai-ecoverse/aws-cli) | [recipe](packages/aws-cli) | The AWS Command Line Interface v2: aws, to manage AWS services from slicc. |
| [`@ai-ecoverse/azure-cli`](https://www.npmjs.com/package/@ai-ecoverse/azure-cli) | [recipe](packages/azure-cli) | The Azure CLI: az, to manage Azure resources from slicc. |
| [`@ai-ecoverse/wasm-bash`](https://www.npmjs.com/package/@ai-ecoverse/wasm-bash) | [recipe](packages/bash) | GNU bash 5.3, the shell, with line editing, history, completion and job control. |
| [`@ai-ecoverse/wasm-binutils`](https://www.npmjs.com/package/@ai-ecoverse/wasm-binutils) | [recipe](packages/binutils) | GNU binutils strings, size and readelf, to inspect object files and binaries. |
| [`@ai-ecoverse/wasm-boxedwine`](https://www.npmjs.com/package/@ai-ecoverse/wasm-boxedwine) | [recipe](packages/boxedwine) | Boxedwine 26.1.0 (danoon2/Boxedwine 0fa70a84) as a headless WebAssembly engine with host-exec stdio, which runs 32-bit Windows programs in Wine for slicc-windows. |
| [`@ai-ecoverse/boxedwine-fs`](https://www.npmjs.com/package/@ai-ecoverse/boxedwine-fs) | [recipe](packages/boxedwine-fs) | Boxedwine's Wine 11.0 web filesystem, revision 48 (TinyCore Linux 15 with Wine), the zip wasm-boxedwine boots to run 32-bit Windows programs. |
| [`@ai-ecoverse/wasm-bzip2`](https://www.npmjs.com/package/@ai-ecoverse/wasm-bzip2) | [recipe](packages/bzip2) | bzip2, bunzip2, bzcat and bzip2recover, with libbz2. |
| [`@ai-ecoverse/wasm-cmake`](https://www.npmjs.com/package/@ai-ecoverse/wasm-cmake) | [recipe](packages/cmake) | CMake, the build system generator, to configure and build C and C++ projects. |
| [`@ai-ecoverse/wasm-coreutils`](https://www.npmjs.com/package/@ai-ecoverse/wasm-coreutils) | [recipe](packages/coreutils) | GNU coreutils 9.12: ls, cp, mv, cat, date, sort and the other core commands. |
| [`@ai-ecoverse/wasm-curl`](https://www.npmjs.com/package/@ai-ecoverse/wasm-curl) | [recipe](packages/curl) | curl 8.22, the command-line URL transfer tool, with libcurl. |
| [`@ai-ecoverse/wasm-diffutils`](https://www.npmjs.com/package/@ai-ecoverse/wasm-diffutils) | [recipe](packages/diffutils) | GNU diffutils: diff, cmp, diff3 and sdiff, to compare files. |
| [`@ai-ecoverse/emscripten-cache`](https://www.npmjs.com/package/@ai-ecoverse/emscripten-cache) | [recipe](packages/emscripten-cache) | Prebuilt system libraries for Emscripten 6.0.9, so emcc in slicc can compile without building them first. |
| [`@ai-ecoverse/wasm-file`](https://www.npmjs.com/package/@ai-ecoverse/wasm-file) | [recipe](packages/file) | file, which tells a file's type from its contents, with its magic database. |
| [`@ai-ecoverse/wasm-findutils`](https://www.npmjs.com/package/@ai-ecoverse/wasm-findutils) | [recipe](packages/findutils) | GNU findutils: find, to search for files, and xargs. |
| [`@ai-ecoverse/wasm-freetype`](https://www.npmjs.com/package/@ai-ecoverse/wasm-freetype) | [recipe](packages/freetype) | FreeType font engine (WASM / emscripten, SLICC homescoop ladder) |
| [`@ai-ecoverse/wasm-gawk`](https://www.npmjs.com/package/@ai-ecoverse/wasm-gawk) | [recipe](packages/gawk) | GNU awk 5.4: a pattern scanning and text processing language. |
| [`@ai-ecoverse/gcloud-cli`](https://www.npmjs.com/package/@ai-ecoverse/gcloud-cli) | [recipe](packages/gcloud-cli) | The Google Cloud CLI: gcloud and bq, to manage Google Cloud and query BigQuery from slicc. |
| [`@ai-ecoverse/wasm-git`](https://www.npmjs.com/package/@ai-ecoverse/wasm-git) | [recipe](packages/git) | Git version control: clone, commit, branch, merge, push and pull. |
| [`@ai-ecoverse/wasm-gmake`](https://www.npmjs.com/package/@ai-ecoverse/wasm-gmake) | [recipe](packages/gmake) | GNU make, which builds programs from Makefiles. |
| [`@ai-ecoverse/wasm-graphviz`](https://www.npmjs.com/package/@ai-ecoverse/wasm-graphviz) | [recipe](packages/graphviz) | Graphviz's dot, the graph layout program, with its layouts and core renderers (svg, json, xdot, dot). |
| [`@ai-ecoverse/wasm-grep`](https://www.npmjs.com/package/@ai-ecoverse/wasm-grep) | [recipe](packages/grep) | GNU grep 3.12: search files for lines that match a pattern, with -P (PCRE2). |
| [`@ai-ecoverse/wasm-gzip`](https://www.npmjs.com/package/@ai-ecoverse/wasm-gzip) | [recipe](packages/gzip) | GNU gzip: gzip, gunzip and zcat. |
| [`@ai-ecoverse/wasm-imagemagick`](https://www.npmjs.com/package/@ai-ecoverse/wasm-imagemagick) | [recipe](packages/imagemagick) | Create, convert and edit images from the command line with ImageMagick: magick, convert, identify and mogrify. |
| [`@ai-ecoverse/wasm-imagemagick-heif`](https://www.npmjs.com/package/@ai-ecoverse/wasm-imagemagick-heif) | [recipe](packages/imagemagick-heif) | ImageMagick with HEIC, HEIF and AVIF support, a drop-in for wasm-imagemagick that includes a patent-encumbered HEVC decoder. |
| [`@ai-ecoverse/wasm-imagemagick-relink`](https://www.npmjs.com/package/@ai-ecoverse/wasm-imagemagick-relink) | [recipe](packages/imagemagick-relink) | The objects and libraries to relink ImageMagick against modified libraries; you don't need it to use ImageMagick. |
| [`@ai-ecoverse/wasm-jq`](https://www.npmjs.com/package/@ai-ecoverse/wasm-jq) | [recipe](packages/jq) | jq, a command-line JSON processor. |
| [`@ai-ecoverse/wasm-kido`](https://www.npmjs.com/package/@ai-ecoverse/wasm-kido) | [recipe](packages/kido) | kido-wasm 0.3.1, kido's AArch64 VMM that boots Darwin, as a wasm module built from source |
| [`@ai-ecoverse/kido-darwin`](https://www.npmjs.com/package/@ai-ecoverse/kido-darwin) | [recipe](packages/kido-darwin) | kido's Darwin guest (KidoDarwin 26.5) for kido-wasm: kernel, initrd and a packed 8 GiB disk |
| [`@ai-ecoverse/kido-guest-agent`](https://www.npmjs.com/package/@ai-ecoverse/kido-guest-agent) | [recipe](packages/kido-guest-agent) | slicc-darwin's guest agent and a GSS.framework stub, Mach-O arm64 for kido's Darwin guest. |
| [`@ai-ecoverse/wasm-lcms2`](https://www.npmjs.com/package/@ai-ecoverse/wasm-lcms2) | [recipe](packages/lcms2) | Little CMS 2 color management (WASM / emscripten, SLICC homescoop ladder) |
| [`@ai-ecoverse/wasm-less`](https://www.npmjs.com/package/@ai-ecoverse/wasm-less) | [recipe](packages/less) | less, a pager that shows text one screen at a time. |
| [`@ai-ecoverse/wasm-libheif`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libheif) | [recipe](packages/libheif) | libheif 1.23.7 HEIF/HEIC/AVIF decoder with heif-convert and heif-info for slicc (WASM / emscripten). Optional: contains an HEVC decoder (libde265), and HEVC is patent-encumbered. Static libs and headers included for LGPL relinking. |
| [`@ai-ecoverse/wasm-libiconv`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libiconv) | [recipe](packages/libiconv) | GNU libiconv 1.19 static library for WebAssembly / emscripten (SLICC homescoop) |
| [`@ai-ecoverse/wasm-libjpeg-turbo`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libjpeg-turbo) | [recipe](packages/libjpeg-turbo) | JPEG image encoding and decoding with libjpeg-turbo. |
| [`@ai-ecoverse/wasm-libpng`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libpng) | [recipe](packages/libpng) | libpng PNG library (WASM / emscripten, SLICC homescoop ladder) |
| [`@ai-ecoverse/wasm-libtiff`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libtiff) | [recipe](packages/libtiff) | TIFF library (WASM / emscripten, SLICC homescoop ladder) |
| [`@ai-ecoverse/wasm-libwebp`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libwebp) | [recipe](packages/libwebp) | WebP codec libraries (WASM / emscripten, SLICC homescoop ladder) |
| [`@ai-ecoverse/wasm-libxml2`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libxml2) | [recipe](packages/libxml2) | libxml2 2.15.4 XML parser with GNU libiconv (WASM / emscripten) |
| [`@ai-ecoverse/llvm-emscripten`](https://www.npmjs.com/package/@ai-ecoverse/llvm-emscripten) | [recipe](packages/llvm-emscripten) | LLVM/clang/lld 24 (llvm-project b158b0ae) built with emscripten 6.0.9: the objects, static libraries and link manifest @ai-ecoverse/wasm-clang links (a build input) |
| [`@ai-ecoverse/wasm-mount`](https://www.npmjs.com/package/@ai-ecoverse/wasm-mount) | [recipe](packages/mount) | mount and umount: attach filesystems (tmpfs, hostfs and more) to directories. |
| [`@ai-ecoverse/wasm-nano`](https://www.npmjs.com/package/@ai-ecoverse/wasm-nano) | [recipe](packages/nano) | GNU nano, a small and friendly text editor for the terminal. |
| [`@ai-ecoverse/wasm-ncurses-utils`](https://www.npmjs.com/package/@ai-ecoverse/wasm-ncurses-utils) | [recipe](packages/ncurses-utils) | ncurses clear, tput, tset and reset, with a terminfo database. |
| [`@ai-ecoverse/wasm-openjpeg`](https://www.npmjs.com/package/@ai-ecoverse/wasm-openjpeg) | [recipe](packages/openjpeg) | OpenJPEG JPEG 2000 codec (WASM / emscripten, SLICC homescoop ladder) |
| [`@ai-ecoverse/wasm-patch`](https://www.npmjs.com/package/@ai-ecoverse/wasm-patch) | [recipe](packages/patch) | GNU patch, which applies diffs to files. |
| [`@ai-ecoverse/wasm-picocom`](https://www.npmjs.com/package/@ai-ecoverse/wasm-picocom) | [recipe](packages/picocom) | picocom, a minimal terminal for serial ports such as /dev/ttyUSB0. |
| [`@ai-ecoverse/wasm-pkgconf`](https://www.npmjs.com/package/@ai-ecoverse/wasm-pkgconf) | [recipe](packages/pkgconf) | pkgconf and pkg-config, which give the compiler and linker flags of installed libraries. |
| [`@ai-ecoverse/wasm-poppler`](https://www.npmjs.com/package/@ai-ecoverse/wasm-poppler) | [recipe](packages/poppler) | Poppler's PDF tools: pdftotext, pdftoppm, pdfinfo, pdfimages and more. |
| [`@ai-ecoverse/wasm-procps`](https://www.npmjs.com/package/@ai-ecoverse/wasm-procps) | [recipe](packages/procps) | procps-ng: ps, free, pgrep, pkill, kill, uptime and pidof. |
| [`@ai-ecoverse/py-bcrypt`](https://www.npmjs.com/package/@ai-ecoverse/py-bcrypt) | [recipe](packages/py-bcrypt) | bcrypt, modern password hashing for Python (used by paramiko). |
| [`@ai-ecoverse/py-cffi`](https://www.npmjs.com/package/@ai-ecoverse/py-cffi) | [recipe](packages/py-cffi) | cffi, the C Foreign Function Interface for Python, with its _cffi_backend, for slicc WASIX CPython. |
| [`@ai-ecoverse/py-contourpy`](https://www.npmjs.com/package/@ai-ecoverse/py-contourpy) | [recipe](packages/py-contourpy) | contourpy, contour calculation for Python (used by matplotlib). |
| [`@ai-ecoverse/py-cryptography`](https://www.npmjs.com/package/@ai-ecoverse/py-cryptography) | [recipe](packages/py-cryptography) | cryptography, cryptographic recipes and primitives for Python, with OpenSSL. |
| [`@ai-ecoverse/py-cycler`](https://www.npmjs.com/package/@ai-ecoverse/py-cycler) | [recipe](packages/py-cycler) | cycler for slicc WASIX CPython |
| [`@ai-ecoverse/py-fonttools`](https://www.npmjs.com/package/@ai-ecoverse/py-fonttools) | [recipe](packages/py-fonttools) | fontTools, a library for manipulating fonts in Python. |
| [`@ai-ecoverse/py-kiwisolver`](https://www.npmjs.com/package/@ai-ecoverse/py-kiwisolver) | [recipe](packages/py-kiwisolver) | kiwisolver, a fast constraint solver for Python (used by matplotlib). |
| [`@ai-ecoverse/py-matplotlib`](https://www.npmjs.com/package/@ai-ecoverse/py-matplotlib) | [recipe](packages/py-matplotlib) | Matplotlib, plotting and data visualization for Python. |
| [`@ai-ecoverse/py-numpy`](https://www.npmjs.com/package/@ai-ecoverse/py-numpy) | [recipe](packages/py-numpy) | NumPy, the fundamental package for array computing in Python. |
| [`@ai-ecoverse/py-packaging`](https://www.npmjs.com/package/@ai-ecoverse/py-packaging) | [recipe](packages/py-packaging) | packaging for slicc WASIX CPython |
| [`@ai-ecoverse/py-pandas`](https://www.npmjs.com/package/@ai-ecoverse/py-pandas) | [recipe](packages/py-pandas) | pandas, data analysis and manipulation for Python. |
| [`@ai-ecoverse/py-pillow`](https://www.npmjs.com/package/@ai-ecoverse/py-pillow) | [recipe](packages/py-pillow) | Pillow, the Python imaging library. |
| [`@ai-ecoverse/py-pycparser`](https://www.npmjs.com/package/@ai-ecoverse/py-pycparser) | [recipe](packages/py-pycparser) | pycparser, a C parser in pure Python (the parser cffi's cdef uses), for slicc WASIX CPython. |
| [`@ai-ecoverse/py-pynacl`](https://www.npmjs.com/package/@ai-ecoverse/py-pynacl) | [recipe](packages/py-pynacl) | PyNaCl, Python bindings to libsodium (public-key and secret-key boxes, sealed boxes, signing, password hashing). |
| [`@ai-ecoverse/py-pyopenssl`](https://www.npmjs.com/package/@ai-ecoverse/py-pyopenssl) | [recipe](packages/py-pyopenssl) | pyOpenSSL, Python's OpenSSL wrapper (certificates, keys, TLS contexts), on py-cryptography. |
| [`@ai-ecoverse/py-pyparsing`](https://www.npmjs.com/package/@ai-ecoverse/py-pyparsing) | [recipe](packages/py-pyparsing) | pyparsing for slicc WASIX CPython |
| [`@ai-ecoverse/py-python-dateutil`](https://www.npmjs.com/package/@ai-ecoverse/py-python-dateutil) | [recipe](packages/py-python-dateutil) | python-dateutil for slicc WASIX CPython |
| [`@ai-ecoverse/py-pytz`](https://www.npmjs.com/package/@ai-ecoverse/py-pytz) | [recipe](packages/py-pytz) | pytz for slicc WASIX CPython |
| [`@ai-ecoverse/py-scipy`](https://www.npmjs.com/package/@ai-ecoverse/py-scipy) | [recipe](packages/py-scipy) | SciPy 1.18.1 for slicc WASIX CPython 3.15 (cp315-wasix_wasm32 side modules, static OpenBLAS) |
| [`@ai-ecoverse/py-six`](https://www.npmjs.com/package/@ai-ecoverse/py-six) | [recipe](packages/py-six) | six for slicc WASIX CPython |
| [`@ai-ecoverse/py-tzdata`](https://www.npmjs.com/package/@ai-ecoverse/py-tzdata) | [recipe](packages/py-tzdata) | tzdata for slicc WASIX CPython |
| [`@ai-ecoverse/wasm-qpdf`](https://www.npmjs.com/package/@ai-ecoverse/wasm-qpdf) | [recipe](packages/qpdf) | qpdf 12.4: inspect, merge, split, rotate, encrypt, decrypt and linearize PDF files. |
| [`@ai-ecoverse/wasm-rsync`](https://www.npmjs.com/package/@ai-ecoverse/wasm-rsync) | [recipe](packages/rsync) | rsync 3.5.2, for fast incremental file copies. |
| [`@ai-ecoverse/wasm-screen`](https://www.npmjs.com/package/@ai-ecoverse/wasm-screen) | [recipe](packages/screen) | GNU screen, a terminal multiplexer: detach and reattach sessions with several windows. |
| [`@ai-ecoverse/wasm-sed`](https://www.npmjs.com/package/@ai-ecoverse/wasm-sed) | [recipe](packages/sed) | GNU sed, a stream editor that filters and transforms text. |
| [`@ai-ecoverse/slicc-alpine`](https://www.npmjs.com/package/@ai-ecoverse/slicc-alpine) | [recipe](packages/slicc-alpine) | The Alpine Linux 3.24.4 root image (aarch64, musl) for slicc-linux, unkernel 0.2.0-261128-df6d726's alpine.erofs. |
| [`@ai-ecoverse/slicc-box64`](https://www.npmjs.com/package/@ai-ecoverse/slicc-box64) | [recipe](packages/slicc-box64) | box64 0.3.4 from Debian 13 with its x86-64 libraries, as an erofs layer for slicc-linux's Debian box: run x86-64 Linux programs. |
| [`@ai-ecoverse/slicc-debian`](https://www.npmjs.com/package/@ai-ecoverse/slicc-debian) | [recipe](packages/slicc-debian) | The Debian 13.7 root image (aarch64, glibc) for slicc-linux, unkernel 0.2.0-261128-df6d726's debian.erofs. |
| [`@ai-ecoverse/wasm-sqlite3`](https://www.npmjs.com/package/@ai-ecoverse/wasm-sqlite3) | [recipe](packages/sqlite3) | The sqlite3 command-line shell for SQLite databases. |
| [`@ai-ecoverse/wasm-tar`](https://www.npmjs.com/package/@ai-ecoverse/wasm-tar) | [recipe](packages/tar) | GNU tar, which creates and extracts archives, with -z, -j and -J compression. |
| [`@ai-ecoverse/wasm-tls-engine`](https://www.npmjs.com/package/@ai-ecoverse/wasm-tls-engine) | [recipe](packages/tls-engine) | Secure (TLS) network connections for slicc. |
| [`@ai-ecoverse/wasm-tree`](https://www.npmjs.com/package/@ai-ecoverse/wasm-tree) | [recipe](packages/tree) | tree: list the contents of directories as a tree. |
| [`@ai-ecoverse/tzdata`](https://www.npmjs.com/package/@ai-ecoverse/tzdata) | [recipe](packages/tzdata) | The IANA time zone database 2026f as compiled zone files, so TZ=Europe/Berlin works in python, perl and ruby. |
| [`@ai-ecoverse/wasm-unkernel`](https://www.npmjs.com/package/@ai-ecoverse/wasm-unkernel) | [recipe](packages/unkernel) | unkernel 0.2.0-261128-df6d726, Linux on WebAssembly: the kernel and its JavaScript SDK, for slicc-linux. |
| [`@ai-ecoverse/unkernel-pam-slicc`](https://www.npmjs.com/package/@ai-ecoverse/unkernel-pam-slicc) | [recipe](packages/unkernel-pam-slicc) | pam_slicc.so: sudo and su in an unkernel aarch64 guest ask SLICC's browser UI for approval over vsock |
| [`@ai-ecoverse/wasm-util-linux`](https://www.npmjs.com/package/@ai-ecoverse/wasm-util-linux) | [recipe](packages/util-linux) | util-linux text tools (rev, column, hexdump, colrm, look, getopt) and flock. |
| [`@ai-ecoverse/wasi-bat`](https://www.npmjs.com/package/@ai-ecoverse/wasi-bat) | [recipe](packages/wasi-bat) | bat, a cat clone with syntax highlighting and line numbers, for SLICC. |
| [`@ai-ecoverse/wasi-biome`](https://www.npmjs.com/package/@ai-ecoverse/wasi-biome) | [recipe](packages/wasi-biome) | Biome, the formatter and linter for JavaScript, TypeScript, JSON and CSS, for SLICC. |
| [`@ai-ecoverse/wasi-buf`](https://www.npmjs.com/package/@ai-ecoverse/wasi-buf) | [recipe](packages/wasi-buf) | buf 1.73 (Protocol Buffers CLI) for slicc WASI preview1 (command buf); buf.wasm built by homescoop from buf v1.73.0 with documented patches |
| [`@ai-ecoverse/wasi-cargo`](https://www.npmjs.com/package/@ai-ecoverse/wasi-cargo) | [recipe](packages/wasi-cargo) | Cargo, the Rust package manager and build tool, for SLICC. |
| [`@ai-ecoverse/wasi-dig`](https://www.npmjs.com/package/@ai-ecoverse/wasi-dig) | [recipe](packages/wasi-dig) | dig for slicc WASI: DNS over HTTPS through the realm proxy and DNS over TCP, with dig-style output |
| [`@ai-ecoverse/wasi-esbuild`](https://www.npmjs.com/package/@ai-ecoverse/wasi-esbuild) | [recipe](packages/wasi-esbuild) | esbuild 0.28 for slicc WASI preview1 (command esbuild); esbuild.wasm built by homescoop from esbuild v0.28.2 with GOOS=wasip1 |
| [`@ai-ecoverse/wasi-eza`](https://www.npmjs.com/package/@ai-ecoverse/wasi-eza) | [recipe](packages/wasi-eza) | eza, a modern replacement for ls, to list files with colours, icons, trees and long views in SLICC. |
| [`@ai-ecoverse/wasi-fastly`](https://www.npmjs.com/package/@ai-ecoverse/wasi-fastly) | [recipe](packages/wasi-fastly) | The Fastly CLI 17.2.0 (fastly) for slicc: manage Fastly services, domains, TLS, stores and stats through slicc's network. |
| [`@ai-ecoverse/wasi-fnox`](https://www.npmjs.com/package/@ai-ecoverse/wasi-fnox) | [recipe](packages/wasi-fnox) | fnox, a secrets manager that keeps values in SLICC's sealed store and hands commands placeholders. |
| [`@ai-ecoverse/wasi-gh`](https://www.npmjs.com/package/@ai-ecoverse/wasi-gh) | [recipe](packages/wasi-gh) | gh 2.102.0 (GitHub CLI) for slicc WASI preview1 (command gh); gh.wasm built by homescoop from gh v2.102.0 with documented patches |
| [`@ai-ecoverse/wasi-html-to-markdown`](https://www.npmjs.com/package/@ai-ecoverse/wasi-html-to-markdown) | [recipe](packages/wasi-html-to-markdown) | Convert HTML to Markdown in SLICC. |
| [`@ai-ecoverse/wasi-impeccable`](https://www.npmjs.com/package/@ai-ecoverse/wasi-impeccable) | [recipe](packages/wasi-impeccable) | The Impeccable design engine for SLICC, to check web pages for design problems and run Impeccable's skill commands. |
| [`@ai-ecoverse/wasi-llvm`](https://www.npmjs.com/package/@ai-ecoverse/wasi-llvm) | [recipe](packages/wasi-llvm) | LLVM 21.1.8, clang and lld as static libraries for a wasm32-wasip1-threads host, with a python3 llvm-config; a build input for the LLVM-enabled wasi-rustc and wasi-zig |
| [`@ai-ecoverse/wasi-newrelic`](https://www.npmjs.com/package/@ai-ecoverse/wasi-newrelic) | [recipe](packages/wasi-newrelic) | The New Relic CLI 0.117.4 (newrelic) for slicc: NerdGraph, NRQL, entities, APM, synthetics and profiles through slicc's network. |
| [`@ai-ecoverse/wasi-ntfy`](https://www.npmjs.com/package/@ai-ecoverse/wasi-ntfy) | [recipe](packages/wasi-ntfy) | ntfy 2.32.0 client (ntfy pub, ntfy sub) for slicc WASI preview1 (command ntfy); ntfy.wasm built by homescoop from ntfy v2.32.0 with documented patches |
| [`@ai-ecoverse/wasi-okf`](https://www.npmjs.com/package/@ai-ecoverse/wasi-okf) | [recipe](packages/wasi-okf) | Create, validate, lint, index, search and graph Open Knowledge Format (OKF) bundles in SLICC. |
| [`@ai-ecoverse/wasi-pnpm`](https://www.npmjs.com/package/@ai-ecoverse/wasi-pnpm) | [recipe](packages/wasi-pnpm) | The pnpm package manager for SLICC, with npm, npx and i commands, to install and run JavaScript packages. |
| [`@ai-ecoverse/wasi-protoc-gen-connect-go`](https://www.npmjs.com/package/@ai-ecoverse/wasi-protoc-gen-connect-go) | [recipe](packages/wasi-protoc-gen-connect-go) | protoc-gen-connect-go 1.21.0 (the Connect code generator for Go) for slicc WASI preview1 (command protoc-gen-connect-go); a local plugin for @ai-ecoverse/wasi-buf in slicc-kernel |
| [`@ai-ecoverse/wasi-protoc-gen-go`](https://www.npmjs.com/package/@ai-ecoverse/wasi-protoc-gen-go) | [recipe](packages/wasi-protoc-gen-go) | protoc-gen-go 1.36 (Go protobuf plugin) for slicc WASI preview1 (command protoc-gen-go); a local plugin for @ai-ecoverse/wasi-buf in slicc-kernel |
| [`@ai-ecoverse/wasi-protoc-gen-go-grpc`](https://www.npmjs.com/package/@ai-ecoverse/wasi-protoc-gen-go-grpc) | [recipe](packages/wasi-protoc-gen-go-grpc) | protoc-gen-go-grpc 1.6.2 (the gRPC code generator for Go) for slicc WASI preview1 (command protoc-gen-go-grpc); a local plugin for @ai-ecoverse/wasi-buf in slicc-kernel |
| [`@ai-ecoverse/wasi-quickjs`](https://www.npmjs.com/package/@ai-ecoverse/wasi-quickjs) | [recipe](packages/wasi-quickjs) | QuickJS-NG, a small JavaScript interpreter (qjs). |
| [`@ai-ecoverse/wasi-ripgrep`](https://www.npmjs.com/package/@ai-ecoverse/wasi-ripgrep) | [recipe](packages/wasi-ripgrep) | ripgrep (rg), fast recursive search of files by regex, for SLICC. |
| [`@ai-ecoverse/wasi-rustc`](https://www.npmjs.com/package/@ai-ecoverse/wasi-rustc) | [recipe](packages/wasi-rustc) | The Rust compiler, to build Rust programs in SLICC. |
| [`@ai-ecoverse/wasi-rustc-names`](https://www.npmjs.com/package/@ai-ecoverse/wasi-rustc-names) | [recipe](packages/wasi-rustc-names) | Function names for the Rust compiler's wasm, so SLICC can name the frames of a rustc crash. |
| [`@ai-ecoverse/wasi-tsrs`](https://www.npmjs.com/package/@ai-ecoverse/wasi-tsrs) | [recipe](packages/wasi-tsrs) | tsrs, the Rust port of the TypeScript compiler, to type-check and build TypeScript in SLICC. |
| [`@ai-ecoverse/wasi-typescript`](https://www.npmjs.com/package/@ai-ecoverse/wasi-typescript) | [recipe](packages/wasi-typescript) | TypeScript 7 (the native tsc) for slicc WASI preview1 (command tsc); tsc.wasm built by homescoop from microsoft/typescript-go typescript/v7.0.2 with GOOS=wasip1 |
| [`@ai-ecoverse/wasi-uv`](https://www.npmjs.com/package/@ai-ecoverse/wasi-uv) | [recipe](packages/wasi-uv) | Astral's uv for SLICC, with uvx, to manage Python environments and packages. |
| [`@ai-ecoverse/wasi-yq`](https://www.npmjs.com/package/@ai-ecoverse/wasi-yq) | [recipe](packages/wasi-yq) | Query and edit YAML, JSON, TOML and XML in SLICC. |
| [`@ai-ecoverse/wasi-zig`](https://www.npmjs.com/package/@ai-ecoverse/wasi-zig) | [recipe](packages/wasi-zig) | The Zig compiler with LLVM, to build Zig, C and C++ programs in SLICC. |
| [`@ai-ecoverse/wasi-zig-libc-src`](https://www.npmjs.com/package/@ai-ecoverse/wasi-zig-libc-src) | [recipe](packages/wasi-zig-libc-src) | wasi-libc's C sources for @ai-ecoverse/wasi-zig: zig cc for wasm32-wasi CPUs and modes beyond the prebuilt baseline |
| [`@ai-ecoverse/wasix-autoconf`](https://www.npmjs.com/package/@ai-ecoverse/wasix-autoconf) | [recipe](packages/wasix-autoconf) | GNU Autoconf, which writes the configure scripts that build software. |
| [`@ai-ecoverse/wasix-automake`](https://www.npmjs.com/package/@ai-ecoverse/wasix-automake) | [recipe](packages/wasix-automake) | GNU Automake, which writes the Makefile.in templates that build software. |
| [`@ai-ecoverse/wasix-bind`](https://www.npmjs.com/package/@ai-ecoverse/wasix-bind) | [recipe](packages/wasix-bind) | BIND 9.20 dig, host and nslookup: DNS lookup tools. |
| [`@ai-ecoverse/wasix-f2c`](https://www.npmjs.com/package/@ai-ecoverse/wasix-f2c) | [recipe](packages/wasix-f2c) | Fortran 77 for slicc WASIX via f2c: static PIC libf2c.a (CLAPACK 3.2.1, Pyodide's patches), f2c.h, the f2c source with bin/build-f2c.sh, and bin/gfortran (gfortran -> f2c -> wasixcc) |
| [`@ai-ecoverse/wasix-gnupg`](https://www.npmjs.com/package/@ai-ecoverse/wasix-gnupg) | [recipe](packages/wasix-gnupg) | GnuPG 2.4: OpenPGP encryption and signing with gpg, gpgv and gpg-agent. |
| [`@ai-ecoverse/wasix-libsodium`](https://www.npmjs.com/package/@ai-ecoverse/wasix-libsodium) | [recipe](packages/wasix-libsodium) | libsodium 1.0.22 for slicc WASIX: static (lib/) and PIC (lib-pic/) libsodium.a, headers, pkg-config |
| [`@ai-ecoverse/wasix-m4`](https://www.npmjs.com/package/@ai-ecoverse/wasix-m4) | [recipe](packages/wasix-m4) | GNU m4, the macro processor autoconf runs. |
| [`@ai-ecoverse/wasix-openblas`](https://www.npmjs.com/package/@ai-ecoverse/wasix-openblas) | [recipe](packages/wasix-openblas) | OpenBLAS 0.3.34 for slicc WASIX: static PIC libopenblas.a (BLAS, CBLAS, C netlib LAPACK; f2c int ABI, single-threaded), headers, pkg-config |
| [`@ai-ecoverse/wasix-openssh`](https://www.npmjs.com/package/@ai-ecoverse/wasix-openssh) | [recipe](packages/wasix-openssh) | OpenSSH 10.6p1: the ssh, scp and sftp clients, with ssh-keygen and ssh-add. |
| [`@ai-ecoverse/wasix-openssl`](https://www.npmjs.com/package/@ai-ecoverse/wasix-openssl) | [recipe](packages/wasix-openssl) | OpenSSL 3.5.10 for slicc WASIX: static (lib/) and PIC (lib-pic/) libcrypto.a and libssl.a, headers, pkg-config |
| [`@ai-ecoverse/wasix-openssl-cli`](https://www.npmjs.com/package/@ai-ecoverse/wasix-openssl-cli) | [recipe](packages/wasix-openssl-cli) | OpenSSL 3.5.10's openssl command: inspect and make certificates and keys, and talk TLS with s_client and s_server. |
| [`@ai-ecoverse/wasix-perl`](https://www.npmjs.com/package/@ai-ecoverse/wasix-perl) | [recipe](packages/wasix-perl) | The Perl 5.42 programming language, with prove, perldoc, pod2man and cpan. |
| [`@ai-ecoverse/wasix-php`](https://www.npmjs.com/package/@ai-ecoverse/wasix-php) | [recipe](packages/wasix-php) | The PHP 8.5 programming language, with its built-in web server, SQLite, XML, OpenSSL and Phar. |
| [`@ai-ecoverse/wasix-python`](https://www.npmjs.com/package/@ai-ecoverse/wasix-python) | [recipe](packages/wasix-python) | The Python 3.15 programming language, with pip. |
| [`@ai-ecoverse/wasix-ruby`](https://www.npmjs.com/package/@ai-ecoverse/wasix-ruby) | [recipe](packages/wasix-ruby) | The Ruby 3.4 programming language, with gem, Bundler, rake, irb, the rdbg debugger and Ruby's other tools. |
| [`@ai-ecoverse/wasix-sysroot`](https://www.npmjs.com/package/@ai-ecoverse/wasix-sysroot) | [recipe](packages/wasix-sysroot) | C and C++ system libraries for building WASIX programs that run on slicc. |
| [`@ai-ecoverse/wasix-websocat`](https://www.npmjs.com/package/@ai-ecoverse/wasix-websocat) | [recipe](packages/wasix-websocat) | websocat, a WebSocket client and server like netcat for ws:// URLs, for SLICC. |
| [`@ai-ecoverse/wasix-zlib`](https://www.npmjs.com/package/@ai-ecoverse/wasix-zlib) | [recipe](packages/wasix-zlib) | zlib 1.4 for slicc WASIX: static (lib/) and PIC (lib-pic/) libz.a, headers, pkg-config |
| [`@ai-ecoverse/wasm-binaryen`](https://www.npmjs.com/package/@ai-ecoverse/wasm-binaryen) | [recipe](packages/wasm-binaryen) | Binaryen's wasm-opt and other WebAssembly tools, which Emscripten uses to optimize and finish its output. |
| [`@ai-ecoverse/wasm-clang`](https://www.npmjs.com/package/@ai-ecoverse/wasm-clang) | [recipe](packages/wasm-clang) | The Clang and LLD 24 compilers, to build C and C++ programs in slicc. |
| [`@ai-ecoverse/wasm-emscripten`](https://www.npmjs.com/package/@ai-ecoverse/wasm-emscripten) | [recipe](packages/wasm-emscripten) | Emscripten 6.0.9, the C and C++ to WebAssembly compiler (emcc), run on wasix-python. |
| [`@ai-ecoverse/wasm-go`](https://www.npmjs.com/package/@ai-ecoverse/wasm-go) | [recipe](packages/wasm-go) | The Go 1.27 compiler, linker and assembler, with a go command (build, run, mod download) that drives them in slicc-kernel. |
| [`@ai-ecoverse/wasm-go-std-linux-amd64`](https://www.npmjs.com/package/@ai-ecoverse/wasm-go-std-linux-amd64) | [recipe](packages/wasm-go-std-linux-amd64) | The Go 1.27 standard library, prebuilt for cross-compiling Go programs to Linux on x86-64. |
| [`@ai-ecoverse/wasm-go-std-wasip1`](https://www.npmjs.com/package/@ai-ecoverse/wasm-go-std-wasip1) | [recipe](packages/wasm-go-std-wasip1) | The Go 1.27 standard library, prebuilt for building Go programs in slicc. |
| [`@ai-ecoverse/wasm-webrtc-audio-processing`](https://www.npmjs.com/package/@ai-ecoverse/wasm-webrtc-audio-processing) | [recipe](packages/webrtc-audio-processing) | WebRTC AEC3 echo cancellation from webrtc-audio-processing 2.1, compiled to wasm, with a synchronous JS wrapper for AudioWorklet and Node |
| [`@ai-ecoverse/wasm-which`](https://www.npmjs.com/package/@ai-ecoverse/wasm-which) | [recipe](packages/which) | GNU which, which shows the full path of a command. |
| [`@ai-ecoverse/wine64-fs`](https://www.npmjs.com/package/@ai-ecoverse/wine64-fs) | [recipe](packages/wine64-fs) | Wine 10.0 for x86-64 (Kron4ek's amd64 wow64 build), as an erofs layer that slicc-windows runs with box64 in slicc-linux's Debian box. |
| [`@ai-ecoverse/wasm-xxd`](https://www.npmjs.com/package/@ai-ecoverse/wasm-xxd) | [recipe](packages/xxd) | xxd, which makes a hex dump of a file or turns one back into binary. |
| [`@ai-ecoverse/wasm-xz`](https://www.npmjs.com/package/@ai-ecoverse/wasm-xz) | [recipe](packages/xz) | XZ and LZMA compression tools, with xzgrep, xzdiff and xzless. |
| [`@ai-ecoverse/wasm-zip`](https://www.npmjs.com/package/@ai-ecoverse/wasm-zip) | [recipe](packages/zip) | zip, unzip and zipinfo (Info-ZIP), to make, list, test and extract .zip archives. |
| [`@ai-ecoverse/wasm-zlib`](https://www.npmjs.com/package/@ai-ecoverse/wasm-zlib) | [recipe](packages/zlib) | zlib 1.4 static library for WebAssembly / emscripten (SLICC homescoop ladder) |

Retired (`builder: retired`; no longer built or published):

| npm | recipe | description |
| --- | --- | --- |
| [`@ai-ecoverse/wasix-uv-shim`](https://www.npmjs.com/package/@ai-ecoverse/wasix-uv-shim) | [recipe](packages/uv-shim) | uv venv / pip / run / add / sync for slicc: a shim over wasix-python's venv and pip, not Astral's uv |
| [`@ai-ecoverse/wasi-hf`](https://www.npmjs.com/package/@ai-ecoverse/wasi-hf) | [recipe](packages/wasi-hf) | hf download and hf auth for slicc WASI: Hugging Face Hub downloads with Range resume and sha256 checks (not huggingface_hub's CLI) |
<!-- packages:end -->

Magick.Native packaging (`wasm-magick-native`) is retired — use
`@imagemagick/magick-wasm` or `@ai-ecoverse/wasm-imagemagick`.

## License

Apache-2.0 (recipes and tooling). Upstream libraries keep their own licenses.
