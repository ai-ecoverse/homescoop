# `@ai-ecoverse/kido-guest-agent`

The guest side of [slicc-darwin](https://github.com/ai-ecoverse/slicc-darwin)'s
Darwin box: Mach-O arm64 binaries for kido's Darwin guest (KidoDarwin 26.5,
[`@ai-ecoverse/kido-darwin`](https://www.npmjs.com/package/@ai-ecoverse/kido-darwin)),
built from slicc-darwin's `agent.c` and `gss.c`.

| file | what | in the guest |
| --- | --- | --- |
| `bin/slicc-darwin-agent` | the agent: one TCP connection per run carries file uploads, then the program's argv, env and cwd, its stdin, stdout and stderr, signals and the exit status | `/var/slicc/slicc-darwin-agent` (slicc-darwin's choice) |
| `lib/GSS` | a `GSS.framework` whose every call fails, for programs that link it (curl); KidoDarwin has none | `/System/Library/Frameworks/GSS.framework/Versions/A/GSS` |

`package.json` names both under `slicc.darwin` (`agent`, and `frameworks.GSS`
with `file` and `path`), and `SHA256SUMS` has their digests. Both target macOS
11.0, link only `libSystem`, and carry an ad hoc code signature. Apple's own
arm64e binaries aren't involved.

## Build

```bash
bash scripts/host-run.sh kido-guest-agent
```

On Linux or macOS, with no Xcode: `zig cc` (the recipe pins its version)
compiles against zig's macOS headers, and `rust-lld -flavor darwin` (LLVM's
ld64.lld, from the recipe's Rust) links against zig's `libSystem.tbd` and
signs. zig's own Mach-O linker isn't
used: KidoDarwin's dyld crashes its binaries. `check-macho.mjs` checks the
output: arm64 (not arm64e), macOS 11.0, 16 KiB-aligned segments, no chained
fixups, ad hoc signed, libSystem only.
