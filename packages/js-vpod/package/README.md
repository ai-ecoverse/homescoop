# `@ai-ecoverse/js-vpod`

[vpod](https://github.com/capsulerun/vpod) for SLICC: a real Linux machine
(RISC-V, Alpine Linux, with Python 3 and uv) that runs as WebAssembly inside
the browser tab. Run shell commands and Python in it, copy files in and out,
and keep its state between commands. Everything the guest does stays inside
the WebAssembly sandbox: it sees none of your files unless you copy them in.

```bash
pnpm add -g @ai-ecoverse/js-vpod
vpod run uname -a
```

The first command downloads the guest's snapshot (about 57 MiB, from
registry.vpod.sh) and checks its sha256. Later commands start in well under
a second.

## Use it

```bash
vpod run 'cd /srv && export TOKEN=abc'
vpod run 'echo $TOKEN $(pwd)'              # abc /srv
vpod run python3 -c 'print(6 * 7)'         # several words are quoted for the guest
vpod run -t 600 'find / -name "*.so" | wc -l'
vpod run -i 'wc -l' < notes.txt            # -i passes your stdin to the command
vpod python 'import json; data = [1, 2, 3]'
vpod python 'print(sum(data))'             # 6: the Python REPL keeps its state
vpod put report.csv /root/report.csv
vpod get /root/out.json out.json
```

The guest's exit status is `vpod`'s, and its output goes to your stdout and
stderr. `--json` prints one JSON object instead.

**Sessions.** Every command runs in a named session, `default` unless you
pass `-n NAME`. After each command vpod saves the machine (a delta of a few
MiB) and the next command resumes it, so files, the working directory,
exported variables and the Python REPL carry over, also after a reload.
Between commands the machine is paused: a background process only runs
while a command does. `--fresh` starts a session over from its snapshot.
`vpod ls` lists sessions and `vpod rm NAME` (or `--all`) deletes them.

**Live sessions.** `vpod start -n NAME` keeps a session's machine running in
a background process, so its background processes and servers keep running
between commands. Commands for that session go to it. `vpod stop -n NAME`
saves it and ends the process; `vpod stop --force` ends it without saving.
A reload ends a live session too, without saving: it comes back as it was
before `vpod start` (or at its last `vpod stop`).

**Snapshots.** A snapshot is the machine a session starts from. `vpod
snapshots` lists the registry's (`vsnap-base` is the default; `vsnap-data`
adds NumPy and pandas) and which are downloaded. `vpod pull NAME` downloads
one ahead of time, `vpod run -s NAME --fresh -n NAME ...` uses one, and
`vpod import NAME FILE|URL` adds a `.snap` you built elsewhere. `vpod clean
--snapshots` deletes the downloads, which come back when needed.

Sessions are kept under `~/.local/state/vpod`, downloaded snapshots under
`~/.cache/vpod` and imported ones under `~/.local/share/vpod` (the
`XDG_*_HOME` variables move them). Live sessions are found through
`~/.local/state/vpod/run`, or `$XDG_RUNTIME_DIR/vpod` when that is set;
vpod refuses those directories unless they are yours and only you can
write them. `vpod info` shows the details.

## What doesn't work

- **No network in the guest.** `apk add`, `pip install` and `curl` inside
  vpod fail. Use a snapshot that has what you need, or copy files in with
  `vpod put`.
- **No snapshot building.** Building a `.snap` needs a RISC-V container
  builder, Zig and Rust, which SLICC doesn't have; `vpod import` takes one
  built elsewhere.
- **`exit` ends the machine.** The session's shell is the guest's first
  process, so `vpod run 'exit 1'` powers the guest off. vpod notices, says
  so, and keeps the session as it was before that command.
- **Speed.** There is no JIT: shell and file work is quick, compiling and
  number crunching are slow.
- One command at a time per saved session: a second one fails while the
  first runs (use another `-n`). A live session queues them.

## About

vpod is by [Capsule](https://github.com/capsulerun/vpod), Apache-2.0. This
package wraps `@capsule-run/vpod` from npm unchanged and adds the `vpod`
command, a slicc-kernel JS program. Its engine contains GPL-2.0 code that
upstream machine-translated from the guest's Linux, BusyBox and apk-tools,
whose source is
[a homescoop release](https://github.com/ai-ecoverse/homescoop/releases/tag/js-vpod-gpl-source-alpine-3.23.0-256mb).
The guest snapshots come from
registry.vpod.sh and carry their own licences (Alpine's packages). Built by
[homescoop](https://github.com/ai-ecoverse/homescoop) for
[slicc-kernel](https://github.com/ai-ecoverse/slicc-kernel).
