# `@ai-ecoverse/wasi-uv`

[Astral's uv](https://github.com/astral-sh/uv) 0.14 as a WASI command for
[slicc](https://github.com/ai-ecoverse/slicc)'s kernel, running against
[`@ai-ecoverse/wasix-python`](https://www.npmjs.com/package/@ai-ecoverse/wasix-python).
It replaces [`@ai-ecoverse/wasix-uv-shim`](https://www.npmjs.com/package/@ai-ecoverse/wasix-uv-shim)
(both provide `uv`: install one).

It runs on the Python 3.15 series, the one seven's catalog and the
`@ai-ecoverse/py-*` packages use: since 0.13.10-2 it depends on a
`@ai-ecoverse/wasix-python` 3.15 release. Up to 0.13.10-1 it pinned
3.14.2-24, so installing it next to the catalog's Python added a second,
older Python (homescoop#2431).

It needs slicc-kernel 1.195.29 or later, the floor of the
`@ai-ecoverse/wasix-python` 3.15.3-9 it depends on: `engines.slicc-kernel`
says so since 0.13.12-1. 0.13.10-2 still declared 1.104.1, uv's own floor,
so on a kernel between the two it claimed support its Python doesn't
(homescoop#2440, homescoop#2441).

```bash
pnpm add -g @ai-ecoverse/wasi-uv
uv venv && uv pip install requests && uv run python -c 'import requests'
uv init demo && cd demo && uv add idna && uv run demo
uvx --from charset-normalizer normalizer file.txt   # uvx is uv tool run, as upstream's
```

PyPI is reached through the kernel's proxy (`HTTPS_PROXY`, CA in
`SSL_CERT_FILE`, both set by the kernel). Since 0.13.15-4, an index that
uv dials itself by name also works: one in `no_proxy`, such as
`http://localhost:8000/simple` served in the kernel. Checked in the kernel: `uv venv`,
`uv pip install|list|uninstall`, `uv init`, `uv add`, `uv remove`,
`uv lock`, `uv sync`, `uv tree`, `uv run` (python, modules, console
scripts), `uv tool install|run|uninstall`, `uv pip compile`, `uv pip check`,
`uv export` (requirements.txt and `--format pylock.toml`) and installing from a `pylock.toml`, sdist builds (PEP 517, e.g. setuptools) and `--compile-bytecode`.

Limits in seven:

- **Catalog:** seven’s optional catalog offers this package as `uv`
  (Install/Update → **uv**), which installs the catalog’s Python with it and
  replaces the old `@ai-ecoverse/wasix-uv-shim`. Outside seven, install it
  from npm as above.
- **Wheels:** the interpreter's platform tag is `wasi_0_0_0_wasm32`, which
  PyPI has no wheels for. Pure-Python wheels and sdists install; compiled
  packages come from homescoop's `@ai-ecoverse/py-*` npm packages (seven:
  Install/Update → **Python data tools** / `pydata`). Since 0.13.15-3,
  `uv add`, `uv pip install` and `uv sync` refuse at once to build numpy,
  scipy, pandas, matplotlib, pillow, contourpy, kiwisolver, cffi,
  cryptography, PyNaCl or bcrypt from source, also when another package
  pulls them in, and name the `@ai-ecoverse/py-*` package to install
  instead.
- **Files in `/`:** uv also reads `/pyproject.toml` and `/uv.toml`, as in any
  parent folder, so one you may not read stops uv with `Permission denied`
  (`--no-config` skips `/uv.toml`; a `[tool.uv.workspace]` table in your
  project keeps uv from looking for `/pyproject.toml`).
- **No git dependencies** (uv spawns git through code that cannot spawn on
  WASI yet), no `uv python install`, no `uv self update`.
- **File locks are record locks** (since 0.13.1-2, homescoop#706): uv's locks
  on a cache, an environment or a project are whole-file `fcntl` locks in
  slicc-kernel (`slicc.fcntl_lock`, ≥ 1.100.0), so two uv processes on one
  cache or environment are serialised: the second says `Waiting to acquire
  exclusive lock`, and `uv cache clean` waits for running uv processes. Up
  to 0.13.1-1 every lock was granted without one. Since slicc-kernel 1.119.0
  the locks also exclude across browser tabs (slicc-kernel#944), and since
  1.120.1 what's written under them is coherent across tabs
  (slicc-kernel#949). On older kernels, don't rely on two tabs sharing a
  cache or an environment.
- Files are copied from the cache into environments (`UV_LINK_MODE=copy`,
  set by the command).
- **The cache takes more space:** since 0.14.0, uv keeps new packages about
  twice in its cache, because slicc's root file system has no hard links.
  `uv cache prune` removes the second copies and leaves your environments
  as they are.
- **Ending uv:** ^C at a terminal and `kill -9` end a running uv, and the
  kernel drops its locks, so the next uv on that cache or environment goes
  ahead (slicc-kernel ≥ 1.104.1, below the package's floor; older kernels
  could lose a `kill -9` and leave a lock held, homescoop#910).
- **`uv export` in 0.13.3 and 0.13.4 (homescoop#1920, fixed in 0.13.5-1):**
  those two uv releases carried
  [astral-sh/uv#22750](https://github.com/astral-sh/uv/pull/22750), which
  reverted an export fix, so an export could list an optional dependency
  reached only through an incompatible platform path.
  [#22751](https://github.com/astral-sh/uv/pull/22751) restores the fix
  (fixed in 0.13.5), and `cert/export.mjs` checks upstream's case. If you
  exported with 0.13.3-1 or 0.13.4-1, export again.

`uvx` (since 0.13.1-4, homescoop#771) is the same `uv.wasm` with `tool uvx`
in front, as upstream's `uvx` binary does: `uvx <command>` and
`uvx --from <package> <command>` run a package's command in a cached tool
environment, and `uvx --version` prints `uvx 0.14.0`. Only tools that are
pure Python (or have a `wasi_0_0_0_wasm32` build) run: ruff, for example,
ships native wheels and a Rust sdist only, so `uvx ruff` can't install it
(homescoop#1486).

Upstream is astral-sh/uv; homescoop's patches are in
[`packages/wasi-uv`](https://github.com/ai-ecoverse/homescoop/tree/main/packages/wasi-uv).
