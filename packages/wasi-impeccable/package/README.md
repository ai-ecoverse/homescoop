# `@ai-ecoverse/wasi-impeccable`

[Impeccable](https://impeccable.style) engine **0.1.40** for
[slicc](https://github.com/ai-ecoverse/slicc)'s WASI preview1 realm
(`abi: "wasi"`: a module only, no Emscripten glue).

```bash
pnpm add -g @ai-ecoverse/wasi-impeccable
impeccable detect path/to/page.html
impeccable detect src/
impeccable install --providers=claude -y   # downloads and verifies the signed skill bundle
impeccable check
impeccable generate-image --prompt "…" --out comps/hero.png   # needs OPENAI_API_KEY
impeccable concept-seed --scope surface
impeccable --version   # prints the engine version (e.g. 0.1.40)
```

**Also wired:** `palette`, `doctor`, `ignores`, `pin`, `detect-csp`,
`surface-brief`, `critique-storage`, `audit-storage`, `embed-prompt`, `signals` /
`context-signals`, `context`, `comp-spec`, `comp-diff`, `hook` /
`hook-before-edit` / `hooks`, `foundations`, `design-compact`, `design-lookup`,
`font-fetch`, `switches`, and the skills verbs `help`, `link`, `update` and
`check`.

**Install's questions** come from stdin, one answer a line, since a WASI
program has no terminal to ask at, and never wait: an unknown harness, or a
blank answer when none was detected, refuses at once (`Unknown
provider(s): …`, `no harness selected; …`); pass `--providers=<names>` or
`-y`. Since 0.1.36 an answer that uses up the input (no newline after it)
without naming a harness gets upstream's `No harness chosen and no more
input to read. …` instead.
**Sampled contrast** (since 0.1.27): `detect` measures text over a local or
data-URI `background-image` against the image's pixels, decoded in the
engine, and caches the samples under `~/.impeccable/sample-cache/`, which the
edit hook reads. `detect --sarif` (since 0.1.27) writes a SARIF 2.1.0 log,
and `detect --report-unused-ignores` lists inline waivers that waived
nothing. Since 0.1.29 each finding on an element names the line its start tag
opens on (`line 1: …`, `line` in `--json`, a SARIF `region`).
Since 0.1.35 `detect --json` prints nothing when a target could not be
scanned (a missing file, a URL, `--cdp`), so its output never reads as zero
findings; a partial scan still prints the findings it has.
**Fixes** (`detect --fix`, since 0.1.38): the mechanical findings `detect`
itself reports (gradient text, dark glows, radial halos and spotlights,
extreme negative tracking, the grid background) are rewritten through the
engine's own HTML and CSS parsers, never by text search. It prints a
unified diff and a summary and changes nothing; `--write` applies it in
place, `--rule <id>` limits it to some rules and `--changed` to the files
`git` reports as changed (with no `git` in the kernel it refuses as outside
a work tree). `--write` or `--rule` without `--fix` is an error.
`design-compact` (since 0.1.27) proposes a long DESIGN.md as the map `context`
carries and, with `--write`, moves the original to
`.impeccable/design-full.md`; `design-lookup <term>` finds a token or
section in either. `font-fetch "<Family>"` (since 0.1.27) downloads a
Google font's latin and latin-ext WOFF2 files into the project through the
kernel's proxy and prints their `@font-face` rules. `switches` (since 0.1.27)
lists the Impeccable lines in each agent's user-level rule file;
Cursor's per-repository rule needs `git`, so without it in the kernel
there is no Cursor line.

**Wiring check** (`impeccable detect --before page.html`, then `--kept`,
since 0.1.25) records each static HTML file's links, forms, fields, buttons,
handlers, ids, test hooks, scripts and label targets under the project's
`.impeccable/wiring/`, and fails when a redesign dropped one.
`detect --changed` (since 0.1.25) asks `git` for the changed UI files when
the kernel has it; without it, it refuses as it does outside a git work tree.
`loop connect --mcp-only` (since 0.1.25) adds the Impeccable MCP server to
each coding agent's own configuration, as upstream does on any OS.
Since 0.1.32 that server is the local `impeccable mcp`, which runs under the
CLI's own sign-in. Neither the server nor the sign-in is in this build, so
`loop connect --mcp-only` refuses with `needs the Impeccable MCP server; not
available in this build yet` and changes nothing. Before 0.1.32 it wrote the
web server's entry (`https://api.impeccable.style/mcp`) for GitHub Copilot
CLI and opencode (since 0.1.28) instead. Since 0.1.38 it also takes
`--agent antigravity` and refuses for it the same way.
The agents engine still journals an agent's MCP entry on WASI
(`impeccable agents apply` with `httpMcpServers` for Cursor, Copilot or
opencode): it writes `~/.cursor/mcp.json`, `~/.copilot/mcp-config.json`
(`COPILOT_HOME`) or `~/.config/opencode/opencode.json` (`XDG_CONFIG_HOME`),
keeps what else is in the file, and `impeccable agents undo` restores the
file byte for byte. Since 0.1.32 the entry is written as given, replacing an
earlier one of that name, which undo puts back. An older journal's URL is
still written and undone as that agent's web entry.

**Saved reports** (`critique-storage write`, `audit-storage write`) answer
`--json` with one JSON document since 0.1.29: `{"path": …}`, or
`{"saved": false, "reportsOff": true, "message": …}` when the project turned
reports off. Without sign-in nothing uploads, so there is never a `savedTo`.
Since 0.1.29 a report on a file lands in the store of the workspace that holds
it (`apps/web/.impeccable/critique/`, as `context --target apps/web` resolves
it), named relative to that workspace, so the same file gets the same name
from any directory. `context --focus` takes `web`, `slides` or `motion`.
Since 0.1.34 `critique-storage write` and `audit-storage write` take the
report's metadata as a file (`--meta meta.json`), so page text never sits in a
shell command, and a URL's query and fragment (a preview token) are never
saved.

**Foundations** (`impeccable foundations [path] [--json]`, since 0.1.24)
checks the product foundations the project's files show (secrets in the
repository, giant files, CI that runs the tests, dependency scanning, icons,
legal pages and more) and runs the same scan as `detect` for its contrast and
generic-AI-pattern items. It lists the files to scan for secrets with
`git ls-files` when the kernel has `git`; without it, a folder outside a git
work tree is walked instead, and inside one the secrets item is left
unchecked. Since 0.1.34, at the top of a git work tree, it asks the npm
registry about each direct dependency in `package.json`, through the
kernel's proxy: whether the name exists (`real-packages`) and whether it is
more than a major version behind (`current-dependencies`). The answers are
kept in `~/.impeccable/foundations-registry.json` for a day. Upstream's checks
of the deployed site (HTTPS, its certificate, security headers, SPF and DMARC,
`security.txt`) are left out: they resolve the host themselves to refuse
private addresses and read the certificate over their own TLS handshake,
neither of which a WASI program can do, so those five items stay unchecked.
The roadmap is never uploaded. `foundations --recheck` (since 0.1.38) is
accepted; the site answers it asks again are never asked here. `context`
prints the taste block from a cached `~/.impeccable/taste.json` as upstream
does; this build never fetches one.

**Telemetry** (since 0.1.34, as upstream): opted out (`impeccable telemetry
off`, `DO_NOT_TRACK=1` or `IMPECCABLE_NO_TELEMETRY=1`), `concept-seed` sends
no choice. Since 0.1.39, with telemetry off, impeccable still fetches design
seeds and checks for updates; set `IMPECCABLE_OFFLINE=1` to skip those two
requests. Before 0.1.39 an opt-out skipped both.
`telemetry on` records `"telemetry": true`. The first `context`
for a user nobody has told prints a `TELEMETRY_NOTICE:` paragraph for the
agent to pass on and records `"telemetry": true` in
`~/.impeccable/config.json`, so it is said once; `CI` or an opt-out skips it.
Since 0.1.38 that paragraph says Impeccable learns "which visual template
your design was inspired by, if any" (before, "which design directions
people pick"); what is sent is the same. Since 0.1.38 a `beta` channel
install (`IMPECCABLE_CHANNEL=beta` or `"channel": "beta"` in that file)
names the channel in its client header and gets beta skill bundles.
Upstream's `install` and `update` also ask a person at a terminal once;
this build doesn't, since that question sits with the sign-in offer.

**HTTP** goes through the proxy that slicc's kernel names in `https_proxy`.
The kernel does the TLS, so this build carries no TLS stack. Loopback and
`NO_PROXY` hosts skip the proxy, as upstream; with no TLS here, that works for
`http://` only. Skill-bundle signatures are verified with `ed25519-dalek`
instead of `ring` (which does not build for WASI), against the same Ed25519
keys compiled into the engine. Relative
paths resolve against the directory the command runs in; `PWD` names it only
when it is that directory, so a stale one (as Node's `spawn` with `cwd` leaves
it) is ignored. 0.1.18-1 and earlier took `PWD` as it was.

**Edit hook** (`impeccable hook`): since 0.1.38 upstream also keeps a
per-session state file under `~/.impeccable/hook-sessions/`, written under
a file lock. Rust's `File::lock` is unsupported on wasm32-wasip1, so that
state is never written here and the hook fails open, as upstream does when
the lock can't be taken; it still remembers what it reported in the
project's `.impeccable/hook.cache.json`, as it did before 0.1.38.

**Live mode** (`impeccable live`, `live-poll`, `live-server`, …) runs its
server detached on the kernel's loopback; the engine is built for
`wasm32-wasip1-threads` for it. Other kernel processes, such as the agent's
`live-poll`, reach it. A page in slicc cannot reach it yet: that needs
slicc-kernel's `dial` (slicc-kernel#103) and slicc-bios routing
`localhost:<port>` to it (slicc-bios#92). Svelte live sessions need node and
refuse.
Since 0.1.35 Apply (the staged copy edits a page sends) goes only to the
chat agent running live mode and never starts an agent CLI: with no chat
session polling it answers `Apply needs your chat agent: start live mode in
your chat, then press Apply again.`, and `IMPECCABLE_LIVE_COPY_AGENT=codex`
or `claude` says that route was removed. Before 0.1.35 this build looked for
`codex` and `claude` through the kernel instead, and naming one trapped.

**Deeply nested markup is slow** (homescoop#620). That's upstream engine
behaviour: each element's checks walk its ancestors, so `detect` costs
elements × depth. 1000 nested elements take 1–2 s and 2000 4–8 s,
but 4000 take about 40 s and 8000 several minutes (a native build: 15 s and
83 s). Real pages rarely nest past a few hundred; generated markup can.

**Not in this build:** URL / Chrome scans, `detect --cdp` (attaching to a
running app's DevTools port), `serve-question` and the capture verbs refuse
with `not available in this build yet` instead of `Unknown command`, and so
do the account verbs: `login`, `logout`, `whoami`, `health` since 0.1.22,
`setup`, `critiques` since 0.1.23, `world`, `taste-refresh` since 0.1.24,
`status` since 0.1.25, `mcp` and `switches-refresh` since 0.1.27,
`taste` and `critique-frames` since 0.1.29, `uploads` since 0.1.32, and
`journeys` (a persona walking a workflow in the person's Chrome) since 0.1.34,
`agent-lines` (the How we build lines the account holds for a
repository) since 0.1.38, and `pro` (what Pro and Team add) since 0.1.39.
`motion-capture` (since 0.1.25), `first-viewport` and `shot` (since 0.1.27)
and `measure` (since 0.1.38) drive a Chrome and refuse the same way, and so
do `agents running` (since 0.1.27), which lists the sessions `mcp` records,
`harnesses --catalog` (since 0.1.38), which names the harnesses `mcp` sees
running, and `walkthrough` (since 0.1.24), which needs the system's ffmpeg.
`--help` lists only the free commands (since 0.1.39 `foundations` too) and
no `pro` row, as upstream does until sign-in opens, which it never does in
this build; the Pro verbs still answer when typed. `install` registers no
browser relay and offers no sign-in, and `context` prints no `ACCOUNT:`
line (upstream dropped it in 0.1.38 too) and, since 0.1.39, no `PLAN:`
line, so the skill never suggests a sign-in, and the edit hook's session
start adds no How we build lines.
Without sign-in, `detect` never
uploads a design health scan and never hands a scan to Impeccable Pro,
`critique-storage` saves a critique locally and never uploads it, and no
setup report is sent. `loop install` refuses as upstream does off macOS,
and so do `loop connect` and `loop disconnect` since 0.1.23 and
`loop status` since 0.1.24. Since 0.1.37 upstream adds a line after that
error naming `loop connect --mcp-only`; this build's `--mcp-only` refuses,
so it prints the error alone. `designer` (since 0.1.37: the person's own
coding agent as Loop's designer for Live) refuses as upstream does off
macOS: `impeccable designer works with Impeccable Loop, which runs on
macOS.` Use
upstream [`impeccable`](https://www.npmjs.com/package/impeccable) /
[pbakaus/impeccable](https://github.com/pbakaus/impeccable) for those.
