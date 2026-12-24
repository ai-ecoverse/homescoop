# `@ai-ecoverse/wasm-bash`

GNU bash 5.3 at patch level 20, with readline (history, line editing, tab
completion) for slicc's panel terminal. Fork/job control via Asyncify + slicc
shims.

```bash
pnpm add -g @ai-ecoverse/wasm-bash
bash -i
```

It needs slicc-kernel 1.130.2 or later (`engines`). `ulimit` limits that also
bound the programs a script runs (open files and CPU time are enforced, the
others only kept and inherited) and a `trap` that takes effect at once need
slicc-kernel 1.206.2; on older kernels each bash keeps its own limits, and
nothing enforces them. On the Cloudflare entry, or a Node kernel created with
`emscripten: 'kernel'`, bash needs slicc-kernel 1.206.2 or later.

## Users (5.3.0-13, slicc-kernel ≥ 1.44.0)

bash runs as the user the kernel says. `$UID`, `$EUID`, `$GROUPS`, `~` and the
`\u`/`\$` prompt escapes come from slicc-kernel's process credentials and its
`/etc/passwd`. Root (the kernel's default) gets uid 0, `/root` and a `#` prompt.
A user added with `kernel.users.add({ name })` gets its own uid, home and `$`.

There is no fallback: on an older kernel the ids are -1 and the prompt says
"I have no name!". File owners are the kernel's; 1.44.0 reports uid 1000 for
every file.

## Patches (5.3.0-17)

5.3.0-17 is the certified 5.3.0-15 build under a new number: npm never served
5.3.0-15 or 5.3.0-16 (their publishes were swallowed, npm/cli#9889, and both
numbers are burned).

GNU bash 5.3 with these homescoop patches (GPL-3.0-or-later, like bash; the
list with the files each one changes is in `THIRD-PARTY-NOTICES.md`):

- `environ.patch`: the shell's environment comes from `environ` (Emscripten
  calls `main(argc, argv)` without `envp`).
- `jobs-notify-unqueue.patch`: a SIGCHLD that arrives while job status is
  printed is reaped, so a killed stopped job reports "Killed".
- `jobs-parent-terminal.patch`: the shell gives the terminal to a new
  foreground job itself, since the forked child takes it late.
- `pipestatus-restore-null.patch`: `PIPESTATUS` is filled again after a
  `PROMPT_COMMAND` ran before the first pipeline (an upstream 5.3 bug).
- `readline-sigint-discard.patch`: a ^C while bash takes an accepted line
  drops that line (never "leep" for "sleep"); a ^C noticed late leaves the
  next line whole, minus what was typed before it.
- `readline-resize-after-accept.patch` (5.3.0-24): a terminal resize that
  lands just after Enter no longer draws the prompt and the command a second
  time on the row the command's output goes to. Upstream readline 8.3 does
  that natively too.

Since 5.3.0-30 bash uses `TZ`, or `/etc/localtime` without it, for
`printf '%(...)T'`, the prompt's times and `HISTTIMEFORMAT`. With neither, it
shows UTC. Until then it used the time zone of the computer.

Since 5.3.0-25 a ^Z typed while a command substitution reads the terminal is
ignored, as in GNU bash; 5.3.0-24 stopped the next command of the line.

Since 5.3.0-18 a signal bash sends itself with its default action
(`kill -TERM $$`, `kill -9 $$`, a `timeout` script killing its own shell)
ends bash by that signal in the kernel, so a parent's `wait` or
`spawnSync` sees the signal and not `exit 143` (slicc-kernel#422; needs
slicc-kernel ≥ 1.73.2, older ones keep the exit status).
Trapped and ignored signals stay inside bash, as before.

