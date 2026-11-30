# Negative proof (kido-guest-agent)

## 0.1.0-1: the first release (2026-11-30)

There is no earlier version. The negatives:

- **zig's own Mach-O linker.** The same objects linked by `zig cc` 0.16.0
  crash in KidoDarwin at their first libSystem calls: the agent with SIGSEGV,
  a program linking the GSS stub with SIGBUS, while Apple's ld and LLD output
  runs (measured in kido-wasm 0.3.1 on kido-darwin 26.5.20261129). zig writes
  segments whose vmsize and filesize aren't page multiples; `check-macho.mjs`
  refuses those, and `test/macho.test.mjs` shows it does.
- **GSS.** `cert/agent.mjs` runs curl-macos before uploading `lib/GSS` and
  requires it to fail (dyld can't load GSS.framework), then after the upload
  requires `curl --version` to exit 0.
