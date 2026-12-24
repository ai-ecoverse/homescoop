# @ai-ecoverse/wasi-quickjs

[QuickJS-NG](https://github.com/quickjs-ng/quickjs), a small JavaScript
interpreter, as a WASI preview1 command for SLICC: `qjs`.

It is a plain wasm program (`"abi": "wasi"`, no glue), so it runs wherever
slicc-kernel runs WASI programs, including the async process host of a
Cloudflare Durable Object, where JS programs such as `node` and `jsh` don't
run.

```sh
qjs -e 'console.log(1 + 1)'
qjs script.js arg1 arg2        # scriptArgs is ["script.js", "arg1", "arg2"]
qjs < script.js                # stdin is the script when it isn't a terminal
cat data.json | qjs --std -e 'console.log(JSON.parse(std.in.readAsString()).name)'
qjs main.mjs                   # ES modules, imports by relative path
qjs                            # the REPL, on a terminal
```

`qjs:std` and `qjs:os` give files (`std.open`, `std.loadFile`,
`std.writeFile`, `os.readdir`, `os.stat`, `os.rename`, …), the environment,
timers (`os.setTimeout`, `os.sleepAsync`) and `std.exit`. `--std` makes
`std`, `os` and `bjson` globals for a classic script.

`bin/qjs.wasm` is QuickJS-NG `0.19.0` from its release source, built by
homescoop as upstream builds its `qjs-wasi.wasm` (CMake with wasi-sdk 34),
with five patches and a changed path lookup in wasi-libc:

- **The working directory.** wasi-libc starts every program in `/`, so
  `std.loadFile('tmp/f')` in `/home/u` read `/tmp/f`, and `os.getcwd()` was
  `/`. qjs starts in the directory it runs in, whatever `PWD` says, and `/`
  is always the root.
- **Scripts on stdin.** Without a file argument, upstream's qjs starts the
  REPL on any stdin, so `qjs < f.js` and `cmd | qjs` echoed the script into
  the line editor and never exited. Here stdin is run as a script when it
  isn't a terminal (module or not, as for a file), as `qjs -` does.
- **The stack limit.** The JS stack limit is 256 KiB (upstream: 1 MiB), so
  that unbounded recursion throws a `RangeError` you can catch in a browser
  and in the async process host too, where the wasm engine's own stack is
  smaller and upstream's limit let it run out first (the process ended).
  About 780 nested JS calls fit. `--stack-size <KiB>` sets another limit,
  and every depth below grows with it; in a browser, from about 384 the
  process can end instead of throwing, and from 512 there is no limit.
- **Deep nesting.** Each level of `JSON.parse`, `JSON.stringify`, a
  regexp's groups, source code (in `eval` or a script), a chain of bound
  functions or proxies, `flat`, and `bjson.write` and `bjson.read` also
  counts its share of the wasm engine's stack towards that limit, so
  anything nested too deep throws as upstream does (`RangeError`, or a
  `SyntaxError` for a regexp and some source) where the process used to
  end. About 1,200 levels of JSON and 600 nested regexp groups fit; the
  table below has the rest, each at about 60% of the depth at which
  0.18.0-2 ended the process in Chromium. Recursion that
  goes through built-in code counts too: a function that calls itself
  through `map` gets about 280 levels deep, through a getter about 450
  and through `new` about 460.

Nesting depth at which an error is thrown, with the default 256 KiB limit:

| Nested | Upstream's native qjs, 256 KiB | 0.18.0-2 in Chromium: the process ended at | This build |
| --- | --- | --- | --- |
| Brackets, parentheses, calls, object literals, templates in source | 190 to 230 | 320 to 350 | 200 to 210 |
| Function expressions in source | 87 | 142 | 85 |
| Arrow functions, blocks, `if` statements | 700 to 1,150 | 1,240 to 1,810 | 770 to 1,020 |
| Unary operators, ternaries | 1,790 to 2,690 | 3,170 to 4,510 | 2,030 to 2,700 |
| Bound functions (call, `new`, `instanceof`) | 200 to 1,360 | 540 to 1,540 | 330 to 1,020 |
| Proxies, depending on the trap | 180 to 3,260, three traps never | 540 to 4,540 (two traps threw first) | 330 to 2,740 |
| `flat` | 960 | 2,050 | 1,260 |
| `bjson.write`, `bjson.read` | 1,350 to 1,480 | 3,020 | 1,820 |
| JS function calls | 250 | threw at 780 | 780 |

**Memory.** The module's initial memory is 704 KiB (11 wasm pages): the
linker's minimum, static data plus 512 KiB of C stack. The heap grows as a
script needs it, with no maximum; `--memory-limit <KiB>` caps it (a script
over it ends with `InternalError: out of memory`, status 1). On Cloudflare,
programs share a Dynamic Worker's 64 MiB budget, so qjs takes little of it
until a script allocates.

Exit status: `std.exit(n)` is `n & 255`; an uncaught exception, an unhandled
promise rejection, a syntax error or a missing script is 1, with the error
on stderr.

Not in this build, because WASI preview1 has no processes, pipes, signals
or terminal modes:

- `std.popen`, `std.tmpfile`, `std.urlGet`;
- `os.exec`, `os.getpid`, `os.waitpid`, `os.pipe`, `os.kill`, `os.dup`,
  `os.dup2`, `os.symlink`, `os.readlink`, `os.lstat`, `os.realpath`,
  `os.mkdtemp`, `os.mkstemp`, `os.cputime`, `os.ttyGetWinSize`,
  `os.ttySetRaw`, `os.Worker`, and the signal numbers other than `SIGINT`,
  `SIGABRT`, `SIGFPE`, `SIGILL`, `SIGSEGV` and `SIGTERM`;
- `qjs -c` (standalone executables) and `qjsc`, the bytecode compiler, which
  this package doesn't ship;
- the REPL's raw mode: on a terminal the REPL reads whole lines, `^D`
  doesn't end it (`.quit` does, or `^C`).

Certified on slicc-kernel in the browser and on Node, with
`createNodeKernel()` and `createNodeKernel({ blocking: 'async' })`: `-e`, a
file, `< file`, pipes, files by relative and absolute paths, exit statuses,
ES modules importing each other by relative paths, the working directory
with a stale `PWD`, the REPL on a terminal, and the functions above being
absent.

MIT; see `LICENSE` and `THIRD-PARTY-NOTICES.md`.
