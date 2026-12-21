# Negative proof (wasi-quickjs)

## 0.18.0-3

**Date:** 2026-12-21. slicc-kernel 1.205.13 (the root `package.json` pin),
users `enforce`, with wasm-bash 5.3.0-23, wasm-coreutils 9.12.0-15 and
slicc-jsh 0.64.0. The real build (`scripts/host-run.sh wasi-quickjs`,
`qjs.wasm` sha256 `f2f6f0a0…`, 11 pages of initial memory) passes all 19
runs of `test/node-kernel.mjs` locally; the browser runs in the PR's CI
cert job.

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

- **Margin** (this build, node:wasi in a worker, the smallest
  `resourceLimits.stackSizeMb` at which each row throws instead of
  trapping, Liftoff only, TurboFan only and default tiering): the new rows
  need at most 560 KB (`defineProperty` through proxies; source rows 480
  to 555, bound functions 450 to 525, `flat` and `bjson` 520 to 545). The rows that already
  pass in Chromium need as much or more: JS recursion (0003) 580 to 685,
  `JSON.parse` and `JSON.stringify` (0004) up to 585.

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
