# `@ai-ecoverse/wasix-python`

CPython 3.15 for slicc WASIX (`commands` `python` / `python3`).

## Since 3.15.3-13

- **ctypes passes structures correctly by value, in every call.** This concerns function arguments, return values and callbacks. Two kinds went wrong, mostly without an error:
  - **A structure or union with a single number in it:** the first call was right, every later one wrong. C libraries often pass handles this way, and libc's `inet_ntoa` takes one.
  - **A structure of more than 16 bytes with only an array in it,** or a single number with extra alignment (`_align_`): wrong from the first call on.

## Since 3.15.3-12

- **Waiting for a thread or a lock with a short timeout always ends.** `thread.join(0)` never returned, and waits of about a millisecond (`Lock.acquire`, `Event.wait`, `Condition.wait`, `join`) sometimes didn't.
- **Ctrl-C ends a wait at once** in `thread.join()`, `Event.wait()`, `queue.get()` and `Lock.acquire()`. Before, `KeyboardInterrupt` came only when the wait was over. Your own signal handlers run during such a wait, too.
- **`signal.pthread_kill` to the main thread stays with that thread while it blocks the signal**, on slicc-kernel 1.227.9 or later. Before, another thread could take it.
- **Two more security fixes for full-text search in `sqlite3`:** SQLite's FTS5 takes upstream's fixes for CVE-2026-161338 and CVE-2026-161339. No SQLite release has them yet.

## Since 3.15.3-11

- **`os.kill` and `os.killpg` raise an error when no signal was sent:** `ProcessLookupError` if there is no such process, `PermissionError` if it belongs to another user. Before, they always returned `None`, so `os.kill(pid, 0)` took a process that had ended for a running one. For your own child that has ended but that you haven't waited for yet, `os.kill` succeeds, as on Linux, from slicc-kernel 1.224.1; older kernels raise `ProcessLookupError` there. `subprocess`, `asyncio` and `multiprocessing` handle both.
- **`os.waitpid(-1, os.WNOHANG)` returns `(0, 0)` while your child processes are still running.** Before, it raised `ChildProcessError`. `os.wait3` and `os.wait4` raise the right error too. The resource usage they return is all zeros, because the kernel doesn't report it for child processes.

## Since 3.15.3-10

- **pytest works.** It stopped at startup, because `faulthandler.enable()` failed. `faulthandler.register()`, `python3 -X faulthandler`, `python3 -X dev` and `PYTHONFAULTHANDLER=1` work now too. If you run pytest with `-p no:faulthandler`, you can drop that.
- **Security fixes from CPython's 3.15 branch**, which come before 3.15.4: CVE-2026-19552 in `ssl.get_server_certificate`, CVE-2026-147483 in `http.client`, and two fixes in `venv`.

## Since 3.15.3-9

- **`os.execv`, `os.execl`, `os.execvp` and `os.execlp` pass your environment on**, with what you set, changed or deleted in `os.environ`. Before, the new program got the environment Python had started with, so changes were lost and a deleted variable came back. With `PYTHON_FORK=true` the same goes for `os.spawnv`, `os.spawnl`, `os.spawnvp` and `os.spawnlp`.
- **After `os.environ.clear()`, a new program starts with an empty environment.** Before, `subprocess` without `env=`, `os.popen` and the calls above brought the whole old one back.
- **Security fixes for full-text search in `sqlite3`.** SQLite's FTS5 takes upstream's fixes for CVE-2026-152923, CVE-2026-154739, CVE-2026-154740, CVE-2026-154741 and CVE-2026-154742. No SQLite release has them yet.
- **`readline` uses ncurses 6.6.** It fixes CVE-2025-6141, which the ncurses 6.5 in earlier releases wasn't exposed to as we build it.

## Since 3.15.3-8

**Security updates for three built-in libraries:** `sqlite3` (3.55.0), `lzma` (xz 5.8.5), and `zlib` and `gzip` (zlib 1.4). Databases and compressed files from earlier releases work as before, and the other way round.

## Since 3.15.3-7

**Ctrl-C and signal handlers now interrupt busy loops**, such as `while True: pass` or a long computation in pure Python, on slicc-kernel 1.206.0 or later; on older kernels they still wait until the loop reads, writes or sleeps.

## Since 3.15.3-6

- **`pip install -U numpy` is a no-op again when nothing is newer.** With py-numpy (or another native py-\*) installed, `pip install --upgrade numpy` prints pip's `Requirement already satisfied` and exits 0 when the index has no newer numpy. It still stops with the hint when the index has a newer release, because pip would build that from source or install it over the py-\* copy. Update the native packages with pnpm.
- **`os.system` passes your environment to the shell**, as on Linux: a variable you set in `os.environ` is there for the command. Before, the shell started with an empty environment.

## Since 3.15.3-5

- **OpenSSL 3.5.10** for `ssl` and `hashlib`, with its six low-severity security fixes.
- **A failing name server is a temporary error.** When the DNS server fails a lookup (SERVFAIL, or no answer), `socket.getaddrinfo` and `socket.gethostbyname` raise `socket.gaierror` with `EAI_AGAIN`, "temporary failure in name resolution.", instead of "no address associated with hostname.", which still means the name doesn't exist. Failed lookups aren't cached, so a retry asks again.
- **pip stops at once in more cases for the native packages.** With py-numpy (or another native py-\*) installed, `pip install "numpy<2"`, and `--target`, `--ignore-installed`, `--force-reinstall` or `--upgrade` installs of numpy, used to look for another numpy on PyPI and try to build it from source. Now they stop with the hint, naming the installed version and why pip can't use it. Update the native packages with pnpm instead, and add `--no-deps` to install a package that needs numpy into a `--target` directory.

## Since 3.15.3-4

**pip is one file too: `lib/python3.15/site-packages/pip-26.3.zip`**, pip's files with their `.pyc`, put on `sys.path` by `pip.pth`. An install now has 48 files instead of 1,000. `pip`, `pip3` and `python -m pip` run it as before, and `python -m venv` still gives each venv its own pip.

- **Upgrade pip by installing a newer one over it:** `pip install --user --upgrade pip`, or `pip install --upgrade pip` in a venv. The new pip is unpacked into your user site or the venv, which come before the zip on `sys.path`. `pip uninstall pip` then removes that one again.
- **The base pip can't be uninstalled.** `pip uninstall pip` says `Can't uninstall 'pip'. No files were found to uninstall.`, as pip does for any package it finds no files of.

## Since 3.15.3-3

**The standard library is one file, `lib/python315.zip`**, which CPython puts first on `sys.path`. The zip is stored, not compressed, and holds each module's `.py` and `.pyc`. An install now has 1,000 files instead of 2,419. `venv`, `ensurepip`, `build-details.json`, `LICENSE.txt` and `lib-dynload/` stay in `lib/python3.15`, and so do the sources of the frozen modules (`os`, `site`, `codecs` and the others). Three things work as on any CPython with a zipped standard library:

- **Tracebacks use the build path.** They name standard-library files `/node_modules/@ai-ecoverse/wasix-python/lib/python315.zip/…`, wherever the package is installed. The source lines still show.
- **A zipped module's `__file__` is its `.pyc`**, which zipimport loads first: `json.__file__` is `…/lib/python315.zip/json/__init__.pyc`. Code that expects a `.py` there, or reads `__file__` with `linecache`, gets nothing. `inspect.getsource` still works.
- **pydoc doesn't count the zipped modules as the standard library.** They get no docs.python.org link, and `python -m pydoc json` prints a `DeprecationWarning` for `json.__version__`.

## Since 3.15.3-2

**The C headers, `libpython3.15.a` and the pkg-config files are in [`@ai-ecoverse/wasix-python-dev`](https://www.npmjs.com/package/@ai-ecoverse/wasix-python-dev) now**, at the same version. Only builds of native extensions read them, so an install is 300 files and 69 MB smaller. `sysconfig.get_path("include")` still names `include/python3.15`, which no longer exists.

## Since 3.15.3-1

- **CPython 3.15.3**, with bundled `pip` 26.3. The ABI stays `cp315`; the py-\* packages that take the 3.15 series need no update.
- **Upstream's security fixes apply here too.** The bundled libexpat (`xml.parsers.expat`, `xml.etree`, `xml.dom.minidom`) is 2.11.0. `http.cookies` raises `CookieError` for a `;` in any attribute value except `comment`, and `socket.getaddrinfo` raises `ValueError` for a host or port with a null character. The `zipfile`, `tarfile` and `gzip` command lines no longer import from the current directory.
- **`venv` writes its activation scripts with your umask**, like the other files it creates, instead of copying the template's mode.
- **`lib/python3.15/build-details.json` describes this python**: its extension suffix is `.cpython-315-wasm32-wasix.so`, not the build machine's.

## Since 3.15.2-2

**Needs slicc-kernel ≥ 1.195.29.** Both Python binaries now link wasix-sysroot 2025.9.30-45. Spawn attributes such as a new session, process group or signal mask reach the kernel through `slicc.posix_spawn1`. If the kernel refuses a request, the spawn fails without starting a child. A spawn without attributes still uses `proc_spawn3`.

Use `subprocess.Popen(..., start_new_session=True)` for a new session, `process_group=0` for a new process group, or `os.posix_spawn(..., setsigmask=...)` to set the child's signal mask. The ABI is still `cp315`; the py-\* packages that take the 3.15 series need no update.

## Since 3.15.2-1

- **CPython 3.15.2** until 3.15.3-1, with bundled `pip` 26.2.2. The ABI stays `cp315`.
- **`multiprocessing` still starts with `spawn`.** Since 3.15.2, CPython chooses the default start method on first use; on WASIX it stays `spawn` in both builds, and the build without fork still offers only `spawn`.
- **`venv` finds its home the same way.** Since 3.15.2, getpath also searches from the resolved base executable; `cert/venv.mjs` and `cert/isolated.mjs` cover it.
- **The py-\* take every 3.15 patch release** (homescoop#1939). Since their series re-pin, each py-\* takes wasix-python as the series range `>=3.15.0-1 <3.15.1 || >=3.15.1-1 <3.15.2 || … || >=3.15.29-1 <3.15.30`, so npm and pnpm install one python for all of them, this one, and a later 3.15.N needs no new py-\*. A published py-\* from before the re-pin (`>=3.15.0-1 <3.15.1`) still nests its own 3.15.0 python under this one, and discovery refuses it, so update it. CPython keeps the ABI within 3.15 (its patch releases change no struct layout and remove no exported symbol), and every wasix-python release is certified with the published py-\* installed by their ranges. A range up to the next minor wouldn't do: our versions are semver prereleases, and npm matches 3.15.2-1 only against a range that names a prerelease of the same patch release.
- **Discovery still wants the same python.** `_slicc_site` puts a py-\* on `sys.path` only if the wasix-python it resolves to is this exact version, as before. A py-\* whose python can't be resolved at all is accepted when its declared range holds this python, which now includes the series range. Under pnpm's `pnpm add -g`, where every package is its own project with its own copy of python, a py-\* project installed before a python update keeps the older copy and is refused until `pnpm update -g` moves it.
- **mimalloc 2.5.2**, from 2.1.2, is bundled since 3.15.2. It is built in, but python allocates with the libc's malloc (`WITH_PYMALLOC=0`, no `PYTHONMALLOC=mimalloc`); `cert/heap-size.mjs` and `cert/heap-threads.mjs` cover the heap as before.

## Since 3.15.0-10

- **pip knows the native-crypto packages.** `pip install` of cffi, cryptography, PyNaCl or bcrypt stops at once when they aren't installed, with the package to add: `pnpm add -g @ai-ecoverse/py-cryptography` (or `py-cffi`, `py-pynacl`, `py-bcrypt`). It doesn't try to build them from an sdist, which needs a C compiler or Rust and fails slowly. Once they're installed, pip treats them as already satisfied, so `pip install` of a package that requires them (msal, paramiko, azure-identity) installs the rest of what it needs.
- **The hint for packages outside Python data tools no longer mentions matplotlib.** Before, every package outside the `pydata` catalog got "which pulls these in via matplotlib". That's now only for pillow, contourpy and kiwisolver.
- **The PyPI→homescoop map** that pip and uv share is now `scripts/homescoop-pydata-map.json` in the homescoop repo (homescoop#2119).

## Since 3.15.0-9

- **Serial ports work with pyserial** (wasix-sysroot 2025.9.30-44, slicc-kernel ≥ 1.183.0). A serial port the page grants shows up as `/dev/ttyUSB0` or `/dev/ttyACM0`. `pip install pyserial`, then `serial.Serial('/dev/ttyUSB0', 115200)` reads and writes it. `dtr`, `rts`, `cts`, `dsr`, `cd`, `ri`, `in_waiting`, `out_waiting`, `send_break()`, `break_condition`, `reset_input_buffer()`, `reset_output_buffer()`, `flush()`, the standard baud rates, byte size, parity and stop bits all reach the port, and `select` works on it. Before, the libc answered EINVAL to the modem-line, break and queue ioctls, so `s.dtr = False` raised `OSError: [Errno 28]`. `termios` and `fcntl.ioctl` reach the same calls with Linux's request numbers (`TIOCMGET` 0x5415, `TCGETS2` 0x802C542A with `BOTHER` for a custom speed). `sys.platform` is `wasi`, so pyserial's own custom-speed path, which is Linux-only, refuses non-standard rates; `fcntl.ioctl(fd, TCSETS2, …)` sets one. Opening a port for writing needs root (`sudo`) when the node is `root:dialout 0640`.
- **esptool:** its serial calls work: the DTR/RTS resets into the ROM bootloader (the classic and the `TIOCMSET` tight one), the SLIP exchange and the baud change (`cert/serial/serial.mjs`, against a fake ROM loader). `pip install esptool` doesn't: esptool 4.x and 5.x require `cryptography`, which has no WASIX wheel.
- **Rebuilt on wasix-sysroot -44**, from -40. That also brings -41's relative paths through the cwd descriptor, -42's and -43's `/etc/hostname`, and -43's `getcwd` termination.

## Since 3.15.0-8

- **`pip` fails fast on homescoop-native packages.** `pip install` / `pip3 install` /
  `python -m pip install` of numpy, scipy, pandas, matplotlib, pillow, contourpy or
  kiwisolver exits at once with a hint to install **Python data tools** (`pydata` /
  `slicc-py-datatools`) from seven's Install/Update, or `pnpm add -g @ai-ecoverse/py-…`,
  but only when that distribution is not already installed. Once pydata is present,
  those names are already satisfied and dependents (e.g. `pip install formulas`)
  resolve normally. PyPI has no `wasm32-wasix` wheels for those; without the guard
  pip tried an sdist build that looked hung. Pure-Python packages from PyPI still
  work (`pip install six`). PyPI keys match
  `scripts/homescoop-pydata-map.json` (shared with wasi-uv); the runtime
  table is `_slicc_pip.py`, armed from `_slicc_site.fix()` (`cert/pip-guard.mjs`).

## Since 3.15.0-7

- **Time zones by name.** With the zone files at `/usr/share/zoneinfo`
  (seven links it to `@ai-ecoverse/tzdata`, the IANA database), `TZ=Europe/Berlin`
  gives CET/CEST in `time.localtime()`, `datetime.now().astimezone()` and
  `time.strftime('%Z %z')`, and with `TZ` unset python reads `/etc/localtime`.
  Without the files a zone name is UTC, as before; `TZ=:/path/to/Europe/Berlin`
  takes any file. Only this README changed: the binaries are 3.15.0-6's
  (a packaging-only release).

## Since 3.15.0-6

- **Under `-I` and `-E`, a caller's environment no longer picks python's home** (homescoop#1572). In 3.15.0-5, a caller could set `SLICC_PYTHONHOME=/somewhere python3 -I`, and python loaded its standard library from `/somewhere`. Now nothing in the environment chooses the home under `-I`/`-E`. The slicc command passes the home in its own argv: every command (`python`, `python3`, `pip`, `pip3`) starts python as `python3 -X slicc_home=<this package>/ …` (`package.json` `args`). A caller can override the command's `env`, but not that argv prefix. `SLICC_PYTHONHOME` is gone. You can see the prefix in `sys.orig_argv` and `sys._xoptions`, and `subprocess` passes it on to child pythons, which is harmless. Without `-I`/`-E`, `PYTHONHOME` works as before.
- **Under `-I`/`-E`, nothing in a caller's environment or current directory picks a venv or a `._pth` home.** slicc starts python, a `#!/usr/bin/python3 -I` script included, with only `python3` as `argv[0]`. So getpath looked for the executable on `PATH`, took `PYTHONEXECUTABLE` or `__PYVENV_LAUNCHER__` as the executable, and without an executable searched the current directory and its parent for a `pyvenv.cfg`. Each of these let a caller make some directory the venv and run its `.pth` files, or name a `python3._pth` that replaced the home. Under `-I`/`-E`, python now ignores `PATH`, `PYTHONEXECUTABLE` and `__PYVENV_LAUNCHER__`, takes the executable only from an absolute `argv[0]`, never looks for a `pyvenv.cfg` in the current directory, and lets no `._pth` replace the command's home. A venv's own `bin/python -I` still runs in the venv, since slicc gives it its absolute path as `argv[0]`.
- **Under `-I`/`-E`, the py-\* discovery cache ignores `XDG_CACHE_HOME` and `HOME`.** It lives in `~/.cache/slicc-site/` of the user's passwd home instead, so a caller can't hand python a cache that adds directories to `sys.path`. The same goes for `sys.executable` when python has to find it itself: `/usr/bin` and `/bin`, not `PATH`.
- **The memory numbers are corrected** (homescoop#1573). See [Memory](#memory).

## Since 3.15.0-5

- **`python3 -I` and `-E` ignore a caller's `PYTHONHOME`** (homescoop#1504), as stock CPython does. In 3.15.0-4, `PYTHONHOME=/somewhere python3 -I` loaded its standard library, `encodings` included, from `/somewhere`. 3.15.0-5 took the home from `SLICC_PYTHONHOME` under `-I`/`-E` instead, but a caller could set that too (homescoop#1572, fixed in -6).
- **A larger initial memory: 160 MiB, was 40 MiB** (homescoop#1287). See [Memory](#memory).
- Built on **wasix-sysroot 2025.9.30-40** (3.15.0-4: -39), whose `malloc` uses the initial memory. -40 changes no libc++/libc++abi/libunwind file, so the published py-\* side modules (ranges `>=3.15.0-1 <3.15.1`) load as before.

## Memory

`bin/python.wasm` and `bin/python-fork.wasm` start with 160 MiB of shared memory and can grow to 4 GiB, the wasm32 limit (`recipe.yaml` `wasm:`).

- **Why 160 MiB:** after importing numpy, pandas, scipy and matplotlib, python uses about 81 MiB of the 160 MiB: its data, its 16 MiB stack and the heap (measured with `sbrk(0)` in the importing thread on 3.15.0-5: 79 MiB more of 1 MiB buffers fit before the memory grows). So the heap of a typical session stays in the initial memory with about twice the room it needs. That matters for threads: a thread can trap while another thread grows the memory (slicc-kernel#1172).
- **The imports still grow the memory, by the side modules' data.** slicc-kernel's loader gives each side module (every `.so` that `dlopen` loads, 114 of them for these four packages) its data by growing the memory past its current size. No initial size avoids that: a larger one only moves the side modules up. These imports grow the memory from 160 MiB to about 170.5 MiB, exactly the 10.5 MiB of the side modules' data. 3.15.0-5's README said they took the memory to about 116 MiB and fit without growing it, which was wrong (homescoop#1573). `cert/heap-size.mjs` checks that the growth during the imports is no more than the side modules' data and that at least 48 MiB of buffers still fit afterwards. If the loader ever places side modules in the heap, the same check holds.
- **Since -40, malloc uses those pages.** Up to wasix-sysroot -39, dlmalloc ignored the pages between the heap base and the initial size and grew the memory for every allocation, so a larger initial memory only cost space. `cert/heap-size.mjs` checks that 48 MiB of allocations right after start don't grow the memory.
- **Peak:** a numpy/pandas/scipy/matplotlib workload peaked at about 3,700 MiB. That fits under the 4 GiB maximum, but leaves little room, so very large arrays can fail with `MemoryError`.
- **Cost:** every python process, including each `multiprocessing` worker and each `subprocess` python, reserves 160 MiB up front. On most hosts a page takes real memory only once it is touched.

## Since 3.15.0-4

- **`python3 -I` and `-E` work** (homescoop#1144). They used to stop with `No module named 'encodings'`: they ignore `PYTHONHOME`, which the slicc command sets to this package, and nothing else could find the standard library. Python still ignores `PYTHONPATH` and the other variables under `-E`/`-I`.
- **`venv.create(dir)` and `python -m venv --copies` make a venv that runs** (homescoop#1269). A copied `bin/python` can't find the standard library here: slicc starts a bare copy of `python.wasm` without the command's environment and with only its name as `argv[0]`. On WASI, venv now always symlinks the interpreter, as `python -m venv` already did by default.
- **Threads that fill or copy freshly allocated memory** no longer risk `memory access out of bounds` while the heap grows (homescoop#1287, wasix-sysroot 2025.9.30-39).
- **`mprotect`** is exported (it reports ENOSYS: wasm memory has no page protection), so py-matplotlib's `ft2font` resolves every import.
- **The bytes don't depend on the build machine** (homescoop#1310): `.pyc` record the install path and the build root is fixed.

## Since 3.15.0-3

**`latest`, the Python 3.15 flip (homescoop#761).** The cp314 line (3.14.2-29 and earlier) stays on npm by exact version; its C-extension py-* don't load on 3.15. See the [release notes](https://github.com/ai-ecoverse/homescoop/blob/main/docs/release-notes/python-3.15.md).

## Since 3.15.0-2

**Needs slicc-kernel ≥ 1.122.3** (`engines`; it was ≥ 1.120.0). Older kernels could leave a sqlite `-journal` behind and wedge a shared sqlite database (homescoop#1152, fixed in slicc-kernel 1.122.3). The cert runs with kernel users enforced (homescoop#819).

## Since 3.15.0-1

**A new ABI since CPython 3.15.0 (homescoop#761).** SOABI `cpython-315-wasm32-wasix`, the stdlib and `site-packages` under `lib/python3.15`, bytecode tag `cpython-315`, `package.json` `slicc.python` `abi` `cp315`.
- **The py-\* built before 3.15 don't load.** Their extension modules are `cpython-314-wasm32-wasix.so` and their `slicc.python.requires.abi` is `cp314`, so `_slicc_site.discover()` leaves them off `sys.path` (`python -v` names each one) and `import numpy` raises `ModuleNotFoundError`. That covers py-numpy, py-pandas, py-scipy, py-matplotlib, py-contourpy, py-kiwisolver and py-pillow until they're rebuilt for 3.15. The pure-Python py-\* load, except those that, until their next release, depend on wasix-python `<3.14.3`: npm or pnpm gives them their own older python, nested beside this one, and discovery refuses them as built for another python.
- **UTF-8 mode is the default** (PEP 686): `open()` without an encoding and the filesystem encoding are UTF-8 whatever the locale; `-X utf8=0` or `PYTHONUTF8=0` turns it off.
- Every CPython patch in `patches/` is regenerated against 3.15.0; none is dropped, since 3.15 has none of the fixes. Bundled `pip` 26.2.1.
- Built on **wasix-sysroot 2025.9.30-38** (3.14.2-28: -34): -37's Linux `S_IF*` file-type bits and -38's `poll`, which degrades cleanly on kernels before 1.125.0, so `engines` stays slicc-kernel ≥ 1.120.0.
- Everything of 3.14.2-28 carries over: both binaries (`PYTHON_FORK=true`), engines slicc-kernel ≥ 1.120.0, real `fcntl`/`lockf`/`flock` locks, sqlite's `unix` VFS, multiprocessing via spawn, `Manager`.

## Since 3.14.2-28

**Needs slicc-kernel ≥ 1.120.0** (`engines`; it was ≥ 1.100.0). Since -26, `os.mkfifo` exists (wasix-sysroot -34's libc) and `fcntl.flock` is real, but on older kernels they answer ENOSYS or fall back to a whole-file lock (homescoop#1018).

## Features

- PIE dynamic-main (`dylink.0`) on wasix-sysroot 2025.9.30-50's `sysroot-ehpic` (-49 in 3.15.3-9 and -10, -48 in 3.15.3-8, -47 in 3.15.3-6 and -7, -45 in 3.15.2-2 through 3.15.3-5, -44 in 3.15.0-9 through 3.15.2-1, -40 in 3.15.0-5 to -8, -38 in 3.15.0-1 to -3, -39 in -4, -34 up to 3.14.2-28) (legacy wasm EH), SOABI `cpython-315-wasm32-wasix` (3.14.2-N: `cpython-314-wasm32-wasix`); native side modules (py-numpy, py-scipy, py-pandas, …) load by `dlopen`
- **File modes** (3.14.2-12, on slicc-kernel ≥ 1.35.1; older kernels keep the no-op modes): `os.umask`, `open()`/`os.mkdir` create modes, `os.chmod`, `tempfile.mkstemp` 600 / `mkdtemp` 700, pip console scripts 755
- Built in: `ssl`/`hashlib` (OpenSSL 3.5.10, `@ai-ecoverse/wasix-openssl`), `zlib` 1.4, `bz2`, `lzma` (xz 5.8.5), `sqlite3` (3.55.0; FTS5, JSON, math, R*Tree; no WAL, no extensions), `readline` 8.3 (ncurses 6.6 terminfo compiled in: xterm, screen, tmux, vt100, linux), `ctypes` / `_ctypes` (wasix-org/libffi; needs slicc-kernel#306 step 1 for `call_dynamic` + `closure_{allocate,free}`), `mmap`, `fcntl`, `termios`, `resource`, `pwd`, `grp`, `select`
- Two binaries (since 3.14.2-25): the default has no `fork`/`vfork`; `PYTHON_FORK=true` selects the fork-capable one (below). `subprocess` uses `os.posix_spawn` in both
- `os.getuid()`/`getgid()`/`getgroups()` and `pwd`/`grp` come from slicc-kernel's process credentials and its `/etc/passwd`/`/etc/group` (3.14.2-13, wasix-sysroot -20; slicc-kernel ≥ 1.44.0, no fallback: ids are -1 on older kernels). Root is uid 0 with home `/root`.
- Record locks (`fcntl` F_SETLK*, `lockf`) go through slicc-kernel (since -21, below). Since 3.14.2-26 `fcntl.flock` is real: per open file description, on any descriptor (`slicc.flock`, slicc-kernel ≥ 1.117.0). On older kernels it's a whole-file record lock, and up to -25 it was a no-op.
- stdout is line-buffered unless it is a regular file, so output streams and survives crashes
- `signal.alarm`/`setitimer` and `time.sleep` resuming after a signal (the sysroot's libc patches, `patches/`)
- Bundled `pip` (26.3 since 3.15.3-1, 26.2.2 in 3.15.2-N, 26.2.1 in 3.15.0-N); `.pyc` are unchecked-hash
- Not built: `_uuid`, `curses`, `dbm`, `_zstd`, `tkinter`
- `TZ` works: POSIX rules (`EST5EDT,M3.2.0,M11.1.0`; wasix-sysroot -18, homescoop#193), and zone names (`TZ=Europe/Berlin`, which slicc-kernel ≥ 1.174.2 sets) once `/usr/share/zoneinfo` has the zone files: seven links it to [`@ai-ecoverse/tzdata`](https://www.npmjs.com/package/@ai-ecoverse/tzdata). `time.localtime()`, `datetime.now().astimezone()` and `strftime('%Z')` follow it, and `zoneinfo` reads the same tree (`/usr/share/zoneinfo` is on `zoneinfo.TZPATH`), or the `py-tzdata` package where it's installed

Since 3.14.2-12 the package is cross-built from source in CI (`build.sh`); see `THIRD-PARTY-NOTICES.md` for the statically linked libraries.

Since 3.14.2-25 (wasix-sysroot -32):

- **Two binaries, one package (homescoop#357).** `bin/python.wasm` is the
  default build, without fork, at full speed. `bin/python-fork.wasm` has
  `os.fork` (HAVE_FORK, fully asyncified). The `python`, `python3`, `pip` and
  `pip3` commands pick it when the process environment has
  `PYTHON_FORK=true` (slicc.commands `variants`, slicc-kernel#859). The kernel
  loads only the chosen wasm, and children inherit the choice through the
  environment, also when they exec `sys.executable`. Kernels before #859
  (1.110.0) ignore `variants` and always run the default.
  - In the default binary, `os.fork()`, `os.forkpty()` and
    `multiprocessing.get_context("fork")`/`("forkserver")` fail with an
    error that names the switch: *os.fork() isn't available in this python.
    Re-run with PYTHON_FORK=true (needs slicc-kernel >= 1.110.0) to use the
    fork-capable build.* On an older kernel `PYTHON_FORK=true` still runs this
    default binary, so the message names the kernel too.
    `hasattr(os, "fork")` stays `False`.
  - In the fork binary, `os.fork`, `os.waitpid`, threads in a forked child,
    and `get_context("fork")` `Pool`/`Queue`/`Lock` work. The full asyncify
    makes it larger and slower (about +60% size, +35-60% interpreter time).
  - `spawn` stays the default start method in both. Shared ctypes still
    can't be shared across processes, since a fork copies memory.
- From the sysroot: `signal.sigwait`, `sigwaitinfo` and `sigtimedwait` work
  on slicc-kernel ≥ 1.106.2 (homescoop#520), and `select.epoll` masks are
  atomic there. A signal inherited as ignored (`nohup`, `trap ''`) reads as
  `SIG_IGN` from `signal.getsignal` on slicc-kernel ≥ 1.108.0 (homescoop#740).
- **Kernel conditions.** -24's lift of the 256-named-semaphore limit holds
  only on slicc-kernel ≥ 1.102.2 (#770/#773). On 1.100.x a process still
  stops at about 250 (homescoop#698). The `engines` floor (≥ 1.195.29 since 3.15.2-2, ≥ 1.122.3 since
  3.15.0-2, ≥ 1.120.0 since 3.14.2-28, ≥ 1.100.0 before) is enforced from slicc-kernel 1.106.2 on (slicc-kernel#797/#806): those kernels
  refuse the commands on an older kernel. Kernels before 1.106.2 install the
  package without a warning, and there `fcntl` locks aren't real below
  1.100.0 (homescoop#651).

Since 3.14.2-24 (wasix-sysroot -31):

- `multiprocessing.Manager()` works: `dict`, `list`, `Queue`, `Namespace`,
  `Value` and the other managed objects, also passed to spawned children,
  over an AF_UNIX socket. Up to -23 the first proxy call raised
  `TypeError: str, bytes or bytearray expected, not int`: WASIX's libc
  returned family 0 and no path from `getsockname`, `getpeername` and
  `accept` for every AF_UNIX socket (homescoop#515). `socket.getsockname()`
  of a bound AF_UNIX socket now gives its path, and an unbound one `''`.
- A Manager is what the -23 error for shared ctypes recommends, so that
  advice holds now (homescoop#669). The error also names `Barrier`, which
  keeps its state in shared memory too.
- From the sysroot: `select.poll` reports `POLLHUP` for a registered fd with
  no events whose peer closed, and `POLLERR` for a pipe write end whose
  reader is gone; a process is no longer limited to 256 named semaphores
  (on slicc-kernel ≥ 1.102.2; see -25).

Since 3.14.2-23:

- `multiprocessing.connection`'s `Listener` on an AF_UNIX path closes
  cleanly on every kernel. slicc-kernel before 1.103.1 keeps socket paths out
  of the filesystem (slicc-kernel#753), so the path it unlinks at close was
  already gone, and up to -22 `close()` raised `FileNotFoundError` there. `multiprocessing.Manager()` also
  needs WASIX's libc to return AF_UNIX addresses from `getsockname`, which
  comes with wasix-sysroot -31 in the next release (homescoop#515).
- `threading.get_native_id()` and `Thread.native_id` exist (WASIX's thread id;
  homescoop#587). Up to -22 they were missing or `None`, and
  `scipy.fft.set_backend`/`skip_backend` raised `AttributeError`.
- **Shared memory fails loudly instead of silently** (homescoop#516).
  Processes share no memory here, so nothing written into an `mp.Value`,
  `mp.Array` (with or without a lock) or `SharedMemory` ever reached another
  process, and up to -22 nothing said so.
  - Passing a `Value`, `Array` or other shared ctypes object to a child
    (`Process` arguments, `Pool` initargs) now raises `NotImplementedError` at
    `start()`, naming a Queue, a Pipe or a Manager as the alternatives. Inside
    one process (threads) they work as before.
  - `multiprocessing.shared_memory` raises `ImportError` on import, as on
    upstream WASI builds, and `multiprocessing.managers.HAS_SHMEM` is
    `False`.
  - `multiprocessing.get_all_start_methods()` is `['spawn']`, and
    `get_context("fork")`/`("forkserver")` raise `ValueError`. Up to -22 they
    listed `fork` and `forkserver`, and a fork `Process` failed at `start()`
    with `AttributeError` (no `os.fork`, homescoop#357).

Since 3.14.2-22 the `sqlite3` module uses SQLite's `unix` VFS, with `fcntl`
locks, instead of SQLITE_WASI's default `unix-dotfile`, whose `.lock`
directory no other program saw. Python and the sqlite3 CLI (or another
program) now lock each other out on the same database. Up to -21, a CLI write
during a python transaction went through, and python's commit then failed
with `disk I/O error`.

**-22 needs slicc-kernel ≥ 1.100.0** (`engines`; it was ≥ 1.51.0). Its
`fcntl` locks only reach other processes through slicc-kernel's
`slicc.fcntl_lock` (1.100.0, #722). On an older kernel the libc grants every
lock locally, so two python processes writing one database could lose a row
(homescoop#567); -21's `.lock` directory had kept them apart.

Since 3.14.2-21 (wasix-sysroot -30):

- `multiprocessing` works with the `spawn` start method (the default):
  `Pool`, `Queue`, `Lock`, `Semaphore` and the other synchronisation
  primitives, across processes. Its named semaphores are kept by slicc-kernel
  (≥ 1.99.0). `shared_memory` and shared ctypes (`Value`/`Array`, whatever
  their `lock`) aren't shared between processes, because processes don't
  share memory (an error since -23). The default binary has no `fork` start
  method (no `os.fork`). `PYTHON_FORK=true` selects the fork-capable binary,
  which has fork and forkserver (since -25, above). Neither binary has
  `os.forkpty`/`os.openpty`: WASIX has no ptys.
- `fcntl.lockf`/`fcntl.fcntl` record locks and `os.lockf` go through the libc
  to slicc-kernel (slicc-kernel#722) and hold against other processes, such as
  a second python or the sqlite3 CLI on the same database. On an older kernel
  every lock is granted locally, as before. `fcntl.flock` is still a no-op.

Since 3.14.2-20 (wasix-sysroot -29):

- `select.poll` takes a file descriptor registered with no events. Up to -19
  the call failed with ENOSYS.
- `select.epoll` errors are real: a second `register` is EEXIST and an
  `unregister` of an unregistered fd is ENOENT. Up to -19 both succeeded
  silently. asyncio uses `EpollSelector` on slicc-kernel ≥ 1.95.0 (WASIX
  epoll) and `PollSelector` on older kernels.
- `multiprocessing` had no `_multiprocessing` (fixed in -21).

Since 3.14.2-19 (wasix-sysroot -28):
- signal masks are real: `signal.pthread_sigmask` blocks and unblocks
  through slicc-kernel (≥ 1.88.0), a blocked signal stays pending
  (`signal.sigpending()`) without running its handler or interrupting
  `time.sleep`, and its handler runs once when it is unblocked. Up to
  3.14.2-18 `pthread_sigmask` raised `OSError(0, 'Error')`. Kernels
  before 1.88.0 take wasix-sysroot -28's ENOSYS fallback (its README).
  `signal.sigtimedwait`/`sigwaitinfo`/`sigwait` raise ENOSYS (slicc-kernel#520);
- `sqlite3` (3.54.0 since this release, 3.53.4 before) keeps its compile options; `PRAGMA compile_options` adds `MAX_SCHEMA=10000000`;
- `THIRD-PARTY-NOTICES.md` carries the licence text of every statically
  linked component (see the license paragraph below).

Since 3.14.2-18:
- `ctypes.CDLL(None)` has no `fork` (nor `_Fork`, `__wasi_proc_fork`, …):
  python.wasm no longer exports them (homescoop#296). In 3.14.2-17 calling
  `ctypes.CDLL(None).fork()` crashed the interpreter (a wasm trap): fork needs
  Asyncify on every frame between it and `main`, and ctypes' frames have none.
  `os.fork` stays absent; `subprocess`, `os.posix_spawn` and `os.system` work
  as before.

Since 3.14.2-17 (wasix-sysroot -27):
- `os.utime(path)`, `pathlib.Path.touch()` and everything else that sets a
  file's times to "now" set them to now; up to 3.14.2-16 they set them to
  0 (1970) (wasix-sysroot's broken `utimensat(NULL)`, homescoop#294).
- `os.times()`, `resource.getrusage(RUSAGE_SELF)` and `time.clock`-style
  callers report the process CPU time slicc-kernel keeps; system and
  children's times are 0. Up to -16 they held wall-clock values.
- An empty path is `FileNotFoundError` (`os.stat("")`, `open("")`), as on
  Linux; files have owners on slicc-kernel ≥ 1.59.0 with users on
  (`os.chown`, `os.stat().st_uid`), and `os.access` asks the kernel
  (≥ 1.63.0).
- **A system site directory every user shares:**
  `/usr/local/lib/python3.X/site-packages` (this python's 3.X) is added (with `site.addsitedir`,
  so its `.pth` files run) after python's own site-packages and the py-*
  packages it finds, when it exists. An embedder can drop a `.pth` there once
  for every user. A virtual environment sees it only with
  `--system-site-packages`, as on Linux.
- The py-* discovery cache is per user:
  `${XDG_CACHE_HOME:-~/.cache}/slicc-site/`, never in the package directory
  (which other users cannot write); without a home or a writable cache
  directory there is no cache.
- `pip` and `pip3` are commands (`python3 -m pip`); `pip install --user`
  installs into the user's own site-packages. Native pydata packages
  (numpy, scipy, pandas, matplotlib, pillow, contourpy, kiwisolver) are
  refused with a catalog hint (`_slicc_pip.py`, since 3.15.0-8).
- `python -m venv` takes about half as long: ensurepip runs the package's own
  compiled pip instead of pip from the zipped wheel.

Since 3.14.2-16 (wasix-sysroot -22: the `slicc.libc` marker, no exported
itimer helper):
- ctypes calls variadic C functions (`printf`, `snprintf`, `sscanf`,
  `open(path, flags, mode)`, `fcntl`, `ioctl`, …): our libffi passes the
  variadic arguments the way the wasm32 C ABI does
  (`patches/libffi-wasix-varargs.patch`). As on Apple arm64, set `argtypes` to
  the **fixed** parameters (e.g. `[c_char_p]` for `printf`) and pass the rest
  as typed ctypes values (`c_int`, `c_double`, …); without `argtypes` every
  argument is taken as fixed, which is wrong for a variadic function on wasm32.
  Pass `c_double` for `%f`: ctypes does not promote, and a variadic `c_float`
  raises `RuntimeError: ffi_prep_cif_var failed` (libffi rejects it, as on
  every platform).
  3.14.2-15 could not call them at all ("ffi_prep_cif_var failed").
- Signals during blocking calls follow PEP 475 on slicc-kernel ≥ 1.53.3, which
  answers -22-marked programs with EINTR: a signal whose handler returns does
  not shorten `time.sleep`/`select`/`poll`, and ^C raises `KeyboardInterrupt`
  at once (`cert/signals.mjs`).

Since 3.14.2-15:
- `ctypes` / `_ctypes` (wasix-org/libffi) — needs slicc-kernel ≥ 1.51.0 (#306 /
  #316: `call_dynamic`, `closure_{allocate,prepare,free}`, POSIX `dlopen(NULL)` /
  own path / symlink = running main). On 1.49.0, `import ctypes` raises
  `OSError` (not `ImportError`), so **numpy fails** — see `cert/NEGATIVE.md`.
  `cert/sidemods.mjs` (no PYTHONPATH; discovery) gates the py-* re-pin wave.
  Catalog move to -15 rides with the kernel bump (engines are advisory).
- **py-* packages are found without `PYTHONPATH`.** A package that declares
  `slicc.python.sitePackages` in its `package.json` (py-numpy, py-pandas, …) is
  put on `sys.path` when it is installed in python's own project (npm's
  `node_modules`, or pnpm's, including its `.pnpm` store: a local `pnpm add`)
  or, for pnpm ≥ 11 global installs (`pnpm add -g`, one project per package
  under `$PNPM_HOME/global/v<N>/`), in a sibling global project. It is taken
  only if its `slicc.python.requires` abi/platform match (none: pure Python),
  and if the `wasix-python` it resolves to (Node's lookup from its real
  directory) is this python's exact version, so side modules never mix
  interpreter builds; the first package of a name wins. `python -v` reports
  what was skipped and why. The scan is cached per user in
  `${XDG_CACHE_HOME:-~/.cache}/slicc-site/` (since 3.14.2-17; keyed on the package directories and their
  `package.json` stamps; `-v` always rescans); with the cache, a start costs
  about 2 ms more than with discovery off, and less than the same directories
  on `PYTHONPATH`. As with `PYTHONPATH`, `.pth` files in those directories are
  not run. It runs from `site-packages/slicc-executable.pth`, so a venv sees
  py-* packages only with `--system-site-packages`; `SLICC_PYTHON_DISCOVER=0`
  turns it off. A py-* built for another wasix-python (an exact pin with its
  own nested copy, e.g. py-numpy 2.3.2-7 for 3.14.2-13) is refused until it is
  re-pinned; `python -v` names it.

Since 3.14.2-14 (wasix-sysroot -21):
- `asyncio` subprocess pipes work: `os.fstat` gives a pipe its kernel type,
  `S_ISFIFO` on slicc-kernel with pipe types (#307) and a socket on
  1.47.3-1.48.x, either of which asyncio's pipe transports accept;
- `termios`/`tty.setraw` really switch the terminal to raw mode (^C arrives as
  a byte), and `os.get_terminal_size` and `isatty` answer per descriptor
  (slicc-kernel ≥ 1.48.0; older kernels keep the previous behaviour).

The license is `PSF-2.0 AND GPL-3.0-or-later`, because GNU Readline
(GPL-3.0-or-later) is linked statically: `bin/python.wasm` as a whole is a
combined work distributed under the GPL-3.0-or-later. CPython's PSF-2.0 and
the other linked components' licences are GPL-compatible. If you redistribute
`python.wasm`, or an application that bundles it, the GPL-3.0's terms apply to
it: redistributors pass on the Corresponding Source, which is the homescoop
repository at the release's commit plus the sha256-pinned upstream archives
its recipe lists; homescoop keeps those available. Since 3.14.2-19,
`THIRD-PARTY-NOTICES.md` has every linked component's licence text, not just a
table. Since 3.14.2-13, `time.tzset()` exists and honours POSIX `TZ` rules.
The sysconfig records (`_sysconfigdata*`, `_sysconfig_vars*.json`) carry no
build-machine paths, host compilers or private stub archives.

## Side modules: C++ runtime ABI

Native extensions are `dylink.0` side modules that import the C++ runtime from
`python.wasm`: `libc++`, `libc++abi` and `libunwind` of the pinned
wasix-sysroot's `sysroot-ehpic` (legacy wasm EH, PIC), 2025.9.30-38 since
3.15.0-1. Up to 3.14.2-28 they came from upstream wasix-libc v2026-07-03.1's
`sysroot-ehpic`. Both sets define the same globals (llvm 6bb93a24, identical
`include/c++`), so side modules built against either load into either. That
ABI has:

- `_Unwind_CallPersonality(void *)` and the personality `__gxx_personality_wasm0`;
- a plain global `__wasm_lpad_context` (imported through `GOT.mem`);
- `__cxa_thread_atexit`.

`build.sh` checks all three in the sysroot's archives before linking. Build C++
side modules against that runtime: wasixcc with `WASIXCC_WASM_EXCEPTIONS=legacy`,
`WASIXCC_PIC=yes`, and the sysroot's `sysroot-ehpic/include/c++/v1` headers.
A runtime where `__gxx_wasm_personality_v0(void *)` replaces
`_Unwind_CallPersonality` and `__wasm_lpad_context` is `thread_local` (as
in some earlier wasix-sysroot rebuilds) gives modules that don't load
into this `python.wasm`, and the reverse corrupts memory on the first C++
exception. `test/side-abi.mjs` checks every published py-* side module's
imports against `python.wasm` at build. It fails if one is missing, or if a
`GOT.mem` import resolves to `thread_local` data the side modules were not
built for.

## Acceptance (Wasmer / SLICC)

```text
python -c "import mmap; print('mmap ok')"
python -m pip install --prefix <dir> six   # SLICC: HTTPS via realm proxy + SSL_CERT_FILE
PYTHONPATH=<dir>/lib/python3.15/site-packages python -c "import six"
```

On plain Wasmer without `_ssl`, use a local wheel (`--no-index --find-links`) until openssl/`_ssl` is enabled.

## Virtual environments (slicc-kernel ≥ 1.29.0)

```text
python -m venv v && v/bin/pip install requests && v/bin/python -c "import requests"
```

**Venvs need slicc-kernel ≥ 1.29.0** (`engines` asks for ≥ 1.100.0 since -22, for sqlite's locks; ≥ 1.51.0 before, for `_ctypes`). On older kernels a
venv's `bin/python` and `bin/pip` run as the base interpreter: `v/bin/pip
install` then installs into the **base** package directory, not the venv.

CPython cannot find its own executable here (WASI `stat()` has no permission
bits, so its PATH search never matches), so `_slicc_site.py` sets
`sys.executable` from PATH. Two hooks run it:
`site-packages/slicc-executable.pth` for the base interpreter (a
`sitecustomize` of yours on `PYTHONPATH` cannot switch it off) and the stdlib
`sitecustomize.py` for venvs without system site-packages. A `sitecustomize`
of your own still runs after ours, and `import sitecustomize` returns yours.

`python` and `python3` set `"argv0Path": true`, so slicc-kernel ≥ 1.29.0
(#168) passes a venv's `bin/python` path as `argv[0]`; that is how CPython
finds the venv's `pyvenv.cfg`:

| | slicc-kernel < 1.29.0 | slicc-kernel ≥ 1.29.0 |
| --- | --- | --- |
| `v/bin/python`, `v/bin/pip`, venv console scripts | run as the **base** interpreter (install into, and import from, the base) | run **in the venv** |
| `source v/bin/activate; python …` | base interpreter | in the venv |
| `uv run …` ([`@ai-ecoverse/wasix-uv-shim`](https://www.npmjs.com/package/@ai-ecoverse/wasix-uv-shim)) | in the venv | in the venv |

`sitecustomize.py`, `_slicc_site.py` and `site-packages/slicc-executable.pth`
are the slicc additions (`stdlib/` in the recipe).
