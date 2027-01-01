# homescoop

![The SLICC ice cream puppet licks a scoop labelled curl, next to cones labelled bash and git, under a homescoop sign](hero-banner.jpg)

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
pnpm remove -g @ai-ecoverse/wasm-jq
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
| `js-*` | slicc-kernel JS programs (`"abi": "js"`): an upstream npm engine with its wrapper bundled by esbuild | vpod, v86 |

A few others are data or images for SLICC's neighbours, such as the
`slicc-alpine` and `slicc-debian` root images for
[slicc-linux](https://github.com/ai-ecoverse/slicc-linux).

## What you can rely on

- **Pinned sources.** A recipe builds an exact upstream release, checked
  against the sha256 in its `recipe.yaml`, or code kept in this repo. A
  download that doesn't match fails the build.
- **Reviewed, tested builds.** A package is published only from the artifact
  of its pull request's green CI run. That run built it, ran its tests in a
  real browser on slicc-kernel, and passed review. npm gets it through
  trusted publishing (OIDC), with provenance, and no tokens are involved.
- **Exact dependencies.** A package pins the other `@ai-ecoverse` packages it
  needs to exact versions, so an install today gets the same bytes as
  tomorrow.
- **Kernel compatibility.** A package that needs a newer slicc-kernel says
  so in `engines.slicc-kernel`. An older kernel refuses to run its commands
  and names the version it needs, so they don't half-work.
- **Licenses.** Recipes and tooling are Apache-2.0. Each package keeps its
  upstream license and ships it in the tarball. Builds with
  patent-encumbered codecs, such as the HEVC decoder in
  `wasm-imagemagick-heif`, are separate packages you opt into.

## Develop

A recipe is a directory under `packages/`: a `recipe.yaml` that pins the
upstream version and its sha256, a `build.sh`, the npm package root in
`package/`, and the browser tests in `cert/`.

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

Build one on a laptop or runner, with Node 26 or later:

```bash
bash scripts/host-run.sh zlib     # build and pack packages/zlib
npm test                          # the tooling's tests in scripts/test
```

Open a pull request and CI does the rest. It builds only the recipes you
touched, twice each to check that the build is reproducible. It runs each
package's `cert/` specs in a browser on slicc-kernel, then lint, tests and
the AI review. `ci` is the one required check, and merging publishes. Renovate
opens the upstream version bumps. CI runs on
[slicc-shared-web's pipeline](https://github.com/ai-ecoverse/slicc-shared-web#pipeline).
Maintainer notes:

- [docs/ladder-builds.md](docs/ladder-builds.md): recipe shape, the build
  helpers, [download timeouts](docs/ladder-builds.md#download-timeouts), CI, repacks and dist-tags.
- [docs/ci-cert.md](docs/ci-cert.md): how to write a package's `cert/` specs.
- [docs/versioning.md](docs/versioning.md): how package versions are formed, and how to [deprecate old ones](docs/versioning.md#deprecating-old-versions) (a dry run unless you pass `--yes`).
- [docs/renovate.md](docs/renovate.md) and [docs/OIDC.md](docs/OIDC.md):
  upstream bumps and trusted publishing.
- [shims/slicc/README.md](shims/slicc/README.md): the libc shims for spawn,
  signals and job control.

## Release notes

- [Python 3.15 for slicc](docs/release-notes/python-3.15.md): wasix-python moves to CPython 3.15, along with pandas 3 and Pillow 13, and what changes for your code.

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
| [`@ai-ecoverse/wasm-boxedwine`](https://www.npmjs.com/package/@ai-ecoverse/wasm-boxedwine) | [recipe](packages/boxedwine) | Boxedwine 26.1.1 (danoon2/Boxedwine 41560d5d) as a headless WebAssembly engine with host-exec stdio, which runs 32-bit Windows programs in Wine for slicc-windows. |
| [`@ai-ecoverse/boxedwine-fs`](https://www.npmjs.com/package/@ai-ecoverse/boxedwine-fs) | [recipe](packages/boxedwine-fs) | Boxedwine's Wine 11.0 web filesystem, revision 48 (TinyCore Linux 15 with Wine), the zip wasm-boxedwine boots to run 32-bit Windows programs. |
| [`@ai-ecoverse/wasm-bzip2`](https://www.npmjs.com/package/@ai-ecoverse/wasm-bzip2) | [recipe](packages/bzip2) | bzip2, bunzip2, bzcat and bzip2recover, with libbz2. |
| [`@ai-ecoverse/wasm-cmake`](https://www.npmjs.com/package/@ai-ecoverse/wasm-cmake) | [recipe](packages/cmake) | CMake, the build system generator, to configure and build C and C++ projects. |
| [`@ai-ecoverse/wasm-coreutils`](https://www.npmjs.com/package/@ai-ecoverse/wasm-coreutils) | [recipe](packages/coreutils) | GNU coreutils 9.13: ls, cp, mv, cat, date, sort and the other core commands. |
| [`@ai-ecoverse/wasm-curl`](https://www.npmjs.com/package/@ai-ecoverse/wasm-curl) | [recipe](packages/curl) | curl 8.24, the command-line URL transfer tool, with libcurl. |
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
| [`@ai-ecoverse/js-v86`](https://www.npmjs.com/package/@ai-ecoverse/js-v86) | [recipe](packages/js-v86) | v86, x86 virtual machines in the browser: boot Linux, DOS and other 32-bit systems, type into them and read their screen. |
| [`@ai-ecoverse/js-vpod`](https://www.npmjs.com/package/@ai-ecoverse/js-vpod) | [recipe](packages/js-vpod) | vpod, a Linux sandbox: an Alpine Linux guest that runs in the browser, with sessions that keep their files between commands. |
| [`@ai-ecoverse/wasm-kido`](https://www.npmjs.com/package/@ai-ecoverse/wasm-kido) | [recipe](packages/kido) | kido-wasm 0.11.0, kido's AArch64 VMM that boots Darwin, as a wasm module built from source |
| [`@ai-ecoverse/kido-darwin`](https://www.npmjs.com/package/@ai-ecoverse/kido-darwin) | [recipe](packages/kido-darwin) | kido's Darwin guest (KidoDarwin 26.5) for kido-wasm: kernel, initrd and a packed 8 GiB disk |
| [`@ai-ecoverse/kido-guest-agent`](https://www.npmjs.com/package/@ai-ecoverse/kido-guest-agent) | [recipe](packages/kido-guest-agent) | slicc-darwin's guest agent and a GSS.framework stub, Mach-O arm64 for kido's Darwin guest. |
| [`@ai-ecoverse/wasm-lcms2`](https://www.npmjs.com/package/@ai-ecoverse/wasm-lcms2) | [recipe](packages/lcms2) | Little CMS 2 color management (WASM / emscripten, SLICC homescoop ladder) |
| [`@ai-ecoverse/wasm-less`](https://www.npmjs.com/package/@ai-ecoverse/wasm-less) | [recipe](packages/less) | less, a pager that shows text one screen at a time. |
| [`@ai-ecoverse/wasm-libheif`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libheif) | [recipe](packages/libheif) | libheif 1.23.7 HEIF/HEIC/AVIF decoder with heif-convert and heif-info for slicc (WASM / emscripten). Optional: contains an HEVC decoder (libde265), and HEVC is patent-encumbered. Static libs and headers included for LGPL relinking. |
| [`@ai-ecoverse/wasm-libiconv`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libiconv) | [recipe](packages/libiconv) | GNU libiconv 1.19.1 static library for WebAssembly / emscripten (SLICC homescoop) |
| [`@ai-ecoverse/wasm-libjpeg-turbo`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libjpeg-turbo) | [recipe](packages/libjpeg-turbo) | JPEG image encoding and decoding with libjpeg-turbo. |
| [`@ai-ecoverse/wasm-libpng`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libpng) | [recipe](packages/libpng) | PNG image encoding and decoding with libpng. |
| [`@ai-ecoverse/wasm-libtiff`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libtiff) | [recipe](packages/libtiff) | TIFF image encoding and decoding with libtiff. |
| [`@ai-ecoverse/wasm-libwebp`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libwebp) | [recipe](packages/libwebp) | WebP codec libraries (WASM / emscripten, SLICC homescoop ladder) |
| [`@ai-ecoverse/wasm-libxml2`](https://www.npmjs.com/package/@ai-ecoverse/wasm-libxml2) | [recipe](packages/libxml2) | libxml2 2.15.4 XML parser with GNU libiconv (WASM / emscripten) |
| [`@ai-ecoverse/llvm-emscripten`](https://www.npmjs.com/package/@ai-ecoverse/llvm-emscripten) | [recipe](packages/llvm-emscripten) | LLVM/clang/lld 24 (llvm-project b158b0ae) built with emscripten 6.0.9: the objects, static libraries and link manifest @ai-ecoverse/wasm-clang links (a build input) |
| [`@ai-ecoverse/wasm-mount`](https://www.npmjs.com/package/@ai-ecoverse/wasm-mount) | [recipe](packages/mount) | mount and umount: attach filesystems (tmpfs, hostfs and more) to directories. |
| [`@ai-ecoverse/wasm-nano`](https://www.npmjs.com/package/@ai-ecoverse/wasm-nano) | [recipe](packages/nano) | GNU nano, a small and friendly text editor for the terminal. |
| [`@ai-ecoverse/wasm-ncurses-utils`](https://www.npmjs.com/package/@ai-ecoverse/wasm-ncurses-utils) | [recipe](packages/ncurses-utils) | ncurses clear, tput, tset and reset, with a terminfo database. |
| [`@ai-ecoverse/wasm-openjpeg`](https://www.npmjs.com/package/@ai-ecoverse/wasm-openjpeg) | [recipe](packages/openjpeg) | JPEG 2000 image encoding and decoding with OpenJPEG. |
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
| [`@ai-ecoverse/py-packaging`](https://www.npmjs.com/package/@ai-ecoverse/py-packaging) | [recipe](packages/py-packaging) | packaging, for Python version numbers, specifiers and requirements. |
| [`@ai-ecoverse/py-pandas`](https://www.npmjs.com/package/@ai-ecoverse/py-pandas) | [recipe](packages/py-pandas) | pandas, data analysis and manipulation for Python. |
| [`@ai-ecoverse/py-pillow`](https://www.npmjs.com/package/@ai-ecoverse/py-pillow) | [recipe](packages/py-pillow) | Pillow, the Python imaging library. |
| [`@ai-ecoverse/py-pycparser`](https://www.npmjs.com/package/@ai-ecoverse/py-pycparser) | [recipe](packages/py-pycparser) | pycparser, a C parser in pure Python (the parser cffi's cdef uses), for slicc WASIX CPython. |
| [`@ai-ecoverse/py-pynacl`](https://www.npmjs.com/package/@ai-ecoverse/py-pynacl) | [recipe](packages/py-pynacl) | PyNaCl, Python bindings to libsodium (public-key and secret-key boxes, sealed boxes, signing, password hashing). |
| [`@ai-ecoverse/py-pyopenssl`](https://www.npmjs.com/package/@ai-ecoverse/py-pyopenssl) | [recipe](packages/py-pyopenssl) | pyOpenSSL, Python's OpenSSL wrapper (certificates, keys, TLS contexts), on py-cryptography. |
| [`@ai-ecoverse/py-pyparsing`](https://www.npmjs.com/package/@ai-ecoverse/py-pyparsing) | [recipe](packages/py-pyparsing) | pyparsing, a library for writing parsers in Python. |
| [`@ai-ecoverse/py-python-dateutil`](https://www.npmjs.com/package/@ai-ecoverse/py-python-dateutil) | [recipe](packages/py-python-dateutil) | python-dateutil for slicc WASIX CPython |
| [`@ai-ecoverse/py-pytz`](https://www.npmjs.com/package/@ai-ecoverse/py-pytz) | [recipe](packages/py-pytz) | pytz, the IANA time zone database for Python. |
| [`@ai-ecoverse/py-scipy`](https://www.npmjs.com/package/@ai-ecoverse/py-scipy) | [recipe](packages/py-scipy) | SciPy, algorithms for scientific computing in Python. |
| [`@ai-ecoverse/py-six`](https://www.npmjs.com/package/@ai-ecoverse/py-six) | [recipe](packages/py-six) | six for slicc WASIX CPython |
| [`@ai-ecoverse/py-tzdata`](https://www.npmjs.com/package/@ai-ecoverse/py-tzdata) | [recipe](packages/py-tzdata) | tzdata, the IANA time zone data that Python's zoneinfo reads. |
| [`@ai-ecoverse/wasm-qpdf`](https://www.npmjs.com/package/@ai-ecoverse/wasm-qpdf) | [recipe](packages/qpdf) | qpdf 12.4: inspect, merge, split, rotate, encrypt, decrypt and linearize PDF files. |
| [`@ai-ecoverse/wasm-rsync`](https://www.npmjs.com/package/@ai-ecoverse/wasm-rsync) | [recipe](packages/rsync) | rsync 3.5.3, for fast incremental file copies. |
| [`@ai-ecoverse/wasm-screen`](https://www.npmjs.com/package/@ai-ecoverse/wasm-screen) | [recipe](packages/screen) | GNU screen, a terminal multiplexer: detach and reattach sessions with several windows. |
| [`@ai-ecoverse/wasm-sed`](https://www.npmjs.com/package/@ai-ecoverse/wasm-sed) | [recipe](packages/sed) | GNU sed, a stream editor that filters and transforms text. |
| [`@ai-ecoverse/slicc-alpine`](https://www.npmjs.com/package/@ai-ecoverse/slicc-alpine) | [recipe](packages/slicc-alpine) | The Alpine Linux 3.24.4 root image (aarch64, musl) for slicc-linux, unkernel 0.3.0-261211-8c60aa6's alpine.erofs with Alpine Linux's updates of 24 December 2026. |
| [`@ai-ecoverse/slicc-box64`](https://www.npmjs.com/package/@ai-ecoverse/slicc-box64) | [recipe](packages/slicc-box64) | box64 0.3.4 from Debian 13 with its x86-64 libraries, as an erofs layer for slicc-linux's Debian box: run x86-64 Linux programs. |
| [`@ai-ecoverse/slicc-debian`](https://www.npmjs.com/package/@ai-ecoverse/slicc-debian) | [recipe](packages/slicc-debian) | The Debian 13.8 root image (aarch64, glibc) for slicc-linux, unkernel 0.3.0-261211-8c60aa6's debian.erofs with Debian's updates of 24 December 2026. |
| [`@ai-ecoverse/wasm-sqlite3`](https://www.npmjs.com/package/@ai-ecoverse/wasm-sqlite3) | [recipe](packages/sqlite3) | The sqlite3 command-line shell for SQLite databases. |
| [`@ai-ecoverse/wasm-tar`](https://www.npmjs.com/package/@ai-ecoverse/wasm-tar) | [recipe](packages/tar) | GNU tar, which creates and extracts archives, with -z, -j and -J compression. |
| [`@ai-ecoverse/wasm-tls-engine`](https://www.npmjs.com/package/@ai-ecoverse/wasm-tls-engine) | [recipe](packages/tls-engine) | Secure (TLS) network connections for slicc. |
| [`@ai-ecoverse/wasm-tree`](https://www.npmjs.com/package/@ai-ecoverse/wasm-tree) | [recipe](packages/tree) | tree: list the contents of directories as a tree. |
| [`@ai-ecoverse/tzdata`](https://www.npmjs.com/package/@ai-ecoverse/tzdata) | [recipe](packages/tzdata) | The IANA time zone database 2026f as compiled zone files, so TZ=Europe/Berlin works in python, perl and ruby. |
| [`@ai-ecoverse/wasm-unkernel`](https://www.npmjs.com/package/@ai-ecoverse/wasm-unkernel) | [recipe](packages/unkernel) | unkernel 0.3.0-261211-8c60aa6, Linux on WebAssembly: the kernel and its JavaScript SDK, for slicc-linux. |
| [`@ai-ecoverse/unkernel-pam-slicc`](https://www.npmjs.com/package/@ai-ecoverse/unkernel-pam-slicc) | [recipe](packages/unkernel-pam-slicc) | Browser approval for sudo and su in SLICC's Linux guests. |
| [`@ai-ecoverse/wasm-util-linux`](https://www.npmjs.com/package/@ai-ecoverse/wasm-util-linux) | [recipe](packages/util-linux) | util-linux text tools (rev, column, hexdump, colrm, look, getopt) and flock. |
| [`@ai-ecoverse/wasi-bat`](https://www.npmjs.com/package/@ai-ecoverse/wasi-bat) | [recipe](packages/wasi-bat) | bat, a cat clone with syntax highlighting and line numbers, for SLICC. |
| [`@ai-ecoverse/wasi-biome`](https://www.npmjs.com/package/@ai-ecoverse/wasi-biome) | [recipe](packages/wasi-biome) | Biome, the formatter and linter for JavaScript, TypeScript, JSON and CSS, for SLICC. |
| [`@ai-ecoverse/wasi-blood`](https://www.npmjs.com/package/@ai-ecoverse/wasi-blood) | [recipe](packages/wasi-blood) | The Blood language's compiler, to check, test, build and run Blood programs in SLICC. |
| [`@ai-ecoverse/wasi-buf`](https://www.npmjs.com/package/@ai-ecoverse/wasi-buf) | [recipe](packages/wasi-buf) | The buf CLI for Protocol Buffers: buf, to lint, format, build and generate code from .proto files. |
| [`@ai-ecoverse/wasi-cargo`](https://www.npmjs.com/package/@ai-ecoverse/wasi-cargo) | [recipe](packages/wasi-cargo) | Cargo, the Rust package manager and build tool, for SLICC. |
| [`@ai-ecoverse/wasi-dig`](https://www.npmjs.com/package/@ai-ecoverse/wasi-dig) | [recipe](packages/wasi-dig) | Look up DNS records with dig, over HTTPS or TCP. |
| [`@ai-ecoverse/wasi-esbuild`](https://www.npmjs.com/package/@ai-ecoverse/wasi-esbuild) | [recipe](packages/wasi-esbuild) | esbuild 0.28 for slicc WASI preview1 (command esbuild); esbuild.wasm built by homescoop from esbuild v0.28.2 with GOOS=wasip1 |
| [`@ai-ecoverse/wasi-eza`](https://www.npmjs.com/package/@ai-ecoverse/wasi-eza) | [recipe](packages/wasi-eza) | eza, a modern replacement for ls, to list files with colours, icons, trees and long views in SLICC. |
| [`@ai-ecoverse/wasi-fastly`](https://www.npmjs.com/package/@ai-ecoverse/wasi-fastly) | [recipe](packages/wasi-fastly) | The Fastly CLI 18.0.0 (fastly) for slicc: manage Fastly services, domains, TLS, stores and stats through slicc's network. |
| [`@ai-ecoverse/wasi-fnox`](https://www.npmjs.com/package/@ai-ecoverse/wasi-fnox) | [recipe](packages/wasi-fnox) | fnox, a secrets manager that keeps values in SLICC's sealed store and hands commands placeholders. |
| [`@ai-ecoverse/wasi-ftlc`](https://www.npmjs.com/package/@ai-ecoverse/wasi-ftlc) | [recipe](packages/wasi-ftlc) | FTLC, a fast C and C++ compiler whose programs run in SLICC. |
| [`@ai-ecoverse/wasi-gh`](https://www.npmjs.com/package/@ai-ecoverse/wasi-gh) | [recipe](packages/wasi-gh) | The GitHub CLI: gh, to work with GitHub repositories, issues and pull requests. |
| [`@ai-ecoverse/wasi-html-to-markdown`](https://www.npmjs.com/package/@ai-ecoverse/wasi-html-to-markdown) | [recipe](packages/wasi-html-to-markdown) | Convert HTML to Markdown in SLICC. |
| [`@ai-ecoverse/wasi-impeccable`](https://www.npmjs.com/package/@ai-ecoverse/wasi-impeccable) | [recipe](packages/wasi-impeccable) | The Impeccable design engine for SLICC, to check web pages for design problems and run Impeccable's skill commands. |
| [`@ai-ecoverse/wasi-llvm`](https://www.npmjs.com/package/@ai-ecoverse/wasi-llvm) | [recipe](packages/wasi-llvm) | LLVM 22.1.8, clang and lld as static libraries for a wasm32-wasip1-threads host, with a python3 llvm-config; a build input for the LLVM-enabled wasi-rustc and wasi-zig |
| [`@ai-ecoverse/wasi-newrelic`](https://www.npmjs.com/package/@ai-ecoverse/wasi-newrelic) | [recipe](packages/wasi-newrelic) | The New Relic CLI 0.118.0 (newrelic) for slicc: NerdGraph, NRQL, entities, APM, synthetics and profiles through slicc's network. |
| [`@ai-ecoverse/wasi-ntfy`](https://www.npmjs.com/package/@ai-ecoverse/wasi-ntfy) | [recipe](packages/wasi-ntfy) | The ntfy client: ntfy, to send push notifications and run a command for each message you receive. |
| [`@ai-ecoverse/wasi-okf`](https://www.npmjs.com/package/@ai-ecoverse/wasi-okf) | [recipe](packages/wasi-okf) | Create, validate, lint, index, search and graph Open Knowledge Format (OKF) bundles in SLICC. |
| [`@ai-ecoverse/wasi-pnpm`](https://www.npmjs.com/package/@ai-ecoverse/wasi-pnpm) | [recipe](packages/wasi-pnpm) | The pnpm package manager for SLICC, with npm, npx and i commands, to install and run JavaScript packages. |
| [`@ai-ecoverse/wasi-protoc-gen-connect-go`](https://www.npmjs.com/package/@ai-ecoverse/wasi-protoc-gen-connect-go) | [recipe](packages/wasi-protoc-gen-connect-go) | A buf plugin that generates Connect clients and servers in Go from Protocol Buffers files: protoc-gen-connect-go. |
| [`@ai-ecoverse/wasi-protoc-gen-go`](https://www.npmjs.com/package/@ai-ecoverse/wasi-protoc-gen-go) | [recipe](packages/wasi-protoc-gen-go) | A buf plugin that generates Go code from Protocol Buffers files: protoc-gen-go. |
| [`@ai-ecoverse/wasi-protoc-gen-go-grpc`](https://www.npmjs.com/package/@ai-ecoverse/wasi-protoc-gen-go-grpc) | [recipe](packages/wasi-protoc-gen-go-grpc) | A buf plugin that generates gRPC clients and servers in Go from Protocol Buffers files: protoc-gen-go-grpc. |
| [`@ai-ecoverse/wasi-quickjs`](https://www.npmjs.com/package/@ai-ecoverse/wasi-quickjs) | [recipe](packages/wasi-quickjs) | QuickJS-NG, a small JavaScript interpreter (qjs). |
| [`@ai-ecoverse/wasi-ripgrep`](https://www.npmjs.com/package/@ai-ecoverse/wasi-ripgrep) | [recipe](packages/wasi-ripgrep) | ripgrep (rg), fast recursive search of files by regex, for SLICC. |
| [`@ai-ecoverse/wasi-rustc`](https://www.npmjs.com/package/@ai-ecoverse/wasi-rustc) | [recipe](packages/wasi-rustc) | The Rust compiler, to build Rust programs in SLICC. |
| [`@ai-ecoverse/wasi-rustc-names`](https://www.npmjs.com/package/@ai-ecoverse/wasi-rustc-names) | [recipe](packages/wasi-rustc-names) | Function names for the Rust compiler's wasm, so SLICC can name the frames of a rustc crash. |
| [`@ai-ecoverse/wasi-tsrs`](https://www.npmjs.com/package/@ai-ecoverse/wasi-tsrs) | [recipe](packages/wasi-tsrs) | tsrs, the Rust port of the TypeScript compiler, to type-check and build TypeScript in SLICC. |
| [`@ai-ecoverse/wasi-typescript`](https://www.npmjs.com/package/@ai-ecoverse/wasi-typescript) | [recipe](packages/wasi-typescript) | TypeScript 7 (the native tsc) for slicc WASI preview1 (command tsc); tsc.wasm built by homescoop from microsoft/TypeScript v7.1.2 with GOOS=wasip1 |
| [`@ai-ecoverse/wasi-uv`](https://www.npmjs.com/package/@ai-ecoverse/wasi-uv) | [recipe](packages/wasi-uv) | Astral's uv for SLICC, with uvx, to manage Python environments and packages. |
| [`@ai-ecoverse/wasi-yq`](https://www.npmjs.com/package/@ai-ecoverse/wasi-yq) | [recipe](packages/wasi-yq) | Query and edit YAML, JSON, TOML and XML in SLICC. |
| [`@ai-ecoverse/wasi-zig`](https://www.npmjs.com/package/@ai-ecoverse/wasi-zig) | [recipe](packages/wasi-zig) | The Zig compiler with LLVM, to build Zig, C and C++ programs in SLICC. |
| [`@ai-ecoverse/wasi-zig-libc-src`](https://www.npmjs.com/package/@ai-ecoverse/wasi-zig-libc-src) | [recipe](packages/wasi-zig-libc-src) | The C library sources that Zig (@ai-ecoverse/wasi-zig) compiles for WASI programs with SIMD, threads or other special CPU features. |
| [`@ai-ecoverse/wasix-autoconf`](https://www.npmjs.com/package/@ai-ecoverse/wasix-autoconf) | [recipe](packages/wasix-autoconf) | GNU Autoconf, which writes the configure scripts that build software. |
| [`@ai-ecoverse/wasix-automake`](https://www.npmjs.com/package/@ai-ecoverse/wasix-automake) | [recipe](packages/wasix-automake) | GNU Automake, which writes the Makefile.in templates that build software. |
| [`@ai-ecoverse/wasix-bind`](https://www.npmjs.com/package/@ai-ecoverse/wasix-bind) | [recipe](packages/wasix-bind) | BIND 9.20 dig, host and nslookup: DNS lookup tools. |
| [`@ai-ecoverse/wasix-f2c`](https://www.npmjs.com/package/@ai-ecoverse/wasix-f2c) | [recipe](packages/wasix-f2c) | Compiles Fortran 77 to WebAssembly through f2c: a gfortran wrapper, the f2c source and its runtime library from CLAPACK 3.2.1. |
| [`@ai-ecoverse/wasix-gnupg`](https://www.npmjs.com/package/@ai-ecoverse/wasix-gnupg) | [recipe](packages/wasix-gnupg) | GnuPG 2.5: OpenPGP encryption and signing with gpg, gpgv and gpg-agent. |
| [`@ai-ecoverse/wasix-libsodium`](https://www.npmjs.com/package/@ai-ecoverse/wasix-libsodium) | [recipe](packages/wasix-libsodium) | libsodium 1.0.23 for slicc WASIX: static (lib/) and PIC (lib-pic/) libsodium.a, headers, pkg-config |
| [`@ai-ecoverse/wasix-m4`](https://www.npmjs.com/package/@ai-ecoverse/wasix-m4) | [recipe](packages/wasix-m4) | GNU m4, the macro processor autoconf runs. |
| [`@ai-ecoverse/wasix-openblas`](https://www.npmjs.com/package/@ai-ecoverse/wasix-openblas) | [recipe](packages/wasix-openblas) | OpenBLAS 0.3.34 for slicc WASIX: static PIC libopenblas.a (BLAS, CBLAS, C netlib LAPACK; f2c int ABI, single-threaded), headers, pkg-config |
| [`@ai-ecoverse/wasix-openssh`](https://www.npmjs.com/package/@ai-ecoverse/wasix-openssh) | [recipe](packages/wasix-openssh) | OpenSSH 10.7: the ssh, scp and sftp clients, with ssh-keygen and ssh-add. |
| [`@ai-ecoverse/wasix-openssl`](https://www.npmjs.com/package/@ai-ecoverse/wasix-openssl) | [recipe](packages/wasix-openssl) | OpenSSL 3.5.10 for slicc WASIX: static (lib/) and PIC (lib-pic/) libcrypto.a and libssl.a, headers, pkg-config |
| [`@ai-ecoverse/wasix-openssl-cli`](https://www.npmjs.com/package/@ai-ecoverse/wasix-openssl-cli) | [recipe](packages/wasix-openssl-cli) | OpenSSL 3.5.10's openssl command: inspect and make certificates and keys, and talk TLS with s_client and s_server. |
| [`@ai-ecoverse/wasix-perl`](https://www.npmjs.com/package/@ai-ecoverse/wasix-perl) | [recipe](packages/wasix-perl) | The Perl 5.44 programming language, with prove, perldoc, pod2man and cpan. |
| [`@ai-ecoverse/wasix-php`](https://www.npmjs.com/package/@ai-ecoverse/wasix-php) | [recipe](packages/wasix-php) | The PHP 8.5 programming language, with its built-in web server, SQLite, XML, OpenSSL and Phar. |
| [`@ai-ecoverse/wasix-python`](https://www.npmjs.com/package/@ai-ecoverse/wasix-python) | [recipe](packages/wasix-python) | The Python 3.15 programming language, with pip. |
| [`@ai-ecoverse/wasix-python-dev`](https://www.npmjs.com/package/@ai-ecoverse/wasix-python-dev) | [recipe](packages/wasix-python-dev) | The C headers, static library and pkg-config files for building extension modules for wasix-python; you don't need it to run Python. |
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
