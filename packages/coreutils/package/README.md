# `@ai-ecoverse/wasm-coreutils`

GNU coreutils (single-binary) for slicc.

```bash
pnpm add -g @ai-ecoverse/wasm-coreutils
```

## Coming from 9.12

- `cp -i` and `mv -i` exit 0 when you answer no. In 9.12 they exited 1.
- `env` and `printenv` put quotes around values only on a terminal. In a pipe
  or a file you get the plain value again; `--quoting-style=shell` quotes it.
- `coreutils --list` lists the programs, and `coreutils PROGRAM` runs one.
- `timeout -q` keeps timeout's own messages off the terminal.

## `split --filter` and `sort --compress-program` work (9.12.0-18)

`split --filter=CMD` runs each piece through `$SHELL -c CMD` (`/bin/sh`
without `SHELL`), and `sort --compress-program=PROG` compresses its temp
files with PROG and reads them back with `PROG -d`, for example
`sort -S 1M --compress-program=gzip` with wasm-gzip installed. Up to
9.12.0-17, split exited 1 with
`split: failed to run command: "/bin/sh -c CMD": Function not implemented`,
and sort printed `sort: could not run compress program 'PROG': Function not implemented`
and used plain temp files. Both started CMD and PROG through gnulib's own
`posix_spawn`, which forks, and the wasm build can't fork. Now they use
slicc's, which starts CMD and PROG as kernel processes and hands them
split's and sort's pipes and temp files (homescoop#2433).

One difference from Linux: split asks for CMD to start with SIGPIPE's
default action, but slicc's `posix_spawn` ignores spawn attributes. So CMD
starts with SIGPIPE ignored, as split runs, and its `/proc/self/status`
shows `SigIgn: 0000000000001000`. A program in CMD that writes to a pipe
whose reader has gone still dies of SIGPIPE, as with the default action:
in `--filter='yes | head -c 3 > $FILE'`, yes ends with status 141.

## What the wasm build can't do (9.12.0-17)

`chcon` and `runcon` are no longer commands. coreutils is built without
SELinux, so up to 9.12.0-16 both only printed
`coreutils: unknown program 'chcon'` (or `'runcon'`). The package doesn't
declare `kill`, `uptime` (wasm-procps has both), `arch` or `stdbuf` either
(homescoop#2430).

One option doesn't work: `mv --exchange` exits 1 with
`mv: cannot exchange 'A' and 'B': Not supported` and leaves both files as
they were. It needs `renameat2`, which Emscripten doesn't have. Up to
9.12.0-17, `split --filter=CMD` and `sort --compress-program=PROG` didn't
work either (see 9.12.0-18).

`[` is a command (`/usr/bin/[`, `env [ 1 = 1 ]`) on slicc-kernel 1.88.0 and
later (slicc-kernel#530). Older kernels drop the name from their command
catalog, so only bash's builtin `[` works there.

## No `TZ` reads `/etc/localtime` (9.12.0-19)

With `TZ` unset, `date`, `touch`, `ls` and the rest use the zone file
`/etc/localtime` points at, as GNU coreutils does on Linux, and UTC, named
`UTC`, when there is no `/etc/localtime` or it isn't a zone file:
`date -d @0` then prints `Thu Jan  1 00:00:00 UTC 1970`.
`TZ=:/etc/localtime`, or any absolute path to a zone file, reads that file
too. Zone files come with
[`@ai-ecoverse/tzdata`](https://github.com/ai-ecoverse/homescoop/tree/main/packages/tzdata),
whose README shows how to link `/usr/share/zoneinfo` and `/etc/localtime`.
Up to 9.12.0-18 an unset `TZ` was always UTC (homescoop#1993), and until
9.12.0-14 it was the browser's own time zone (homescoop#1626). Set `TZ`
(`TZ=Europe/Berlin`, `TZ=EST5EDT`) for another zone.

## `nice` and time zone names (9.12.0-14)

`nice` keeps a niceness per process, as on Linux: it starts at 0, `nice -n N`
adds N (10 by default, at most 19), and children inherit it. Anyone may
raise it; only root may lower it, and for anyone else `nice -n -1 cmd` warns
`cannot set niceness` and runs `cmd` anyway. slicc-kernel has no scheduler
priority, so the value changes nothing about how a program runs; it is
there so that scripts reading `nice` see real numbers. Until 9.12.0-13 every
niceness was 20 and every `nice -n` warned (homescoop#863).

The kernel keeps no niceness, so the value travels to child processes in
the environment variable `SLICC_NICE` (only while it isn't 0). A value that
isn't a whole number counts as 0, and one outside -20..19 is clamped.
Because it is an environment variable, anyone can set it (`SLICC_NICE=-5
nice` prints -5 for any user); that changes nothing, since the kernel
schedules every process alike. Known limits:
- `env` and bare `printenv` leave it out of their listings, but
  `printenv SLICC_NICE` prints it, and other programs (`export -p` in bash)
  see it;
- `env -i` drops it: `nice -n 5 env -i nice` prints 0, where Linux prints 5.

These limits stay until slicc-kernel keeps a niceness per process (an
answer to getpriority/setpriority, as it answers uname); no change inside
coreutils can lift them (homescoop#1627).

`date +%Z` names an IANA zone as the tz database does: `JST`, `GMT`/`BST` for
London, `GMT`/`IST` for Dublin, `CET`/`CEST`, `AEST`/`AEDT`, `IST` for
Kolkata, and a number such as `+04` where the database has no name (Dubai).
Before, most zones outside the US were a number (`+09` for Tokyo). The names
come from a table of the database's names by zone, UTC offset and whether
daylight saving time is on (it is when the offset is above the lowest one
both in the year before and in the year after), and from the browser's US
names (`EST`, `PDT`, `AKST`). The table never gives letters where the
database has a number: Kaliningrad in 2011–2014 is `+03`. Where it can't
tell, the number is printed, so some zones' older names come out as numbers
(Istanbul's, Amman's or Tripoli's `EET`, Moscow's `MSK` at +04 in
2011–2014, London's `BST` of 1968–1971) (homescoop#1417).

## Time zones and the environment (9.12.0-12)

`date`, `touch`, `ls` and the rest honour `TZ`:
- **POSIX rules:** `EST5EDT`, `JST-9`, `UTC0`, `<+0330>-3:30`, with a rule
  such as `,M3.2.0,M11.1.0`, or the US rules when there's none.
- **IANA names:** `America/New_York`, `Europe/Berlin`, from the browser's
  time zone data.
- **Defaults:** an empty or unknown `TZ` is UTC, and `date -u` is UTC. With
  no `TZ` at all, the browser's own time zone applied until 9.12.0-14, UTC
  in 9.12.0-15 to 9.12.0-18, and `/etc/localtime`'s zone since 9.12.0-19.

`env -i` and `env -u` leave exactly the environment they say. Before, the
program filled in Emscripten's placeholders (`USER=web_user`, `PATH=/`,
`HOME=/home/web_user`, `LANG`).

## `uname` (9.12.0-7)

`uname` asks slicc-kernel through the import `env.__syscall_uname`
(slicc-kernel#625) instead of Emscripten's built-in answer. A kernel that
answers it gives `Linux`, its hostname, the release in
`/proc/sys/kernel/osrelease` (`6.0.0-slicc`) and `wasm32`; older kernels
leave the default: `Emscripten`, `emscripten`, `6.0.9`, `#1`, `wasm32`.

The wasm no longer carries the build machine's emsdk cache path in its debug
strings (homescoop#358 maps it to `/emsdk`), so a rebuild elsewhere gives the
same bytes.

## Running by path (9.12.0-6)

`bin/coreutils` (the Emscripten glue the `slicc.commands` entries name) is
mode 0755 in the package, so it can be run by path under slicc-kernel's
users enforce. 9.12.0-5 shipped it 0644, which gave `Permission denied`
(126).

## Hard links (9.12.0-6)

`ln`, `ln -f`, `cp -l` and `link` ask slicc-kernel to make the link
(`__syscall_linkat`, slicc-kernel#563). On slicc-kernel ≥ 1.90.0 they work in
mounts that have hard links (tmpfs), and give `Too many links` on the OPFS
root and `Cross-device link` across mounts. On older kernels every hard link
is `Too many links`, as in 9.12.0-5, where the call never reached the kernel.

## Device numbers (9.12.0-6)

`stat -c '%t:%T'` and `ls -l` show a device's major and minor numbers as
slicc-kernel reports them (`/dev/null` is `1, 3`). Up to 9.12.0-5 Emscripten's
`statx()` dropped them: `stat` said `0:0` and `ls -l` printed numbers left on
the stack (homescoop#324).

## Users (9.12.0-5, slicc-kernel ≥ 1.44.0)

`id`, `whoami`, `groups`, `logname`, `ls -l` and `stat` name users and groups
from slicc-kernel's process credentials and its `/etc/passwd` and
`/etc/group`:
- root (the kernel's default) is `uid=0(root)`;
- a user added with `kernel.users.add` gets its own uid, its groups (for
  example `users`) and its name.

There is no fallback: on an older kernel the ids are -1. File owners are the
kernel's, and 1.44.0 reports uid 1000 for every file.

