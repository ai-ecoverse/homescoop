# Negative proof (wasix-ruby)

## 3.4.13-7: redirections of child programs, and the terminal's name

The `cert` job runs both on 3.4.13-6 (`negatives` in `meta.json`):

- `redirects.mjs`: 7 of 12 rows fail. Our `posix_spawn` path applied the redirections one after the other, so with `out: :err, err: :out` the second one copied the first one's result. Ruby 3 and 4 on macOS pass all 12.
- `ttyname.mjs`, on slicc-kernel 1.232.4: `$stdin.ttyname` is `/dev/stdin`, and a copy of stdout raises an error.

## 3.4.13-6: pipes to and from child programs (homescoop#3405)

`cert/meta.json`'s `negatives` run `cert/pipes.mjs` against the published 3.4.13-5 on slicc-kernel 1.227.33 in CI. Ruby opens its pipes non-blocking, and 3.4.13-5 passes them to the child like that: 18 of the 19 rows fail there, most with "Resource temporarily unavailable" from the child. The row that passes looks at the ends Ruby keeps. A child notices the flag from slicc-kernel 1.196.8 on. On the cert kernel, 1.195.29, 3.4.13-5 passes every row. Ruby 4.0.7 on macOS gets all 19 right.

## 3.4.13-5: shutdown and process groups

`cert/meta.json`'s `negatives` run two specs against the published 3.4.13-4 in CI:

- **`cert/shutdown.mjs`:** `Socket::SHUT_RD`, `SHUT_WR` and `SHUT_RDWR` are 1, 2 and 3, and `shutdown(1)` closes reading, so the peer's reply fails with `Errno::EPIPE`.
- **`cert/process-group.mjs`:** `Process.getpgrp` is 0, `Process.getpgid` of a process is `Errno::EINVAL`, and `trap("KILL")` is accepted.

## 3.4.13-4: Process.kill (#3255), and the fixes for stringio, openssl and Bundler

`cert/meta.json`'s `negatives` run two specs against the published 3.4.13-3 in CI:

- **`cert/kill.mjs`:** `Process.kill` returns 1 for a process that doesn't exist, and `Process.wait2(-1, WNOHANG)` is `Errno::ECHILD` while a child runs, so a loop that collects finished children gets none.
- **`cert/library-fixes.mjs`:** `stringio=false`, `openssl=false`, `bundler=false`: that build doesn't have the fixes.

## 3.4.13-3: debug 1.11.2

`cert/meta.json`'s `negatives` run `cert/rdbg-remote.mjs` against the published 3.4.13-2 in CI. It has debug 1.11.0, as Ruby 3.4.13 does: `rdbg 1.11.0`.

## 3.4.13-2: security fix in json (CVE-2026-54696)

`cert/meta.json`'s `negatives` run `cert/json-io.mjs` against the published 3.4.13-1 in CI. It prints `fix=false`: that build doesn't have the fix.

## 3.4.13-1: Ruby 3.4.13, zlib 1.4, libyaml 0.2.7 (homescoop#2848)

`cert/meta.json`'s `negatives` run two of the new specs against the published 3.4.11-28 in CI:

- **`cert/regexp-search.mjs`:** `index=[nil, nil, nil, nil, nil, nil, nil, 2]`, `rindex=[nil, nil, nil, 0, 3]`, `groups=[3, 5]`, `comment=[true, false, false]`, `code-points=[[true, true, false, false, false]]`, against `[4, 4, 4, 3, 2, 2, 3, 2]`, `[0, 0, 2, 0, 3]`, `[3, 3]`, `[true, true, false]` and `[[true, true, RegexpError, RegexpError, RegexpError]]` on 3.4.13.
- **`cert/yaml.mjs`:** `libyaml=0.2.5`, `[ ? ]` is a `Psych::SyntaxError`, and 1,500 nested sequences parse.

`cert/regexp-case.mjs` isn't in `negatives`. 3.4.11-28 fails it too (3 of 3 runs on slicc-kernel 1.195.29's Node entry), but ends before it prints its results, so there is no output to compare.

## 3.4.11-28: OpenSSL 3.5.10 (homescoop#2461)

The published 3.4.11-27 (npm's tarball, sha256 `c186eaab…4d073`) links wasix-openssl 3.5.9-4.

- **`cert/checklist.mjs`'s OpenSSL row** wants `OpenSSL::OPENSSL_LIBRARY_VERSION` and `OpenSSL::OPENSSL_VERSION` to start with `OpenSSL 3.5.10` and `OPENSSL_VERSION_NUMBER` to be `0x305000a0`. On -27 the same probe prints `OpenSSL 3.5.9`, `OpenSSL 3.5.9` and `30500090`. `cert/openssl-baseline.sh` runs the probe against -27 in CI on every cert run and requires exactly those three lines.
- **`cert/licence.mjs`** wants the notices heading `## OpenSSL 3.5.10 (@ai-ecoverse/wasix-openssl 3.5.10-1), Apache-2.0`. -27's `THIRD-PARTY-NOTICES.md` has `## OpenSSL 3.5.9 (@ai-ecoverse/wasix-openssl 3.5.9-4), Apache-2.0`. `licenceFileErrors` on the unpacked -27 tarball gives that one error and no other, and the baseline requires the same single error.
- `cert/package-meta.mjs` only checks that `homescoop.openssl`, the notices and the library agree, so -27 passes it.

## 3.4.11-26: spawn ignores the requested process group

CI runs the same Ruby probe on slicc-kernel 1.195.29 against both the candidate and the published 3.4.11-26 tarball. On -26 the children started with `pgroup: true` and `pgroup: 0` report the parent’s group rather than their own. The child asked to join a sibling’s group also reports the parent’s group. Requesting a nonexistent group starts a child in that same group instead of refusing the spawn. A spawn with no group option, `false` or `nil` inherits as expected, and `Kernel#system` still runs a child in the inherited group and reports its exit status of 7. The negative control requires those observations; an error launching Ruby or reading the process table does not count.

## File.utime(nil, nil) sets 1970 (published 3.4.11-10, wasix-sysroot -20)

`times.mjs` (homescoop#294): 3.4.11-10's `File.utime(nil, nil, f)` and `FileUtils.touch(f)` call the libc's `utimensat(…, NULL)`, which up to wasix-sysroot -26 sent explicit times 0/0, so the file's mtime becomes 0 instead of now; `Process.times` mixed the wall clock into the CPU fields.

## Gem.ruby is the `#!wasm` marker (published 3.4.11-11)

`launcher.mjs` (homescoop#305): on 3.4.11-11 `Gem.ruby` and `RbConfig.ruby` are `…/wasix-ruby/bin/ruby`, the 7-byte `#!wasm` marker, so `system(Gem.ruby, "-e", "exit 3")` gives 127 (`true /node_modules/@ai-ecoverse/wasix-ruby/bin/ruby 127` against `true /usr/bin/ruby 3`), and a RubyGems-installed executable (shebang `#!…/bin/ruby`) gives "bad interpreter". Checked on slicc-kernel 1.71.1 and 1.92.0.

## 3.4.11-13: negative 3.4.11-12 (wasix-sysroot -28)

3.4.11-13 is a rebuild on wasix-sysroot -28. Ruby has no signal-mask API, so the libc's real masks are not observable from Ruby. The -28 behaviour itself is the sysroot's cert (r28/r28w). On 3.4.11-12 (#368's artifact, sha256 a2efdbf4…, slicc-kernel 1.93.0 Node entry), `sysroot28.mjs` traps 20 of 20 too and fails on the toolchain record (`wasix-sysroot 2025.9.30-27|wasix-sysroot 2025.9.30-27`). The other specs are the regression run of MRI on the -28 libc.

## 3.4.11-14: flock without the patch; negative 3.4.11-13 (wasix-sysroot -28)

- **flock.mjs** without `patches/flock-wasi-noop.patch`: a ladder-build dispatch (publish=false, run 38867541728, sha256 `a86db77d…`) of a scratch branch that deletes the patch, run on slicc-kernel 1.93.0's Node entry, 2026-10-16. It fails at the first case, rc 1: `-e:1:in 'File#flock': Invalid argument @ rb_file_flock - /tmp/flock-direct (Errno::EINVAL)`. In real use, `bundle install --local` says `There was an error creating /tmp/bi/vendor/bundle/ruby/3.4.0/bundler.lock. The underlying system error is Errno::EINVAL: Invalid argument @ rb_file_flock`, and `gem install --local` of the cached rake says `ERROR: While executing gem ... (Errno::EINVAL) Invalid argument @ rb_file_flock - /tmp/gi/bin/rake.lock`. With the patch, the same tree (ladder-pr's 3.4.11-13-on-sysroot-30 build for #563) passes, as does the published 3.4.11-13.
- **locks.mjs** on the published 3.4.11-13 (slicc-kernel 1.100.3 and 1.93.0): rc 1, `uninitialized constant Fcntl::F_GETLK (NameError)`. sysroot -28's headers define no record-lock commands, so ruby's fcntl extension has none.
- **launcher.mjs**'s load-path case on 3.4.11-13 gives `6`: RUBYLIB names `lib/ruby/site_ruby/3.4.0`, `site_ruby/3.4.0/wasm32-wasi`, `vendor_ruby/3.4.0` and `vendor_ruby/3.4.0/wasm32-wasi`, none of which is in the tarball. With RUBYLIB set to the two existing directories, `ruby -rirb -e 1` makes 6,637 WASI calls instead of 7,901 (`SLICC_WASI_STATS=1`, slicc-kernel 1.100.3's Node entry).
- **sysroot28.mjs**'s toolchain record expects -30. 3.4.11-13 says `wasix-sysroot 2025.9.30-28|wasix-sysroot 2025.9.30-28`.

## 3.4.11-15: the engines floor (homescoop#552)

`locks.mjs` against the published 3.4.11-14 on slicc-kernel 1.100.3's Node entry, 2026-10-16: FAIL at `engines.slicc-kernel is >=1.100.0 … : >=1.44.0`. -14 admitted kernels without `slicc.fcntl_lock`, where every lock is granted locally. With -15's manifest over the same files, the spec passes (real locks: child EAGAIN, F_SETLKW waited). The spec has no local-answer branch any more, so it also fails on a kernel before 1.100.0.

## bundle exec (homescoop#379, 2026-10-16)

`cert/bundle-exec.mjs` with the published 3.4.11-15 on slicc-kernel 1.100.3: FAIL, rc 1, because `/usr/bin/ruby` is a 0-byte command entry (slicc-kernel#762) and every `bundle exec ruby` warns `/usr/bin/ruby is empty`. On 1.106.2, the cert kernel now, the same binary passes, as does 3.4.11-16 (a packaging-only README release) with all twelve specs. The fix is the kernel's; the spec pins it.

## 3.4.11-17: File#flock excludes other processes (homescoop#578, 2026-10-16)

`cert/flock.mjs` against the published 3.4.11-16 (sha256 of npm's tarball, slicc-kernel 1.106.2, users enforce): FAIL at the first case, `same=0 0 0 0 | child=0 0 | unlock=0 | blocking=0:at-once | shared=0:0 0 | readonly=0:0`. While the parent holds `LOCK_EX`, the spawned child gets 0 for `LOCK_EX|LOCK_NB` and `LOCK_SH|LOCK_NB`, its blocking `LOCK_EX` returns at once, and a writer gets in beside a shared holder and beside a read-only `LOCK_EX`. #578's `IO.popen` one-liner prints `0` (Linux: `false`), and a second `bundle install` on the same bundle path takes `bundler.lock` while another process holds it (`held, bundle-try, bundle-got 0, released`). `patches/flock-wasi-noop.patch` answered every `flock` with 0. 3.4.11-17 (`patches/flock-wasi-fcntl.patch`) passes all of it, as root and as cone, and the other twelve specs pass on the same build (wasix-sysroot -32).

What it still can't exclude: `flock` on something that isn't a regular file (a pipe, a terminal, `/dev/null`, a directory) is granted and excludes nobody, since slicc-kernel keeps record locks on regular files only (ai-ecoverse/slicc-kernel#757). `LOCK_EX` on a read-only handle is a read lock, so two of them are both granted (homescoop#758's pattern): open a lock file for writing to exclude. And these are fcntl semantics: a second handle on the file in the same process isn't refused, and closing any handle on it drops the process's lock.

## 3.4.11-18: libc flock (wasix-sysroot -34; 2026-10-17)

The new pipe row of `cert/flock.mjs` against the published 3.4.11-17 on slicc-kernel 1.120.2 (Node entry): FAIL, `0 0 0`. -17's whole-file fcntl emulation (`patches/flock-wasi-fcntl.patch`) grants every lock on something that isn't a regular file, so a pipe's read end gets `LOCK_EX|LOCK_NB` while its write end holds `LOCK_EX`. -18 (libc's flock, per open file description) gives `0 false 0`, as Linux does. That fixes the non-regular-files gap noted above (#578, #854).

## 3.4.11-20: inputs by version (homescoop#637, #1045, #989; 2026-10-18)

- **#637, `package-meta.mjs`:** the published 3.4.11-19 on slicc-kernel 1.120.2 under users enforce fails 2 of 6 assertions. `homescoop.openssl` is `linked against /home/runner/work/homescoop/homescoop/packages/wasix-ruby/work/deps/wasix-openssl/package (OpenSSL 3.x; …`, and it's the one package.json string holding a build path. The same tarball with only that string set to what 3.4.11-20's build.sh writes (`@ai-ecoverse/wasix-openssl 3.5.9-4 (OpenSSL 3.5.9; …`) passes: it agrees with the notices' `## OpenSSL 3.5.9 (@ai-ecoverse/wasix-openssl 3.5.9-4)`, and `OPENSSL_LIBRARY_VERSION` is `OpenSSL 3.5.9`.
- **#1045:** the checklist's zlib and openssl rows name `wasix-zlib 1.3.1` / `wasix-openssl 3.5.9` without a build number. `package-meta.mjs` checks the build against the notices.
- **#989:** fixed by 3.4.11-18. It raised `engines.slicc-kernel` to `>=1.120.0` and the cert kernel to 1.120.2, which has `slicc.flock`, and updated `sysroot28.mjs` to -34. `flock.mjs` passes on 3.4.11-18 and -19. What was left: `cert/meta.json` still had a `patches/flock-wasi-fcntl.patch` entry for a file that's gone, and `recipe.yaml`'s comment still described it. Both are removed.


## 3.4.11-21: bundled C-extension gems, interruptible locks, load path, rbconfig (homescoop#596, #869, #597, #1114; 2026-10-20)

Against the published 3.4.11-20 on the cert kernel slicc-kernel 1.132.1, users enforce, `--spec bundled-gems.mjs --spec flock-interrupt.mjs --spec launcher.mjs --spec package-meta.mjs --spec sysroot28.mjs`:
- **#596, `bundled-gems.mjs`:** FAIL, 11 of 11 assertions. `require "bigdecimal"` warns `bigdecimal is not part of the default gems starting from Ruby 3.4.0` and raises `cannot load such file -- bigdecimal (LoadError)`. `gem list` has no bigdecimal, racc, nkf, syslog, debug or rbs, because build.sh deleted their `ext/` and rbinstall skipped each gem.
- **#869, `flock-interrupt.mjs`:** on -20 the first row's `Timeout.timeout(1) { flock(LOCK_EX) }` doesn't return until the holder exits (3 s). A first draft of the spec left the timed-out handle open, and it then took the lock, so the next row waited for ever (the harness gave up after 120 s). The committed spec closes every handle, so -20 reports `late` for each interrupt row instead of hanging.
- **#597, `launcher.mjs`:** -20's `$LOAD_PATH` has 8 missing `/nonexistent-ruby-prefix/...` directories (the issue's list). The new assertion expects none.
- **#1114, `package-meta.mjs`:** -20's `RbConfig::CONFIG` has 9 values holding `/home/runner/work/homescoop/homescoop/packages/wasix-ruby/work/...` (`configure_args`, `CPPFLAGS`, `LDFLAGS`, `DLDFLAGS`, `MAINLIBS`, `LIBS`, `CC_VERSION_MESSAGE`, ...). -21's build.sh names the tree `/nonexistent-ruby-build` and fails if a build path is left.
- **`sysroot28.mjs`:** expects wasix-sysroot 2025.9.30-39 from PRESTAGE.md and THIRD-PARTY-NOTICES.md. -20 says -34.
- **#1013:** fixed in 3.4.11-18 and -20. `locks.mjs` asserts a floor of at least `>=1.100.0` by number, and `cert/meta.json` has no `flock-wasi-fcntl.patch` entry. -21 also rewrites the `cert/flock.mjs` row that still described fcntl record locks.

## 3.4.11-22: the gems' executables on PATH (homescoop#1390; 2026-10-21)

`cert/gem-executables.mjs` against the published 3.4.11-21 (npm's tarball, sha256 `e025bd81…a075d`) on the cert kernel slicc-kernel 1.132.1, users enforce: FAIL at the first row, `rdbg (from the debug gem) runs by name from bash (homescoop#1390): rdbg --version: rc=127 bash: line 1: rdbg: command not found`. -21's `bin/` has only ruby, gem, bundle, bundler, rake, irb and erb, and its `slicc.commands` only ruby, gem, bundle, rake, irb and erb, so rbs, racc, typeprof, rdoc, ri, syntax_suggest and bundler aren't commands either. The same tarball with -22's binstubs in `bin/` (build.sh's generator run over its gemspecs) and -22's `slicc.commands` passes every row: `rdbg 1.11.0 | rbs 3.8.0 | racc version 1.8.1 | typeprof 0.30.1 | 6.14.0 | ri 6.14.0 | syntax_suggest 2.0.3 | Bundler version 2.6.9`, racc's calculator gives 14, and syntax_suggest and `rbs validate` pass.

## 3.4.11-23: ri data, and #1017's coverage rows (homescoop#1622, #1017; 2026-10-22)

- **#1622, `cert/ri.mjs`:** against the published 3.4.11-22 (npm's tarball) on the cert kernel slicc-kernel 1.132.1, users enforce: FAIL at `the package ships ri data in /node_modules/@ai-ecoverse/wasix-ruby/share/ri/3.4.0/system`, since -22 was configured with `--disable-install-doc --disable-install-rdoc` and has no `share/`; `ri String#upcase` says `Nothing known about String`. The same -22 tarball with -23's `share/ri/3.4.0/system/ri.pack` (build.sh's generator over the 3.4.11 source) and `patches/rdoc-ri-pack-wasi.patch` applied to its `lib/ruby/3.4.0/rdoc/store.rb` passes every row: String#upcase, Integer#digits, JSON.parse and Gem::Specification are documented, `ri --list` has 1,388 lines, and an unknown name still exits 1 with `Nothing known about`. A first draft that shipped the ri data unpacked (15,416 files in the directory) passed its rows too, but the cert's install took 4 min 20 s instead of under 30 s, which is why -23 ships it packed and the spec asserts the one file.
- **#1017, `cert/bundled-gems.mjs`'s Bundler row:** on the published 3.4.11-20, `bundle install --local` with bigdecimal, racc and nkf in the Gemfile fails, rc 3, `Could not find gem 'bigdecimal' in locally installed gems.` -22 (and the -23 preview above) pass, as root and as cone.
- **#1017, `cert/flock-interrupt.mjs`'s second program:** on 3.4.11-20, `timeout-sh=Timeout::Error:late | raise-flock=locked:prompt | sh-waits=0:waited | raise-setlkw=ArgumentError:raised:late` instead of all prompt with the ArgumentError landing in the thread blocked in `File#flock`. -22 passes.
- **#1017, `cert/gem-executables.mjs`'s rdbg, typeprof and rdoc rows:** on 3.4.11-21 rdbg isn't a command (the first row, rc 127). -22 passes, as root and as cone.
- **Review round (Grok, review 5610130776), `cert/ri.mjs`'s page and corrupt-pack rows:** with the first patch (head da84011e) the same preview fails at `ri ruby:README.md`: rc 1, `missing file …/system/./page-README_md.ri for README.md (RDoc::Store::MissingFileError)`, because `page_file` puts `./` in front of a root page and the lookup didn't normalise it. The first patch also took the index length and each entry's offset and length as given, so a truncated pack, a 2^62-byte index length, a 2^40-byte entry or an entry past the end of the file was read as is. -23's patch looks up `File.expand_path` keys and refuses the whole pack (ri then reports `Nothing known about`) unless the index and every entry lie inside the file, with at most 16 MiB each. build.sh also checks the five corrupt packs.

## 3.4.11-24: gem install writes ri data (homescoop#1675; 2026-10-22)

`cert/gem-ri.mjs` against the published 3.4.11-23 (npm's tarball, sha256 `3657788d…8dadd9`) on the cert kernel slicc-kernel 1.132.1, users enforce: FAIL at the first row, as root: `gem install --local --document ri frob-0.1.gem` exits 0 with only `Successfully installed frob-0.1` and `1 gem installed`, no `Installing ri documentation for frob-0.1`, and (the issue's repro) `$(gem env gemdir)/doc` stays empty and `ri -T Frob#twiddle` says `Nothing known about Frob`. RubyGems 3.6.9's `rubygems/rdoc.rb` registers no `done_installing` hook for rdoc 6.14.0, which as a default gem has no `rubygems_plugin.rb` to register one. The same -23 tarball with `patches/rubygems-rdoc-hook-wasi.patch` applied to its `lib/ruby/3.4.0/rubygems/rdoc.rb` passes every row of `cert/gem-ri.mjs`, as root and cone, and the other 18 specs (ri.mjs's corrupt-pack rows among them) pass on it too, 4 min 54 s for the whole run. With `patches/rubygems-no-document-default-wasi.patch`'s `operating_system.rb` added (ri opt-in, after the timings in the README), the whole run passes again, gem-ri.mjs's plain-install and `~/.gemrc` rows included. On -23 a plain install writes no ri either, so those two rows alone don't separate -23 from -24; the `--document ri` rows do.

## 3.4.11-25: Ruby's licence files, and a sized heap (homescoop#1878, #1881; 2026-10-25)

Both specs against the published 3.4.11-24 (npm's tarball, sha256 `4d442290…38a732`) on the cert kernel slicc-kernel 1.132.1, users enforce (`run.mjs --package wasix-ruby --tarball ai-ecoverse-wasix-ruby-3.4.11-24.tgz --spec licence.mjs --spec stress.mjs`): `cert-run: FAIL wasix-ruby fail`.

- **#1878, `cert/licence.mjs`:** FAIL at `package.json files[] lists LEGAL: ["README.md","LICENSE","THIRD-PARTY-NOTICES.md","bin","lib","share","PRESTAGE.md"]`. build.sh called `homescoop_stage_license "$SRC/COPYING" "$SRC/BSDL"`, which copies only the first file that exists, so -24's `LICENSE` is `COPYING` alone and `BSDL` (the alternative licence `COPYING` points to) is missing; the fallback call that names `LEGAL` never ran. `licenceFileErrors` on the unpacked -24 tarball: `LICENSE` lacks `==> COPYING <==`, `==> BSDL <==`, `Copyright (C) 1993-2013 Yukihiro Matsumoto. All rights reserved.` and the binary-redistribution sentence; `LEGAL is not in the package`; `THIRD-PARTY-NOTICES.md` lacks the `## Ruby 3.4.11 bundled third-party code (upstream LEGAL)` section and all 18 LEGAL phrases. 3.4.11-25's local build passes it, and build.sh prints `ruby-notices: PASS …` (on the pinned ruby-3.4.11.tar.gz) and stops when `COPYING`, `BSDL` or a LEGAL entry is missing.
- **#1881, `cert/stress.mjs`:** FAIL at `boot: ruby links the 96 MiB initial heap (recipe.yaml wasm) and its startup mmap regions add at most 32 MiB above it (wasi-emulated-mman maps with sbrk): VmSize 58240 kB`. -24 links the default 12.75 MiB, and its rows grow the memory to 56.9 MiB (`ruby -e`), 107 (stdlib), 74.1 (gem install), 74.9 (ri) and 60.7 MiB (irb). The grow row had 0 traps on -24 too: it also has wasix-sysroot -40's malloc refresh, and the trap (slicc-kernel#1172) is a race, so the spec's negative is the sizing. 3.4.11-25's local build (sha256 `6ca27f61…2d838f`) passes all 21 specs under users enforce: every typical row stays at the 126.8 MiB that `ruby -e` starts with (96 MiB of initial memory plus 30.75 MiB of Ruby's startup `mmap` regions, which wasi-emulated-mman takes with `sbrk`), and the 8-thread row grows to 326.2 MiB with 0 traps.
- **How it was measured:** two local builds of 3.4.11-25 with `scripts/wasm-refresh-malloc.c` linked in (`-Wl,--wrap=malloc,calloc,realloc,aligned_alloc,posix_memalign,memalign` through `WASIXCC_LINKER_FLAGS`, the object in the stubs archive), one at 12.75 MiB and one at 128 MiB of initial memory, and `WASIX_RUBY_HEAP_MEASURE=1` `stress.mjs` with `HOMESCOOP_WASM_PEAK`. On the 128 MiB build malloc's highest block end was 24 MiB (`ruby -e`), 76.1 (stdlib), 40.5 (gem install), 44.3 (ri) and 28 MiB (irb), while VmSize was 158.75 MiB in every row, so the memory above the initial heap isn't malloc's. The measurement link isn't in the published build.
