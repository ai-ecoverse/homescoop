## ctypes-structs.mjs: in 3.15.3-12 ctypes passes some structures wrongly by value (3.15.3-13; homescoop#3495; 2027-01-01)

npm `@ai-ecoverse/wasix-python@3.15.3-12`, 62 structures and unions, each called several times in a row:

- **9 with a single number in them** are right in the first call and wrong in every later one. C receives the address of the data instead of the data. `inet_ntoa` for 127.0.0.1 answers `127.0.0.1` once and then another address.
- **19 that are larger than their only member** are wrong from the first call on, also as a return value and in a callback. C receives the data at the address that the first four bytes name, and Python gets zeros back.

The script ends with a wasm trap during the callbacks. `cert/meta.json` `negatives` runs it in CI.

## lock-waits.mjs and pthread-kill.mjs: in 3.15.3-11 thread.join(0) never returns, and a signal for the main thread goes to another one (3.15.3-12; 2026-12-29)

npm `@ai-ecoverse/wasix-python@3.15.3-11`:

- **`cert/lock-waits.mjs`:** the first `Thread.join(0)` doesn't return, and SIGALRM ends python after 20 seconds (status 142). The spec stops there. By hand: waits of 1 ms hung in 8 of 12 loops of 2,000 calls, and ^C during each of the waits raised `KeyboardInterrupt` only when the other thread had ended.
- **`cert/pthread-kill.mjs`** on slicc-kernel 1.227.18: while another thread runs, a signal sent with `signal.pthread_kill` to the main thread is handled although that thread blocks it.

`cert/meta.json` `negatives` runs both in CI.

## kill.mjs: in 3.15.3-10 os.kill always succeeds, and waiting for any child fails while one runs (3.15.3-11; homescoop#3255; 2026-12-25)

npm `@ai-ecoverse/wasix-python@3.15.3-10`: `os.kill` and `os.killpg` return `None` for a process that doesn't exist, for another user's process and for signal 99, and signal 266 arrives as SIGUSR1. `os.waitpid(-1, os.WNOHANG)` raises `ChildProcessError` while a child runs, so the loop that collects finished children ends at once. `os.wait3` and `os.wait4` raise `OSError` with E2BIG and return random numbers as resource usage. The other rows pass. `cert/meta.json` `negatives` runs it in CI.

## exec-environ.mjs, libraries.mjs and sysroot.mjs: 3.15.3-8 starts programs with the old environment, and links ncurses 6.5 and wasix-sysroot -48 (3.15.3-9; homescoop#2991, #2993; 2026-12-23)

## faulthandler.mjs, pytest.mjs and upstream-fixes.mjs: 3.15.3-9 can't turn faulthandler on, and is CPython 3.15.3 without later fixes (3.15.3-10; homescoop#3236; 2026-12-24)

npm `@ai-ecoverse/wasix-python@3.15.3-9`:

- **`cert/faulthandler.mjs`:** `faulthandler.enable()` raises `OSError`. `register()`, `python3 -X faulthandler`, `-X dev` and `PYTHONFAULTHANDLER=1` fail too.
- **`cert/pytest.mjs`:** pytest exits 3 before the first test, with `INTERNALERROR` from `faulthandler.enable()`.
- **`cert/upstream-fixes.mjs`:** everything works, but the rows that show the fixes are the old ones: `checks the name [False, False]`, no length for `Content-Length: 5, 5`, `PYTHONSAFEPATH` not set for pip, and no single pass over the activation scripts.

`cert/meta.json` `negatives` runs all three in CI.

npm `@ai-ecoverse/wasix-python@3.15.3-8` with wasm-bash 5.3.0-29 and wasm-coreutils 9.12.0-19, on slicc-kernel 1.195.29's Node entry (users enforce, as root):

- **`cert/exec-environ.mjs`** fails 43 of 77 rows. python starts with `EXEC_CHANGE=old` and `EXEC_GONE=secret`; the script changes the first, deletes the second and adds a third. `os.execv`, `execl`, `execvp` and `execlp`, and in the fork build `spawnv`, `spawnl`, `spawnvp`, `spawnlp` and `fork` + `execv`, start the new program with `{"EXEC_CHANGE":"old","EXEC_GONE":"secret","EXEC_KEEP":"kept"}`. `subprocess` and `os.posix_spawn(..., None)` do so only after `os.environ.clear()`. The other 34 rows pass, so the script and `/usr/bin/env` work.
- **`cert/libraries.mjs`:** `bzip2 1.0.8, ncurses before 6.6, FTS5 as released`: its libtinfo has `_nc_is_dir_path` but not `_nc_is_path_found`, and `typeof()` of an FTS5 table's own column is `integer`, as in SQLite 3.55.0 without `packages/sqlite3/fts5-cve-fixes.patch`.
- **`cert/sysroot.mjs`:** both binaries' `slicc.libc` section is `wasix-sysroot 2025.9.30-48`, not build.sh's `2025.9.30-49`.

`cert/meta.json` `negatives` runs the first two in CI. `cert/terminals.mjs` is coverage: 3.15.3-8 passes it.

## libraries.mjs, stdlib.mjs and sysroot.mjs: 3.15.3-7 links SQLite 3.54.0, zlib 1.3.1, xz 5.8.4 and wasix-sysroot -47 (3.15.3-8; homescoop#2848, #2810; 2026-12-22)

npm `@ai-ecoverse/wasix-python@3.15.3-7` (sha256 `6a8f5de2…`) with wasm-bash 5.3.0-10 and wasm-coreutils 9.12.0-4, on slicc-kernel 1.195.29's Node entry (users enforce, as root):

- **`cert/libraries.mjs`:** `python.wasm links SQLite 3.54.0, zlib 1.3.1 (header 1.3.1), xz 5.8.4, bzip2 1.0.8`, where 3.15.3-8 has 3.55.0, 1.4 and 5.8.5. `cert/meta.json` `negatives` runs this row in CI. SQLite 3.55.0 is the release that fixes CVE-2026-156327 to -156335; no spec feeds python an input for them.
- **`cert/stdlib.mjs`:** `zlib.ZLIB_RUNTIME_VERSION` is `1.3.1`, not `1.4`.
- **`cert/sysroot.mjs`:** both binaries' `slicc.libc` section is `wasix-sysroot 2025.9.30-47`, not build.sh's `2025.9.30-48`.

`test/libraries.mjs` runs 3.15.3-7 itself, as the other side of each exchange. Its rows are coverage: 3.15.3-7 reads and writes the same data, and its python.wasm passes the same tests of CPython's.

## loop-alarm.mjs, loop-sigint.mjs and loop-sigterm.mjs: 3.15.3-6's busy loops never run a signal handler (3.15.3-7; homescoop#1634; 2026-12-21)

npm `@ai-ecoverse/wasix-python@3.15.3-6` (sha256 `f87dbaf3…`) with wasm-bash 5.3.0-10 and wasm-coreutils 9.12.0-4, on slicc-kernel 1.206.0's Node entry (users enforce, as root). Its command entries set no `loopSignals`, so the kernel runs `python.wasm` unchanged and a signal waits for the loop's next WASI call, which `while True: pass` never makes. Each spec fails at its first row, after its 10 s limit:

- **`cert/loop-alarm.mjs`:** `timeout -s KILL 10 python3 /tmp/loop-alarm.py` ends with rc 137 and no output: `python3: signal.alarm(1) with a handler that raises, around while True: pass, is caught within 10 s on slicc-kernel 1.206.0: rc=137 stdout="" stderr=""`, after 12.1 s.
- **`cert/loop-sigint.mjs`:** the terminal shows `spinning`, then `^C`, and no `KeyboardInterrupt after` line. The terminal is hung up after 10 s: `… within 10 s on slicc-kernel 1.206.0: status null, no "KeyboardInterrupt after" line: "spinning\r\n^C"`.
- **`cert/loop-sigterm.mjs`:** bash's `kill -TERM` reaches python, but the handler never runs, and `timeout -s KILL 10` ends python: `… within 10 s on slicc-kernel 1.206.0: rc=137 stdout="rc=137\n"`.

`cert/meta.json` `negatives` runs these three rows in CI on 3.15.3-6 with this kernel. The same tarball with this release's `package.json`, which sets `"loopSignals": true` on `python3`, `python`, `pip` and `pip3`, passes all three specs on that kernel. The alarm is caught after 1.002 s for `python3`, 1.002 s for `python` and 1.001 s for `PYTHON_FORK=true python3`. `^C` raises `KeyboardInterrupt` after 0.301 s, and the uncaught one prints the traceback and exits 130. The SIGTERM handler runs 0.144 s into the loop. On slicc-kernel 1.195.29, the cert kernel, that tarball also passes the three specs: the kernel ignores the field, and each spec checks there that the loop is not interrupted within 2 s.

## pip-guard.mjs, sysroot.mjs, spawn-attributes.mjs, users.mjs and source-mirrors.test.mjs: 3.15.3-5 refuses every pip --upgrade, links wasix-sysroot -45 and fetches ncurses from one host (3.15.3-6; homescoop#2615, #2606, #2612, #2609; 2026-12-19)

npm `@ai-ecoverse/wasix-python@3.15.3-5` (sha256 `4df73d16…`) with py-numpy 2.5.4-5, py-scipy 1.18.1-4, wasm-bash 5.3.0-10 and wasm-coreutils 9.12.0-4, on slicc-kernel 1.195.29's Node entry (users enforce, as root), with the spec's environment (`PIP_NO_INDEX=1`, `PIP_FIND_LINKS=/home/pgwheels`) and its find-links fixtures (`numpy-2.5.4.tar.gz`, `numpy-1.0.tar.gz`, `scipy-1.18.1.tar.gz`, `scipy-1.0.tar.gz`, plus `numpy-99.0.0.tar.gz` or `numpy-99.0.0-py3-none-any.whl`):

- **`cert/pip-guard.mjs`'s upgrade rows:** the first one, `pip install --upgrade numpy` with no numpy on the find-links, exits 1 with `numpy 2.5.4 is installed (@ai-ecoverse/py-numpy), but pip can't use it: --upgrade looks for a newer copy.` So do `pip install -U numpy`, `pip3 install --upgrade NumPy` and `python3 -m pip install -U numpy scipy` on the fixture with nothing newer than 2.5.4, where pip itself would print `Requirement already satisfied`. The three rows with numpy 99.0.0 on the fixture refuse too, but with `--upgrade looks for a newer copy`, not with the version found. The same run with this release's `_slicc_pip.py` ahead of the zip on `PYTHONPATH` passes all seven. The four up-to-date rows exit 0, with `Requirement already satisfied: numpy in /node_modules/@ai-ecoverse/py-numpy/lib/python3.15/site-packages (2.5.4)` (and scipy's line for the two-package row). The sdist rows give `--upgrade finds numpy 99.0.0, which pip would build from source.`, and the wheel row gives `--upgrade finds numpy 99.0.0, which would replace it.`. `pip install --upgrade "numpy<2"` keeps `this install asks for numpy<2.` there.
- **`cert/spawn-attributes.mjs`'s environment row:** `os.environ["SPAWN_SHELL"] = "caller environment"; os.system('printf "[%s]\\n" "$SPAWN_SHELL"')` prints `[]`. wasix-sysroot -45's `system()` starts the shell with an empty environment.
- **`cert/sysroot.mjs`:** `bin/python.wasm` and `bin/python-fork.wasm` each have one `slicc.libc` section, `wasix-sysroot 2025.9.30-45`, not build.sh's `2025.9.30-47` (the parser, run by a host python on the unpacked tarball).
- **`cert/users.mjs`:** 3.15.3-5's spec asserted uid 1000 and failed in ladder-build 50384080620 (attempt 2) with `cone: [1001, 1001, 1001, [100, 1001], …]` when `isolated.mjs`'s `isopy` held uid 1000. This release's spec takes the ids from `kernel.users.add`'s answer. The package itself is unchanged here.
- **`scripts/test/source-mirrors.test.mjs`'s ncurses test** on 3.15.3-5's recipe.yaml: `ncurses's mirrors:` is empty, since `recipe-env.mjs` exports no `HOMESCOOP_MIRRORS_136d91bc…`. While this was written, mirrors.kernel.org refused connections from here (`curl: (28) Failed to connect … after 75382 ms`). ftpmirror.gnu.org and invisible-island.net both served `ncurses-6.5.tar.gz` with the pinned sha256 `136d91bc…`.
- **`test/pip-guard.test.mjs`'s upgrade test** fails on 3.15.3-5's `_slicc_pip.py`: with an empty index, or one whose newest numpy is the installed 2.5.4, `refusal()` returns the `--upgrade looks for a newer copy` hint, not `None`.

`cert/dns/dns.mjs` is unchanged: this release has to pass it with the sysroot's own mapping instead of `lookup_name_wrap.c`.

## stdlib.mjs, dns/dns.mjs and pip-guard.mjs: 3.15.3-4 links OpenSSL 3.5.9, calls a SERVFAIL a missing name, and lets pinned and --target installs past the pip guard (3.15.3-5; homescoop#2461, #2141; 2026-12-18)

npm `@ai-ecoverse/wasix-python@3.15.3-4` (sha256 `3d3225ff…`) on slicc-kernel 1.195.29, users enforce, with `--soft`:

- **`cert/stdlib.mjs`** fails 3 of 15 assertions. The TLS 1.3 row names `3.5.9`, `ssl.OPENSSL_VERSION` is `OpenSSL 3.5.9 29 Sep 2026`, and `OPENSSL_VERSION_NUMBER` is `0x30500090`, which CPython reads as `OPENSSL_VERSION_INFO` `(3, 5, 0, 9, 0)`.
- **`cert/dns/dns.mjs`** (the extra run, with `cert/dns/meta.json`'s uplink) fails 3 of 10 assertions. `socket.getaddrinfo` and `socket.gethostbyname` of the name the nameserver answers SERVFAIL raise `socket.gaierror` 7, `no address associated with hostname.`, where `socket.EAI_AGAIN` is 2. The other rows pass on 3.15.3-4: the kernel forwards the lookups to `100.100.100.100:53`, NXDOMAIN is the same 7, NOERROR resolves `100.64.7.7`, and once the server answers, the retry resolves `100.64.7.8`. So the kernel already reported the failure, and only the libc lost it.
- **`cert/pip-guard.mjs`**, in a cert directory with only py-numpy 2.5.4-5 and py-six installed: each of the seven new refusal rows fails. `numpy<2`, `NumPy>=1,<2`, `--target`, `--target` of the package requiring numpy, `--ignore-installed` and `--force-reinstall` end in pip's own `ERROR: Could not find a version that satisfies the requirement …` and `No matching distribution found for numpy`, with no hint; on an index, pip would go on to the sdist. `--upgrade numpy` exits 0 with `Requirement already satisfied`. The rows that must stay satisfied (`numpy>=2`, `numpy==2.5.4`, `--prefix`, `--user`) and `--target --no-deps` pass. The same tarball with this release's `_slicc_pip.py` in `lib/python315.zip`, its `.pyc` removed so zipimport compiles the new source, passes every new row. In both runs, the older rows for scipy, pandas, pillow, matplotlib, contourpy and kiwisolver fail (10 assertions), because that cert directory doesn't install them.

These new rows pass on 3.15.3-4 too. They cover behaviour that needed no fix:

- **`cert/isolated.mjs`:** the caller's `-X slicc_home=/tmp/fh/` rows, and `PYTHONHOME=/tmp/fh sudo python3 -I` and `-E` as `isopy`, with `env_keep PYTHONHOME`. Root's python keeps the package's `sys.prefix`, while `sudo python3` without either flag runs the fake `encodings.py`.
- **`cert/sidemods.mjs`'s matplotlib row,** run as a spec with only its block, py-matplotlib 3.11.2-15 and its dependencies installed: `["3.11.2", true, true, true]`.
- **`cert/pip-zip.mjs`'s tag rows (homescoop#2592),** with py-numpy and py-six installed. `sysconfig.get_platform()` is `wasi-0.0.0-wasm32`, pip's platforms are `any` and `wasi_0_0_0_wasm32`, and `pip check` reports exactly `numpy 2.5.4 is not supported on this platform`. pip refuses `hs_tagged-1.0-cp315-cp315-wasix_wasm32.whl` and installs the same wheel tagged `cp315-cp315-wasi_0_0_0_wasm32`.

**The first CI head, 9b1da861 (ladder-build 50384080620, attempt 2):** `cert/users.mjs` failed with `cone: [1001, 1001, 1001, [100, 1001], …]`. `isolated.mjs` runs first and its `isopy` had taken uid 1000. Every other spec passed, `isolated.mjs`, `pip-guard.mjs`, `pip-zip.mjs`, `sidemods.mjs` and `stdlib.mjs` among them. `isolated.mjs` now removes `isopy` and its sudoers file when its sudo rows are done. Locally, on 3.15.3-4, `isolated.mjs` followed by `users.mjs` passes, with cone at uid 1000.

**`lookup_name_wrap.c`:** a test program that calls `gethostbyname`, linked with this build's flags (dynamic-main, PIC, wasix-sysroot 2025.9.30-45) and `-Wl,--wrap=__lookup_name`, has `gethostbyname2_r` and `getaddrinfo` calling `__wrap___lookup_name`, which calls the libc's `__lookup_name`. Without the flag, both call `__lookup_name` directly.

## pip-zip.mjs: 3.15.3-3 has pip unpacked, and its ensurepip doesn't know the zip (3.15.3-4; homescoop#2557; 2026-12-18)

On slicc-kernel 1.195.29, users enforce, with `@ai-ecoverse/wasm-tls-engine` installed:

- **npm 3.15.3-3 (sha256 `739c98b2…`):** `cert/pip-zip.mjs` fails at its first row: `@ai-ecoverse/wasix-python@3.15.3-3: site-packages holds pip as pip-26.3.zip, not unpacked`. Its site-packages is `README.txt`, `pip`, `pip-26.3.dist-info` and `slicc-executable.pth`, 956 files.
- **3.15.3-3 repacked in this release's layout:** `stdlib-zip.py` run by a host CPython 3.15.3, with the new patch's `ensurepip/__init__.py`. It has 48 files and passes all 60 assertions. Among them:
  - pip download over https from the served registry;
  - the upgrade to pip 26.3.1 in the user site and in a venv;
  - certifi's temporary `cacert.pem` (`/tmp/tmp…cacert.pem`) is gone after the run.
- **The same layout with 3.15.3-3's `ensurepip/__init__.py` and `.pyc` (the patch that checks for a `pip-26.3.dist-info` directory):** it fails 2 of 60 assertions with `--soft`. In a venv, ensurepip hands `_run_pip` `["/tmp/tmp…/pip-26.3-py3-none-any.whl"]` without `--ignore-installed`: the bundled wheel without bytecode, not the zip.

## stdlib-zip.mjs and zip-upstream.mjs: 3.15.3-2 has its standard library in 1,456 files (3.15.3-3; homescoop#2557; 2026-12-17)

npm `@ai-ecoverse/wasix-python@3.15.3-2` (sha256 `740ef95d…`) on slicc-kernel 1.195.29, users enforce:

- `cert/stdlib-zip.mjs`: FAIL `@ai-ecoverse/wasix-python@3.15.3-2 has no lib/python315.zip; its standard library is 696 .py files in lib/python3.15`.
- `cert/zip-upstream.mjs`: FAIL `has no lib/python315.zip to copy`.

Both pass on the same tarball repacked into this release's layout: `stdlib-zip.py` run by a host CPython 3.15.3 from the same source tarball on its `lib/python3.15` without `__pycache__`, 1,000 files. With `--soft`, a package with `venv/`, `ensurepip/`, `lib-dynload/README.txt`, `build-details.json` and `LICENSE.txt` moved into the zip, and `os.py`, `site.py` and `importlib/util.py` removed from disk, fails `stdlib-zip.mjs` in 22 of 98 assertions:

- **venv and ensurepip:** each is imported from the zip and has entries in it.
- **build-details.json, LICENSE.txt and lib-dynload/:** each is not on disk and is in the zip. build-details.json raises `FileNotFoundError`, and `license()` falls back to `See https://www.python.org/psf/license/`.
- **The frozen modules:** os's, site's and importlib.util's sources are not on disk, and `inspect.getsource(os.makedirs)` raises `OSError`.
- **Breakage you'd see:** `python3 -c pass` prints `WARN: Could not find the platform standard library directory!`, `ensurepip --version` prints `pip tmpdurqur97pip`, and `python3 -m venv` gives no `bin/activate`.

## dev-split.mjs: 3.15.3-1 ships the build-only files (3.15.3-2; homescoop#2557; 2026-12-17)

`cert/dev-split.mjs` on npm `@ai-ecoverse/wasix-python@3.15.3-1` (sha256 `b2f69a24…`) on slicc-kernel 1.195.29, users enforce: FAIL `@ai-ecoverse/wasix-python@3.15.3-1 still ships include, lib/libpython3.15.a, lib/pkgconfig under /node_modules/@ai-ecoverse/wasix-python/: those are @ai-ecoverse/wasix-python-dev's`. `lib/` is `libpython3.15.a`, `pkgconfig` and `python3.15`, sysconfig's include `/node_modules/@ai-ecoverse/wasix-python/include/python3.15` exists, and `package.json` `files` names `include`. The tarball has 2,719 files; 300 of them are those three paths. The same spec passes on that tarball with the three paths removed and `include` out of `files`, the layout this release's build stages.

## cpython-3153.mjs: 3.15.2-2 has CPython 3.15.2's behaviour (3.15.3-1; 2026-12-16)

`test/cpython-3153-baseline.sh`, a `cert/meta.json` `ci` command, runs `cert/baseline/cpython-3153.mjs` on npm `@ai-ecoverse/wasix-python@3.15.2-2` (sha256 `4c526bad…`) on slicc-kernel 1.195.29. It runs the probe of `cert/cpython-3153.mjs` and asserts what 3.15.2 does, so 3.15.2-2 fails every row of that spec except the controls:

- `pyexpat.EXPAT_VERSION` is `expat_2.9.0`, not `expat_2.11.0`.
- `SimpleCookie()['sid']['path'] = '/; Secure'` is accepted, and `output()` gives `Set-Cookie: sid=v; Path=/; Secure`, an attribute the caller never set. A `;` in `domain` is accepted too.
- `socket.getaddrinfo('127.0.0.1\0.evil.example', 80)` and `getaddrinfo('127.0.0.1', b'80\0x')` return what `getaddrinfo('127.0.0.1', 80)` returns: the host and the port are cut at the null character.
- `site-packages`' pip and `ensurepip.version()` are 26.2.2.
- `lib/python3.15/build-details.json` names 3.15.2, lists the build machine's `.cpython-315-x86_64-linux-gnu.so` first and has no `abi.extension_suffix`.
- Under umask 077, `venv` writes `bin/activate` 0644, the template's mode.

The tarball shows the same without a kernel: `bin/python.wasm` holds `expat_2.9.0` and not `getaddrinfo() host must not contain null characters`, `lib/python3.15/http/cookies.py` has no `Reserved character`, `lib/python3.15/venv/__init__.py` copies the template's mode with `shutil.copymode`, and `lib/python3.15/ensurepip/_bundled` has `pip-26.2.2-py3-none-any.whl`.

The controls pass on both versions: `xml.etree` parses, a `;` in `comment` and a plain `path` are accepted, and `communicate()` sends 256 KiB through `cat` and back. The baseline logs what `communicate(1 MiB, timeout=0.5)` does on 3.15.2-2 and asserts nothing about it; 3.15.3 writes the child's stdin non-blocking during `communicate()` (gh-162016), and the spec requires the timeout before the child's 3 s and stdin blocking again afterwards.

Main's patches on 3.15.3 (ladder-build run 49691948319, this PR's first head): GNU patch applied `cpython-configure-wasix.patch`'s grp/pwd/resource hunk and `cpython-multiprocessing-wasix.patch`'s `_multiprocessing`/`_posixshmem` hunk 159 lines down, to the same lines in the Emscripten case, and `-s` hid it. `build.sh` stopped after configure with `module grp is 'n/a', not yes`. `scripts/test/wasix-python-patches.test.mjs` fails main's `build.sh`, which applies a hunk at an offset without a word, and main's two configure patches, whose module hunks don't start at the WASI case's `WASI) :` line.

## Spawn attributes: 3.15.2-1 versus 3.15.2-2

The CI control runs the same child probe with npm `@ai-ecoverse/wasix-python@3.15.2-1` on slicc-kernel 1.195.29. It checks for these differences: the `start_new_session=True` child keeps the parent's session, `process_group=0` is rejected by the old subprocess wrapper before a child starts, a direct `os.posix_spawn` with `setpgroup=0` keeps the parent group, and neither `setsigmask={SIGUSR1}` nor `setsigmask=()` replaces the parent's SIGUSR2 mask. The probe reads the session and group from the child's `/proc/self/stat` (the WASIX libc's `getsid(0)` is a stub) and the mask from `signal.pthread_sigmask`.

The plain `os.posix_spawn` and `os.system` rows are controls for both versions: the plain child inherits the session, group and mask; the shell evaluates `6 * 7`, prints `42` and exits with status 7. Direct spawns with no flags and with `setsigmask=()` each pass the same explicit environment value to the child. The WASIX `system()` implementation supplies an empty environment on both revisions (#2316), so the shell control tests its command and status, not environment propagation.

## The no-repin guard: the patch-range py-* nest 3.15.0-10 under 3.15.2-1 (3.15.2-1; homescoop#1939; 2026-11-18)

`npm install --package-lock-only` of a stand-in `@ai-ecoverse/wasix-python` 3.15.2-1 with the 21 py-* of main's `cert/meta.json` needsInstall (py-numpy 2.5.4-4, py-cffi 2.1.1-2, …, the patch-range releases) resolves a second python, `node_modules/@ai-ecoverse/<pkg>/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10, under each of the 15 that take wasix-python. With `noRepin: true`, `cert/fixtures/repin.mjs` throws `no-repin cert: … is wasix-python 3.15.0-10, not 3.15.2-1` on that layout, as codex's review of #1932 found (#1939). With this release's needsInstall (the #2151 series repacks) the same install resolves one python, at the top level.

## series-range.mjs: 3.15.0-10 can't read the series range (3.15.2-1; homescoop#1939; 2026-11-18)

`lib/python3.15/_slicc_site.py` from npm `@ai-ecoverse/wasix-python@3.15.0-10`, imported by a host python 3: `_in_range('3.15.0-10', pythonSeries('3.15.0-1'))` is `False`, and so is `_in_range('3.15.2-1', …)`. `_in_range('3.15.0-10', '>=3.15.0-1 <3.15.1')` is `True`. -10's `_in_range` splits the spec at its first ` <` and reads the rest as one version, so ` || ` makes it fail. On 3.15.0-10, a re-pinned py-\* whose python can't be resolved would be refused. `cert/series-range.mjs` expects `True` for this python's own series and agreement with npm semver (`scripts/cert-kernel-floor.mjs` `satisfies`) on every pair.

## 3.15.0-6: the old CPython; two configure hunks on the wrong case (3.15.2-1; #1932; 2026-11-01)

`cert/version.mjs` with the published 3.15.0-6 on slicc-kernel 1.125.0 (`run.mjs --spec version.mjs --users enforce`): FAIL at `python_version vs package.json homescoop.upstream`, `'3.15.0' !== '3.15.2'`.

The spec also requires `_multiprocessing`, `_posixshmem`, `fcntl`, `grp`, `mmap`, `pwd`, `resource` and `termios`. All eight are `MODULE_*_STATE: yes` in 3.15.0-6's `_sysconfigdata`. This case was seen on the source, not on a built package: with 3.15.0's patch line numbers on 3.15.2, `git apply -v` lands `cpython-configure-wasix.patch`'s grp/pwd/resource hunk and `cpython-multiprocessing-wasix.patch` at offset 92, in the Emscripten case, instead of 120, in the WASI case, and `patch -F0` accepts it. No package was built that way, so this assertion has no failing run.

## pip-crypto.mjs: 3.15.0-9 has no fail-fast for the native-crypto packages (3.15.0-10; homescoop#2119; 2026-11-18)

npm `@ai-ecoverse/wasix-python@3.15.0-9` on slicc-kernel 1.189.2 (browser cert, users enforce, `run.mjs --spec pip-crypto.mjs`), with py-cffi 2.1.1-2, py-cryptography 50.0.2-1, py-pynacl 1.6.2-1 and py-bcrypt 5.0.0-1 installed: FAIL.

- **The installed half passes.** pip reads the py-* dist-info, so `pip install cryptography` is `Requirement already satisfied`, and the local wheel that requires all four installs.
- **The plain venv fails.** Its `pip install cryptography` ends in pip's stock `ERROR: Could not find a version that satisfies the requirement cryptography (from versions: none)` / `No matching distribution found for cryptography`, with no `pip cannot install … on WASIX` and no `pnpm add -g @ai-ecoverse/py-cryptography`. With an index, pip would download the sdist and try a Rust build.

The same 3.15.0-9 tarball passes `pip-crypto.mjs`, `pip-guard.mjs` and `sidemods.mjs` once only `lib/python3.15/_slicc_pip.py` is replaced with this release's (its `.pyc` removed). That is the only runtime file this release changes.

## serial/serial.mjs: 3.15.0-8 can't set DTR (3.15.0-9; device access 3e; 2026-11-14)

npm `@ai-ecoverse/wasix-python@3.15.0-8` (wasix-sysroot -40) on slicc-kernel 1.186.0's Node entry, with `/dev/ttyUSB0` and `/dev/ttyUSB1` added by `kernel.devices.add` and answered by `cert/serial/fake-port.js`: FAIL. pip installs pyserial 3.5 in a venv, and `cert/serial/loopback.py` opens the port, writes and reads back `b'hello'`, then fails at `s.dtr = False`: `fcntl.ioctl(self.fd, TIOCMBIC, TIOCM_DTR_str)` raises `OSError: [Errno 28] Invalid argument`. `cert/serial/esp_rom.py` fails the same way at the first line of its classic reset. The fake ports saw only `configure` at 115200, a `flush` of the input and `close`: no `setSignals`. pyserial's open ignores the same EINVAL from its own DTR/RTS setup, so the port opens. 3.15.0-9 is expected to pass on the same kernel in CI; this repo runs browser specs only there.

## pip-guard.mjs: 3.15.0-7 has no pydata fail-fast (3.15.0-8)

On npm `@ai-ecoverse/wasix-python@3.15.0-7` (no `_slicc_pip.py`), `pip install numpy` with `PIP_NO_INDEX=1` and an empty find-links fails with pip's stock `No matching distribution found for numpy` (or `Could not find a version that satisfies the requirement numpy`). The stderr does not mention `Python data tools`, `pydata`, or `pnpm add -g @ai-ecoverse/py-numpy`. With a network index, the same release starts an sdist build (cmake/ninja) for `wasm32-wasix` and looks hung. 3.15.0-8's `cert/pip-guard.mjs` expects the catalog hint instead.

## discovery.mjs's cost bounds catch a start that rescans (3.15.0-6; #1153; 2026-10-22)

`cert/discovery.mjs` now measures discovery against itself without its cache, in the same run, instead of against PYTHONPATH with a 1.1 slack. On npm 3.15.0-5 (slicc-kernel 1.125.0, users enforce, local browser cert) it passes: `a start pays 57 ms for discovery (0.25 of its cost without the cache), 227 ms without its cache`. In earlier local runs the ratio was 0.17 to 0.28.

Proof that it fails a slow discovery: the same 3.15.0-5 tarball with `_slicc_site._cache_path` patched to `return None` (no cache, so every start rescans; repacked locally, `run.mjs --spec discovery.mjs`) fails with `warm discover() 68.4 ms is more than half a cold scan (68.1 ms): the cache does not hit`. Its log has `a start pays 154 ms for discovery (0.98 of its cost without the cache)`, so the start-cost bound (at most 0.5) fails as well.

The old bound, `on <= 1.1 x PYTHONPATH`, failed all three ladder-pr attempts of #1652 run 39729099801 with nothing wrong: on/PYTHONPATH was 1789/1588, 803/710 and 418/378 ms. In those runs discovery's start cost (on minus off) was 583, 138 and 88 ms, against cold scans of 2290, 454 and 296 ms: 0.25 to 0.30 of a scan, so no start rescanned. Those runs didn't measure the new cacheless start.

## 3.15.0-5: -I/-E take the home from a caller's SLICC_PYTHONHOME and the venv from a caller's PATH; memory numbers (3.15.0-6; #1572, #1573; 2026-10-22)

npm 3.15.0-5 on slicc-kernel 1.125.0 (browser cert, users enforce, `run.mjs --spec isolated.mjs`): FAIL. All of it in one assertion:

- `SLICC_PYTHONHOME=/tmp/fh python3 -I ran /tmp/fh's encodings.py (rc 1)`, and the same for `-E`: -5's getpath took the home from that variable under -I/-E, and a caller's value wins over the command's `env`.
- `PATH=/tmp/ev/bin:/usr/bin:/bin python3 -I ran the caller's .pth or ._pth home (rc 0, /tmp/ev /tmp/ev/bin/python3)`, and the same for `python3 -E` and for a `#!/usr/bin/python3 -I` script. slicc starts python with `argv[0]` `python3`, so getpath looked it up on the caller's `PATH`, read `/tmp/ev/pyvenv.cfg` and made `/tmp/ev` the venv, whose site-packages `.pth` ran.
- `cwd /tmp/cv (a pyvenv.cfg), PATH=/tmp/nowhere /usr/bin/python3 -I ran the caller's .pth or ._pth home (rc 0, /tmp/cv)`, and the same for `-E` and for a cwd of `/tmp/cv/bin` (the parent's pyvenv.cfg). With no executable found, getpath looked for `pyvenv.cfg` in the cwd and its parent. The `#!/usr/bin/python3 -I` script from that cwd with the default PATH passes on -5, since -5 then found an executable on PATH.
- `PYTHONEXECUTABLE=/tmp/ev/bin/python3 (a pyvenv.cfg) python3 -I ran the caller's .pth or ._pth home (rc 0, /tmp/ev /tmp/ev/bin/python3)`, and the same for `-E`, the script, and `__PYVENV_LAUNCHER__`: getpath took either variable as the executable without checking -E.
- `PYTHONEXECUTABLE=/tmp/pt/bin/python3 (a python3._pth) python3 -I ran the caller's .pth or ._pth home (rc 1, )`, and the same for `-E`, the script, and `__PYVENV_LAUNCHER__`: the `python3._pth` next to that path became the home, and its fake `encodings.py` ran.
- `python3 -I keeps its discovery cache under a caller's XDG_CACHE_HOME/HOME: ['slicc-site', 'slicc-site/node_modules%@ai-ecoverse%wasix-python']`.
- `the command's argv prefix is ['-c', …], want ['-X', 'slicc_home=/node_modules/@ai-ecoverse/wasix-python/']`.

`PYTHONHOME=/tmp/fh python3 -I`/`-E` already kept the package's prefix on -5 (#1504).

`cert/heap-size.mjs`'s new bound passes on -5 as well: `importing numpy, pandas, scipy and matplotlib takes it to 170.5 MiB: 10.5 MiB of growth for the 10.5 MiB of data of 114 side modules …, and 79.0 MiB more of 1 MiB buffers fit before the memory grows (81.0 MiB in use)`. #1573 changes no code: -5 behaves the same, and what it got wrong was its README ("about 116 MiB … starts without growing the memory") and recipe.yaml's `measured-peak: 116MiB`. The bound fails on 3.15.0-4, where the initial memory was 40 MiB and dlmalloc grew the memory for every allocation, so the same run (`--spec heap-size.mjs`, same kernel) fails with `the imports grew the memory from 59.3 MiB to 118.6 MiB, more than the 10.5 MiB of the 114 side modules' data the loader places above it: the heap did not stay in the initial memory; after the imports -1.0 MiB of 1 MiB buffers fit before the memory grows, want at least 48 MiB` (next to its 40 MiB linked size, as in the -4 entry below).



## 3.15.0-4: -I/-E honour a caller's PYTHONHOME; 40 MiB initial memory on -39 (3.15.0-5; #1504, #1287; 2026-10-21)

npm 3.15.0-4 on slicc-kernel 1.125.0 (browser cert, users enforce), with the published py-* wave of cert/meta.json needsInstall:
- `cert/isolated.mjs`: FAIL `PYTHONHOME=/tmp/fh python3 -I ran /tmp/fh's encodings.py: rc=1`. Its stderr has `FAKEHOME-LOADED`, `stdlib dir = '/tmp/fh/lib/python3.15'`, `sys.prefix = '/tmp/fh'` and `Fatal Python error: Failed to import encodings module`: -4's getpath took any PYTHONHOME under -I/-E.
- `cert/heap-size.mjs`: FAIL `bin/python.wasm links an initial memory of 40.0 MiB, want recipe.yaml wasm.initial-memory 160.0 MiB; memory at start 59.2 MiB, want 160.0 MiB; 48 MiB of 256 KiB buffers grew the memory from 59.2 MiB to 91.0 MiB: malloc does not use the initial memory (after the imports: 118.6 MiB)`. On wasix-sysroot -39, dlmalloc ignores the initial pages, so even startup grows the memory.
- `cert/ctypes.mjs` (its calibration now uses a 256 MiB malloc, since a 64 MiB one fits in -5's initial memory): passes on -4 too, `sbrk_grow_256m=268304384`.

## 3.15.0-3: -I/-E, copied venvs (3.15.0-4; #1144, #1269; 2026-10-20)

On npm 3.15.0-3 (slicc-kernel 1.125.0, Node entry):
- `cert/isolated.mjs`: FAIL `python3 -I: rc=1 Could not find platform independent libraries <prefix>` … `No module named 'encodings'`.
- `cert/venv.mjs`: FAIL `api: rc=1 Could not find platform independent libraries <prefix>` (venv.create's copied bin/python: a bare wasm, started without the command's PYTHONHOME and with `argv[0]` just `python`, so getpath sees `sys.executable = /usr/bin/python` and never reads the venv's `pyvenv.cfg`).
- `test/side-abi.mjs` against the cp315 wave: `py-matplotlib@3.11.2-13 … missing mprotect` (ft2font), and before the weak-import fix `py-scipy@1.18.1-3 … _ZTHN17HighsTaskExecutor25threadLocalWorkerDequePtrE`, a weak undefined TLS-init wrapper (dylink.0 import flags 0x11) that needs no definition.

3.15.0-4 passes all of them.

## 3.14.2-24: one binary, no fork, no sigwait (-25, homescoop#357, #520, #740)

npm's 3.14.2-24 on slicc-kernel 1.110.0's Node entry, with wasm-bash, wasm-coreutils and py-numpy 2.3.2-10, 2026-10-16:
- **`fork-hint.mjs`:** FAIL. `os.fork()` gives the stock `module 'os' has no attribute 'fork'`, and `get_context("fork")` gives `cannot find context for 'fork'`, with no word on how to get fork.
- **`k859/fork.mjs`:** FAIL. -24 ships no `bin/python-fork.wasm` and no `variants`, so `PYTHON_FORK=true` still runs the build without fork, and `os.fork` raises `AttributeError`.
- **`sigwait.mjs`:** FAIL. -24 is on wasix-sysroot -31, whose `sigwait` is ENOSYS.

3.14.2-25 passes all three on 1.110.0. On 1.108.4 it passes every spec but `k859/fork.mjs`, which needs #859.

`sigpipe.mjs` (slicc-kernel#810) and `startsignal.mjs` (slicc-kernel#755) pass with -24 on 1.110.0 as well. They are kernel fixes, and they guard against regressions in either.

## 3.14.2-21: python's sqlite3 locks with a .lock directory the CLI doesn't see (-22, homescoop#513)

`locks.mjs` against the published 3.14.2-21 on slicc-kernel 1.100.0 (Node entry, with wasm-sqlite3 3.54.0-3 as the other process; 2026-10-16): FAIL in its sqlite part. -21's sqlite uses SQLITE_WASI's default `unix-dotfile` VFS, i.e. a `.lock` directory, so it never calls `fcntl` locks. While python holds `BEGIN IMMEDIATE`, the CLI's insert goes through, and python's `commit` then fails with `sqlite3.OperationalError: disk I/O error`. k3mw also saw python's row lost when the CLI held the lock. 3.14.2-22 (`-DSQLITE_DEFAULT_UNIX_VFS="unix"`) gets `database is locked` both ways and keeps rows [1, 2, 4]. Its `fcntl.lockf` part passes on -21 already.

## 3.14.2-20: no multiprocessing, no locks between processes (-21, homescoop#481, #407)

`multiprocessing.mjs` against the published 3.14.2-20 on slicc-kernel 1.100.0 (Node entry, 2026-10-16): FAIL at the Pool, `ModuleNotFoundError: No module named '_multiprocessing'` (CPython's configure marks it n/a on WASI). `locks.mjs`: -20 has `os.lockf` = False, and its `fcntl.lockf` went through a `--wrap=fcntl` no-op stub, so no lock ever reached the kernel.

## 3.14.2-19: select.poll fails on an fd with no events, select.epoll errors look like success (-20, homescoop#394, #443)

`epoll.mjs` against the published 3.14.2-19 (wasix-sysroot -28), on slicc-kernel 1.97.0 and 1.94.0 (Node entry, 2026-10-16): FAIL at its first check.
- **`select.poll`:** with a readable pipe (`POLLIN`) and a second pipe registered with events 0, it raises `OSError: [Errno 52] Function not implemented`. -28's libc `poll` refused the events-0 entry.
- **`select.epoll` on 1.97.0:** registering the same fd twice succeeds, and so does unregistering an fd that isn't registered. -28's `epoll_ctl` returned the errno as its value, which Python reads as success. 3.14.2-20 gives EEXIST and ENOENT.
- **asyncio** echoes over loopback with either version, but with -19 an error from epoll would go unnoticed.

On 1.94.0 (no WASIX epoll), `select.epoll()` is ENOSYS with both versions and asyncio picks `PollSelector`.

## 3.14.2-16: os.utime(p) and Path.touch() set 1970; os.times() is the wall clock (-17, homescoop#294)

`round17.mjs` on slicc-kernel 1.71.1 (Node entry, 2026-10-13), with the published 3.14.2-16 (wasix-sysroot -22):

```text
+ '1100000000 mtime=0 mtime=0'
- '1100000000 now now'
```

`os.utime(p)` reaches the libc's `utimensat(…, NULL)`, which up to wasix-sysroot -26 sent explicit times 0/0. `os.times()` and `resource.getrusage()` mixed wall-clock seconds into the CPU fields. -16 also has no system site directory, keeps the discovery cache in the package directory (cone cannot write it: EACCES, rescanned every start) and has no `pip`/`pip3` commands. With -17's `_slicc_site.py`, `.pth` and commands on -16's interpreter, the rest of `round17.mjs` passes, so only the libc part needs the rebuild.

## 3.14.2-15: ctypes cannot call variadic functions

wasix-org/libffi's WASIX backend returned `FFI_BAD_ABI` from `ffi_prep_cif_machdep_var`, so with `argtypes` naming the fixed parameters every variadic call (`printf`, `snprintf`, `sscanf`, `open(…, mode)`, `fcntl`, `ioctl`) raised `ffi_prep_cif_var failed` (hb2's cert-python-3.14.2-15 probes). Without `argtypes`, ctypes passes every argument as fixed, which on wasm32 is a different call signature than the variadic function has. 3.14.2-16 fixes the first case (`patches/libffi-wasix-varargs.patch`, `cert/ctypes-varargs.mjs`); the second stays wrong by the ABI, as on Apple arm64.

## 3.14.2-15 `_ctypes` / ImportError→OSError (homescoop#110)

**-15 on a kernel without the dlopen(NULL)=main fix (e.g. 1.49.0):**
`import ctypes` raises OSError at ctypes/__init__.py:565
(`pythonapi = PyDLL(None)` → "dlopen() error"). numpy/_core/_internal.py
imports ctypes under `except ImportError`, so `import numpy` fails, and with
it every py-* package that imports numpy (pandas, scipy, matplotlib, …).
Measured in cert/sidemods.mjs, run 38088989164. **-14 is unaffected**
(ImportError, caught).

**Second example — huggingface_hub / `hf`:** **-15 on 1.49.0:** `import ctypes`
raises OSError (`dlopen(NULL)`); hf fails. **-14:** hf fails with
`ModuleNotFoundError` (no `_ctypes`; huggingface_hub 2.2.0's `_terminal.py`
does a bare top-level `import ctypes`).

**Floor:** slicc-kernel **1.51.0** (`engines` `>=1.51.0`, `cert/meta.json`
`kernel` `@ai-ecoverse/slicc-kernel@1.51.0`) — r99's #316 (`dlopen(NULL)` /
own path / symlink = main + `closure_prepare`). npm/pnpm treat `engines` as
advisory, so the catalog moves python to -15 with the kernel bump.
`cert/sidemods.mjs` on ≥1.51.0 gates the py-* re-pin wave.

A homescoop remap of `dlopen(None)` → `bin/python.wasm` was tried and
**rejected** (second PIE load; `Py_IsInitialized` would be 0). Not `_slicc_site`.

## 3.14.2-15 py-* discovery (no PYTHONPATH)

- **3.14.2-14** finds no py-* package by itself: `import numpy` is
  `ModuleNotFoundError` unless `PYTHONPATH` lists every `site-packages`
  (cert/sidemods.mjs set it until -15). With pnpm 12, even that is hard:
  `pnpm add -g a b` makes one global project per package, and the
  transitive py-* (py-numpy under py-pandas, …) are only in each project's
  `.pnpm` store.
- **Not picked up, by design** (cert/discovery.mjs checks the first):
  a py-* whose `wasix-python` (Node's lookup from its real directory) is
  another version, e.g. one built for 3.14.2-13 next to a 3.14.2-15 python
  (`python -v`: "skip …: built for wasix-python 3.14.2-13, this is
  3.14.2-15"); a py-* whose `requires` abi/platform differ; a py-* in
  another (non-pnpm-global) project; a second copy of a name already found.
  Packages in a venv without `--system-site-packages` are not added.
- `.pth` files inside a py-* `site-packages` are not run (as with
  `PYTHONPATH`); no published py-* has one.
- **The re-pin wave must ship with -15.** Published py-* that pin
  wasix-python exactly (py-numpy 2.3.2-7: `3.14.2-13`) bring their own
  nested copy; next to a 3.14.2-15 python, discovery refuses them by design
  (browser cert run 38092730025: "skip @ai-ecoverse/py-numpy 2.3.2-7: built
  for wasix-python 3.14.2-13, this is 3.14.2-15", and numpy was not
  importable without PYTHONPATH). Caret-ranged older py-* resolve to the
  top-level python and are taken. cert/discovery.mjs asserts that refusal,
  then re-pins (fixtures/repin.mjs) for the rest of the cert.
- 5ae7f67d's discover() shadowed its JSON scanner with `_scan()` and
  parsed every package.json through `json.loads` after an exception (works,
  but imports json/re at startup); its cache did not cover the pythons the
  py-* resolved to (a moved nested copy kept a stale refusal). Both fixed.

# Negative proof (wasix-python 3.14.2-10 / -11 venvs)

## 3.14.2-11 (homescoop#157), slicc-kernel 1.30.0's Node entry

- **3.14.2-10** fails the chained-sitecustomize case: `import sitecustomize`
  returns ours, not the user's (#157 b).
  ```
  + '1 /node_modules/@ai-ecoverse/wasix-python/lib/python3.14/sitecustomize.py\n'
  - '1 /home/v/lib/python3.14/site-packages/sitecustomize.py\n'
  ```
- **-11 without `site-packages/slicc-executable.pth`**: a sitecustomize on
  PYTHONPATH shadows the stdlib one and sys.executable stays '' (#157 c).
  ```
  + ' 1\n'
  - '/usr/bin/python 1\n'
  ```
- **-11 without `os.path.abspath`** in `_slicc_site.py`: `PATH=.` in
  /usr/bin gives a relative executable (#157 a).
  ```
  + './python\n'
  - '/usr/bin/python\n'
  ```

**Date:** 2026-10-09
Not in `scripts/ci-certified.json`; venv support needs human cert.

## 3.14.2-9 (no sitecustomize.py)

On a kernel with the slicc-kernel#168 prototype, the first case fails:

```
+ '  True\n'
- '/usr/bin/python /usr/bin/python True\n'
```

## Kernel without slicc-kernel#168

-10 on stock slicc-kernel 1.26.4: the venv's python starts with argv[0]
`python`, so it runs as the base interpreter:

```
+ '/node_modules/@ai-ecoverse/wasix-python/ /usr/bin/python False\n'
- '/home/v /home/v/bin/python True\n'
```

## Spec non-vacuous

Exact sys.prefix/sys.executable strings for base and venv, where pip put
requests (venv site-packages, not the user site, not the base), a console
script and a subprocess inside the venv, and a chained user sitecustomize.

## 3.14.2-18: negative 3.14.2-17 (homescoop#296)

3.14.2-17 (PR #300's artifact, sha256 53318842…) on slicc-kernel 1.77.0's Node entry, 2026-10-14: `ctypes.CDLL(None).fork()` prints `fork 0 1008` once and the process dies with `python: wasm trap: unreachable` (rc 134); `round17.mjs`'s new assertion fails with `['fork', '_Fork', '_fork_internal', '__vfork_internal', '__wasi_proc_fork', '__wasi_proc_fork_env'] False True 3`. `system()` and `popen()` through ctypes work (rc 0).


## 3.14.2-19: negative 3.14.2-18 (homescoop#340, #343)

3.14.2-18 (published, sha256 5ef04fe2…7c06) on slicc-kernel 1.92.0's Node entry, 2026-10-15: `notices.mjs` fails: its `THIRD-PARTY-NOTICES.md` is the 1083-byte table, and every licence text is missing (`CPython incorporated software`, `OpenSSL Apache-2.0`, `zlib`, `bzip2`, `xz 0BSD`, `SQLite`, `GNU Readline GPL-3.0`, `ncurses`, `libffi`, `wasix-libc musl`, `libc++`, …, `GPL combined work`). `stdlib.mjs` fails on `sqlite3.sqlite_version` 3.53.4 against 3.54.0.

`sigmask.mjs` (wasix-sysroot -28) fails on 3.14.2-18 (sysroot -27, slicc-kernel 1.93.0 Node entry): its first `signal.pthread_sigmask(SIG_BLOCK, {SIGUSR1})` raises `OSError(0, 'Error')`, rc 1.

## 3.14.2-22: engines >= 1.100.0 (homescoop#567)

cert-review of #530's first head (05b81d7e) found that on slicc-kernel 1.99.2, which the old `engines` (>=1.51.0) admitted, two python processes on one database lost an acknowledged row. B's insert returned ok, A's commit got `disk I/O error`, and the table ended `[0, 1]`. The cause is that the unix VFS takes `fcntl` locks, and without `slicc.fcntl_lock` the libc grants them locally. `engines` is now `>=1.100.0`. `locks.mjs` no longer accepts local locks (the `PY_LOCKS_LOCAL=1` branch is gone), so on 1.99.2 it fails at `another process got LOCK_EX while this one held it` instead of passing.

## 3.14.2-23: negative 3.14.2-21/-22 (homescoop#515, #516, #587, #621)

The published 3.14.2-21 (npm sha512-JZN9ayQh…) on slicc-kernel 1.100.4's Node entry, 2026-10-16. -22 changes only sqlite's VFS, so it behaves the same here.

- **`mp-listener.mjs` fails at `close()`.** The Client/Listener round trip on the AF_UNIX path works, then `Listener.close()` raises `FileNotFoundError: [Errno 44] No such file or directory: '/tmp/…/listener'`, because the kernel never put the path in the filesystem (slicc-kernel#753; 1.103.1 makes socket paths filesystem nodes, so there -22 closes cleanly too, and the patch is a no-op). The same -21 with `cpython-multiprocessing-unix-listener-wasix.patch` applied to its `connection.py` passes. `multiprocessing.Manager()` fails earlier still, with `TypeError: str, bytes or bytearray expected, not int`: libc's `getsockname` returns `(0, b'')` for AF_UNIX. That part waits for wasix-sysroot -31.
- **`mp-limits.mjs` fails on its first assertion.** Its output on -21:
  ```
  {"methods": ["spawn", "fork", "forkserver"], "start": "spawn", "fork": ["ok", "fork"],
   "forkserver": ["ValueError", "forkserver start method not available"],
   "value": [["ok", 0], 1, [1, 2]], "threads": 400, "shm": ["ok", "psm_3c00c7ba"],
   "has_shmem": true, "executor": [0, 1, 8, 27, 64]}
  ```
  The child's `v.value += 5` and `a[0] = 9` are lost silently (start() and exit 0, the parent still sees 1 and [1, 2]). `shared_memory` imports and creates a segment, and the resource tracker then warns about a leaked shared_memory object at shutdown.
- **`native-id.mjs` fails at its first assertion.** On -21 `hasattr(threading, "get_native_id")` is False, and the scipy part (`scipy.fft.set_backend("scipy")`, py-scipy 1.18.0-11) raises `AttributeError: module 'threading' has no attribute 'get_native_id'` (homescoop#587). With `get_native_id` monkeypatched in, the same scipy calls give fft `[6, -1.5+0.866j, -1.5-0.866j]`, so the rest of the spec doesn't depend on anything else.
- **`sqlite-vfs.mjs` (#621) fails on -21** (unix-dotfile VFS, slicc-kernel 1.102.5 Node entry). The sibling connection can't even read while the first one holds `BEGIN IMMEDIATE`: `select count(*)` raises `sqlite3.OperationalError: database is locked` (rc 1), because the dotfile lock shuts out readers too. Forcing the unix VFS on the same -21 binary (`file:…?vfs=unix`, which -22 made the default) passes every case.

## 3.14.2-24: negative 3.14.2-23 (homescoop#515, #669)

The published 3.14.2-23 (wasix-sysroot -30) on slicc-kernel 1.102.5's Node entry: `mp-manager.mjs` fails at its first step. `getsockname()` of a bound AF_UNIX socket, the client's `getpeername()` and the accept address are all `(0, b'')`, and `mp.Manager()` dies at the first proxy call, rc 1:
```
TypeError: str, bytes or bytearray expected, not int
```
So the advice of -23's shared-ctypes `NotImplementedError` ("use … a Manager") fails too (#669). With `getsockname` patched in Python (what -31's libc does) the same python passes the Manager part, and a Manager `Value(1)` and list passed to a spawned child come back as 6 and `['child']`.

## 3.14.2-26: fcntl.flock (wasix-sysroot -34; 2026-10-17)

`cert/k120/flock.mjs` against the published 3.14.2-25 on slicc-kernel 1.120.2 (Node entry): FAIL. Every lock is granted: `{"rw": "granted", "rw_after_un": "granted", "readonly": "granted", "after_close": "granted", "pipe_other_end": "granted", "pipe_dup": "granted"}`. -25's `build.sh` wrapped `flock` to a no-op (`lock_stubs.c`), so a second process gets `LOCK_EX|LOCK_NB` while the first holds `LOCK_EX`.

## 3.14.2-28: engines floor 1.120.0 for os.mkfifo (homescoop#1018; 2026-10-18)

`cert/mkfifo.mjs` with the published 3.14.2-27 on slicc-kernel 1.108.4, -27's cert kernel, inside its `engines` range `>=1.100.0`: FAIL. `os.mkfifo` exists, since -26 links wasix-sysroot -34's mkfifo, but it raises OSError ENOSYS ("Function not implemented"). The kernel has no `slicc_fs.path_mkfifo` before 1.120.0. -28 declares `>=1.120.0`, and on its cert kernel 1.120.2 the spec passes.

## 3.15.0-1: CPython 3.15.0, SOABI cpython-315 (homescoop#761; 2026-10-18)

`cert/version.mjs` with the published 3.14.2-28 (npm `latest`) on slicc-kernel 1.120.2 (`run.mjs --spec version.mjs`): FAIL at its first assertion, `'3.14.2' !== '3.15.0'`: `platform.python_version()` against 3.15.0-1's `homescoop.upstream`. -28 reports `{"major_minor": "3.14", "soabi": "cpython-314-wasm32-wasix", "suffixes": [".cpython-314-wasm32-wasix.so", ".abi3.so", ".so"], "cache_tag": "cpython-314", "purelib": "…/wasix-python/lib/python3.14/site-packages", "utf8_mode": 0, "text_encoding": "locale", "locale_encoding": "UTF-8"}`: no UTF-8 mode, although the locale encoding is UTF-8 either way. 3.15.0-1 passes on the same kernel. -28's tarball says the same statically: `homescoop.upstream` 3.14.2, `slicc.python` `{"version": "3.14", "abi": "cp314", "soabi": "cpython-314-wasm32-wasix", "stdlib": "lib/python3.14"}`, and its `_sysconfigdata__wasi_wasm32-wasix.py` has SOABI `cpython-314-wasm32-wasix` and EXT_SUFFIX `.cpython-314-wasm32-wasix.so`. So every row after it differs too: cache tag `cpython-314`, `lib/python3.14`, UTF-8 mode 0, and the ABI-gate stand-ins swap (on -28 the cp314 stand-in is the one that's found).

A 3.15.0-1 built without `lib/python3.15/lib-dynload/README.txt` (npm drops the empty directory) prints `WARN: Could not find the platform standard library directory! The Python 'home' directory was set to '/node_modules/@ai-ecoverse/wasix-python/', is this correct?` on stderr at every start: 3.15's getpath added that check, and the commands set PYTHONHOME. `version.mjs` now asserts a start prints nothing on stderr; `build.sh` writes the README.

What 3.15.0-1 changes for the py-\*, and what `sidemods.mjs`, `discovery.mjs`, `native-id.mjs` and `fork.mjs` assert since (cert/fixtures/abi.mjs): every published py-\* with extension modules (py-numpy, py-pandas, py-scipy, py-matplotlib, py-contourpy, py-kiwisolver, py-pillow) requires `cp314`, so on 3.15.0-1 discovery leaves it off `sys.path`, `python -v` prints `slicc discover: skip @ai-ecoverse/py-numpy 2.3.2-10: requires {'abi': 'cp314', 'platform': 'wasix_wasm32'}, this python is cp315/wasix_wasm32`, and `import numpy` is `ModuleNotFoundError` (rc 1, no trap). With -28 the same specs import and run all of them.

`cert/notices.mjs` against #1138's earlier head 4967c552 (3.15.0-1 without the include fix): FAIL. Its THIRD-PARTY-NOTICES.md has no expat notice ("Clark Cooper" 0 times; 3.14.2-28: 2) but the unresolved `.. literalinclude:: ../Modules/expat/COPYING` from 3.15's Doc/license.rst (homescoop#1146, cert-review's repro). `build.sh` now resolves every include from the source tarball and fails if one is left or the expat notice is missing; the spec now wants expat's text and no include directive. 3.14.2-28 passes it.

`cert/stdout-buffer.mjs` (homescoop#1145) covers `cpython-stdout-line-buffer-nonreg.patch`, which no spec exercised. It passes with 3.14.2-28 and 3.15.0-1 alike, since both carry the patch: a pipe is line-buffered and its first line reaches the reader 3 s before python exits.
