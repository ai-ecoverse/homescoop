# Negative proof (wasi-quickjs)

## 0.19.0-3: built with wasi-sdk 35 (homescoop#3283, 2026-12-31)

A toolchain change only: the same source, patches and path lookup. `qjs.wasm`
is 4 KB larger and imports one more WASI function, `fd_filestat_get`; its
exports are the same. 0.19.0-2 fails `cert/notices.mjs`, which reads the
wasi-sdk's version from the licence file, and passes every other spec.

## 0.19.0-2: recursion through C (0006), 2026-12-24

The published 0.19.0-1 fails `reentry.mjs` in the browser (`negatives` in
`meta.json`). At the default 256 KiB, endless recursion ended the process
through a getter in one run, and through `valueOf`, `Symbol.toPrimitive` and
`new` in another; at 280 KiB a getter always does. On Node it passes, because
the engine's stack is larger there.

The largest `--stack-size` in Chromium at which endless recursion still
throws, for 38 kinds: 320 KiB or more with 0006. 0.19.0-1 had 240 for a
getter and 272 for `toString`, `new`, generators and `replace` callbacks.

## 0.19.0-1: QuickJS-NG 0.19.0, 2026-12-24

The published 0.18.0-4 fails `release.mjs` in four or five rows (`negatives` in
`meta.json`). Upstream's own tests and test262 (81,827 runs, the files
that need no host object or threads) ran on both builds: no test262 run fails
only in 0.19.0, and 28 failed only in 0.18.0.

## 0.18.0-4: / below a folder that can't be listed (homescoop#2953), 2026-12-23

The published 0.18.0-3 fails `root-names.mjs`, 36 of 150 rows, on slicc-kernel
1.196.0 and 1.221.0: as a user in `/qjsshut/sub` with `/qjsshut` root's and
mode 711, and `PWD` empty, `/`, `/tmp` or a missing folder, `os.getcwd()` is
`/`, and reading, writing, renaming or removing `/name` uses the working
directory's file, with no error. CI runs this (`negatives` in `meta.json`).
Patch 0001, named below, is gone: `scripts/wasi-libc-paths.sh` does its work.

## 0.18.0-3

**Date:** 2026-12-21. slicc-kernel 1.206.0 (the root `package.json` pin),
users `enforce`, with wasm-bash 5.3.0-23, wasm-coreutils 9.12.0-15 and
slicc-jsh 0.64.0. The real build (`scripts/host-run.sh wasi-quickjs`,
`qjs.wasm` sha256 `c28b9f10…`, 11 pages of initial memory) passes all 19
runs of `test/node-kernel.mjs` locally, and the PR's CI cert job (Chrome
Headless Shell 160.0.8195.19) passes every spec in the browser.

- **0.18.0-2 from npm** (0001 to 0004, not 0005; `qjs.wasm` sha256
  `e7b910d3…`, which the PR's base rebuilds byte for byte) with this PR's
  `deep-*.mjs` specs. In the browser, `cert/meta.json` `negatives` runs
  each spec in CI and expects its first row to end the process
  (`deep eval (0005): rc=70`, `deep bound functions (0005): rc=70`,
  `deep proxies (0005): rc=70`, `deep flat (0005): rc=70`,
  `deep bjson (0005): rc=70`). On Node:

  | spec | `createNodeKernel()` | `{ blocking: 'async' }` |
  | --- | --- | --- |
  | `deep-eval.mjs` | FAIL: 1,000 nested arrays `returned` | FAIL: rc=70 |
  | `deep-bound.mjs` | FAIL: rc=70 (`call` threw, `new f()` trapped) | FAIL: rc=70 |
  | `deep-proxy.mjs` | pass | FAIL: rc=70 (after `get` and `set` threw) |
  | `deep-flat.mjs` | pass | FAIL: rc=70 |
  | `deep-bjson.mjs` | FAIL: `bjson.write` of 10,000 nested arrays `returned` | FAIL: rc=70 |

  ```text
  AssertionError [ERR_ASSERTION]: deep eval (0005): rc=70
  --- stderr
  RangeError: Maximum call stack size exceeded
      at wasm://wasm/0041b58a:wasm-function[825]:0xab9bd
  ```

  The sync host's stack is big enough for 0.18.0-2's limit on proxies and
  `flat`, so only the browser and the async host show those. At 0.18.0-2's
  ratios QuickJS's check fires only after 0.75 to 3.3 MB of the engine's
  stack, and never for `new` through bound functions, which takes almost
  no linear memory.

- **Depths.** A temporary probe spec in the PR's CI cert job found, for
  each construct, the first depth that does not return, on 0.18.0-2 (in
  its negatives run, twice, with the same results) and on this build, in
  Chromium; the native column is QuickJS-NG 0.18.0's own `qjs
  --stack-size 256` on macOS arm64. 0005's reservations were sized from
  the 0.18.0-2 column, so that each construct throws at 56% to 67% of it
  (JS calls, which 0003 tuned, throw at about 70% of theirs):

  | construct | native, 256 KiB | 0.18.0-2 in Chromium | 0.18.0-3 |
  | --- | --- | --- | --- |
  | brackets, parentheses, calls, member brackets, object literals | 222 to 232 | trap at 342 to 350 | 208 to 210 |
  | templates | 188 | trap at 320 | 200 |
  | function expressions | 87 | trap at 142 | 85 |
  | arrow functions | 952 | trap at 1,240 | 772 |
  | function declarations | 600 (SyntaxError) | 1,024 (SyntaxError) | 864 (SyntaxError) |
  | unary operators | 2,688 | trap at 4,512 | 2,704 |
  | ternaries | 1,792 | trap at 3,168 | 2,032 |
  | blocks | 704 | trap at 1,296 | 864 |
  | `if` | 1,152 | trap at 1,808 | 1,016 |
  | bound call | 248 | trap at 808 | 468 |
  | bound `new` | 1,360 | trap at 1,536 | 1,024 |
  | bound `instanceof` | 202 | trap at 544 | 334 |
  | proxy `get` | 628 | trap at 1,920 | 1,176 |
  | proxy `set` | 904 | trap at 544 | 334 |
  | proxy `has` | 3,264 | trap at 2,544 | 1,648 |
  | proxy `deleteProperty` | 1,360 | trap at 1,680 | 1,096 |
  | proxy `ownKeys` | 182 | 412 | 356 |
  | proxy `apply` | 230 | 684 | 512 |
  | proxy `construct` | 372 | trap at 1,024 | 608 |
  | proxy `getOwnPropertyDescriptor` | returns | trap at 1,920 | 1,168 |
  | proxy `defineProperty` | returns | trap at 896 | 584 |
  | proxy `setPrototypeOf` | returns | trap at 4,544 | 2,736 |
  | `flat` | 960 | trap at 2,048 | 1,256 |
  | `bjson.write` | 1,352 | trap at 3,024 | 1,824 |
  | `bjson.read` | 1,480 | trap at 3,024 | 1,824 |
  | JS calls (0003) | 252 | 780 | 780 |

  A number without "trap" is where `RangeError` (or the `SyntaxError`
  shown) is thrown. Searched to 1%, from 8 doubling, so a value such as
  2,048 means between 2,028 and 2,048. With 0005's first sizes (three
  quarters of each level's largest V8 frame on Node) the 0.18.0-3 column
  was 10% to 50% of the 0.18.0-2 one: 56 function expressions, 130
  brackets, 178 to 432 proxies.

  The same probe ran each construct 100,000 deep with `qjs --stack-size`:
  every one throws up to 384 KiB (JS calls up to 352); from 416 KiB
  templates, arrows, declarations, ternaries, blocks and the proxy `has`,
  `deleteProperty` and `defineProperty` traps end the process (status
  70), from 448 most of the rest, and from 511 all of them: deep JSON,
  `flat` and proxy `ownKeys`, whose C frames are large against their V8
  ones, run the 512 KiB C stack itself out first (status 134, `wasm trap:
  memory access out of bounds`). From 512 KiB the limit is more than the
  C stack, so QuickJS checks nothing at all.

- **Upstream, natively** (QuickJS-NG 0.18.0's own `qjs`, macOS arm64):
  the same specs pass, with two differences in what a row may print. For
  nested object literals, function expressions, arrows and declarations
  the parser reports the overflow as a `SyntaxError` (`invalid property
  name`, `missing formal parameter`) or a `RangeError`, depending on where
  the limit falls, which moves with the stack already in use (a native
  build with this package's patches, none of which touches the parser,
  prints the other one), so `deep-eval.mjs` accepts either. Through 100,000 proxies,
  `getOwnPropertyDescriptor`, `defineProperty` and `setPrototypeOf` return
  natively, because the C compiler turns that forwarding into a loop;
  wasm32 has no tail calls here, so on WASI they recurse and throw
  `RangeError` like the other traps.

## 0.18.0-2

**Date:** 2026-12-20. slicc-kernel 1.205.4 (the root `package.json` pin),
users `enforce`, with wasm-bash 5.3.0-23, wasm-coreutils 9.12.0-15 and
slicc-jsh 0.64.0. The real build (`scripts/host-run.sh wasi-quickjs` at
this PR's head, `qjs.wasm` sha256 `e7b910d3…`, 11 pages of initial memory)
passes all nine runs of `test/node-kernel.mjs` and all six specs of the
browser cert (`scripts/browser-cert/run.mjs`, Chrome Headless Shell
160.0.8195.19, playwright-core 1.66.0) locally.

- **0.18.0-1 from npm** (all of 0001 to 0003 but not 0004; `qjs.wasm`
  sha256 `112609c7…`, which the PR's base rebuilds byte for byte) with this
  PR's `cert/limits.mjs`: FAIL on every host. Recorded with the new rows'
  asserts turned into logs, so each row ran:

  | row | browser | `createNodeKernel()` | `{ blocking: 'async' }` |
  | --- | --- | --- | --- |
  | `JSON.parse` 5,000 deep (the #2078 command) | rc=70 | rc=0, no output | rc=0, no output |
  | deep JSON (100,000 levels, the 1,500-level reviver) | rc=70 | `reviver1500 returned` | rc=70 |
  | deep regexp (100,000 groups, alternatives, lookaheads, classes) | rc=70 | pass | pass |
  | deep JS recursion, JSON 1,000 deep, regexp 500 groups | pass | pass | pass |

  ```text
  NEG JSON.parse 5000 deep (0004): rc=70
  --- stderr
  RangeError: Maximum call stack size exceeded
  NEG deep regexp (0004): rc=70
  --- stderr
  RangeError: Maximum call stack size exceeded
  ```

  The `RangeError` on stderr is the wasm engine's own stack overflow,
  which ends the process. On Node the 5,000-level parse doesn't throw at
  all: 5,000 levels took about 80 KiB of the 256 KiB limit in linear
  memory, so it returned where upstream throws.

- **Margin in Chromium** (this build, `qjs --stack-size <KiB>` over the
  same rows): JS recursion throws up to 352 and traps from 384.
  100,000 levels of `JSON.parse`, `JSON.stringify` and regexp groups still
  throw at 448, v-flag classes at 384, and the 1,700-level reviver throws
  up to 320 and returns from 352 without trapping. So each 0004 row throws
  with at least the margin the JS recursion row has at the default 256.

## 0.18.0-1

**Date:** 2026-11-13. slicc-kernel 1.185.0 (the root `package.json` pin)
on Node, `test/node-kernel.mjs` (the cert's `ci` command), which runs the
cert specs on `createNodeKernel()` (sync) and on
`createNodeKernel({ blocking: 'async', emscripten: 'kernel' })` (async),
users `enforce`, with wasm-bash 5.3.0-23, wasm-coreutils 9.12.0-15 and
slicc-jsh 0.64.0. The real build (`scripts/host-run.sh wasi-quickjs`,
`qjs.wasm` sha256 `112609c7…`, 11 pages of initial memory) passes all
nine runs, and the browser cert (`scripts/browser-cert/run.mjs`, Chrome
headless shell 1254, the CI pins) passes all six specs. Each defect below was built from the same tarball with the
same wasi-sdk and packed into the same `package.tgz`. Recorded failures:

- **Upstream's own `qjs-wasi.wasm` 0.18.0** (the release asset homescoop#2070
  tried, sha256 `2c218412…`): `cwd.mjs` FAIL in both hosts at the first row,
  where `PWD` is the cwd, and `checklist.mjs` FAIL in both at `qjs < file.js`:

  ```text
  AssertionError [ERR_ASSERTION]: PWD is the cwd: rc=0
  {"cwd":"/","tmp":"root-tmp","absTmp":"root-tmp",…,"root":"home,inner,only-in-sub.txt,tmp",…}
  AssertionError [ERR_ASSERTION]: qjs < file.js (0002: a script, not the REPL): rc=124
  QuickJS-ng - Type ".help" for help
  qjs > console.log("hello", 6 * 7, …
  ```

  `tmp/where.txt` in `/home/qjscwd/sub` is `/tmp/where.txt`, `os.getcwd()`
  is `/` and `os.readdir('/')` lists the cwd. `qjs < hello.js` echoes the
  script into the REPL, runs it, and waits at a new prompt until `timeout
  20` ends it (124).

- **Without 0001** (0002 and 0003 applied): `cwd.mjs` FAIL in both hosts as
  above (`"cwd":"/","tmp":"root-tmp"`), and `cwd-node.mjs` FAIL: node's
  `spawnSync('qjs', …, { cwd })` prints `/ root-tmp` instead of
  `/home/qjsnode/sub sub-tmp`. `checklist.mjs` passes: none of its relative
  paths starts with a top-level directory's name.

- **Without 0002** (0001 and 0003): `checklist.mjs` FAIL in both hosts at
  `qjs < file.js` (rc=124, the REPL's echo), as for upstream's build.

- **Without 0003** (0001 and 0002): `limits.mjs` FAIL on the async host at
  the deep-recursion row; the sync host passes it.
- **0003's first version, a 512 KiB limit and 1 MiB of C stack** (head
  c8d8ed93 of #2071): the Node runs pass, but `limits.mjs` FAIL in the
  browser (the PR run's cert job and the reviewers' Chromium, and locally),
  `deep recursion (0003): rc=70`, as below; Chromium's process worker has
  less stack than Node's JSPI one. 256 KiB passes everywhere.

  ```text
  AssertionError [ERR_ASSERTION]: deep recursion (0003): rc=70
  RangeError: Maximum call stack size exceeded
      at wasm://wasm/0041e3c6:wasm-function[223]:0x1e1bc
  ```

  The engine's stack overflowed inside the wasm, which ends the process,
  before qjs's 1 MiB limit threw a catchable `RangeError`.

- **A build without the file-read path** (all three patches,
  `js_std_loadFile` returning `null` at once): `checklist.mjs` FAIL in both
  hosts at the `qjs:std` files row:

  ```text
  AssertionError [ERR_ASSERTION]: qjs:std reads and writes by relative and absolute paths: rc=1
  [null,null,null,null]
  TypeError: cannot read property 'length' of null
  ```

## Wrong-output cases (in-spec)

`cert/checklist.mjs` compares whole outputs: every way of handing qjs a
script (`-e`, a file with arguments, `< file`, a pipe, `-`, the caller's
stdin, a module on stdin), lines read from a pipe (20,000 counted and
summed), the bytes `qjs:std` writes by relative and absolute paths as `cat`
reads them back at their physical paths, the exit status and stderr of
`std.exit` and of each kind of failure, and modules that import each other
by `./`, `../` and JSON. `cert/cwd.mjs` runs seven `PWD` values against a
directory that has its own `tmp/` and `home/`, so a build that resolved
relative paths from `/`, trusted `PWD`, or left `/` on the cwd fails it.
`cert/limits.mjs` lists the `qjs:std` and `qjs:os` functions by name both
ways, so a build that gained or lost one (threads, a different libc) fails.
Its deep-nesting rows compare each row's whole output line by line, so a
build where one of them returned, threw another error, or ended the
process fails, and the 1,000-level row fails a build that throws too early.
