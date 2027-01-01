# `@ai-ecoverse/wasm-kido`

[kido-wasm](https://github.com/kido-sh/kido-wasm) 0.11.0, kido's AArch64 system
emulator and VMM, built from source by homescoop into one
`wasm32-unknown-unknown` module: `lib/kido_wasm_entry.wasm`. It boots XNU and
kido's Darwin guest, packaged as
[`@ai-ecoverse/kido-darwin`](https://www.npmjs.com/package/@ai-ecoverse/kido-darwin).
[slicc-darwin](https://github.com/ai-ecoverse/slicc-darwin) drives it; there is
no JS in this package and no command.

`package.json` → `slicc.kido`:

| field | value |
| --- | --- |
| `wasm` | `lib/kido_wasm_entry.wasm` |
| `abi` | `lib/abi.json`: every import and export with its signature |
| `version` | the kido-wasm release the source is (its tag) |
| `commit` | kido-wasm's commit |

## The ABI

A raw `extern "C"` ABI, no wasm-bindgen. The module exports its `memory`,
`wasm_alloc`/`wasm_dealloc` for buffers it reads, and about 140 `vm_*`
functions. It imports eight: `env.host_fetch_disk_chunk(index, ptr, room) ->
length`, which must synchronously copy compressed disk chunk `index` to `ptr`
(at most `room` bytes) and return its length, or a negative number, and
`env.host_fetch_ram_chunk(index, ptr, room) -> length`, the same for the RAM of
a snapshot that is loaded piece by piece, and
`env.host_{sync,extra}_disk_{read,write,flush}` for disks the host reads and
writes itself. Return -1 from those you don't use.
The rest goes through `vm_*`:

- **disk:** `vm_configure_disk(totalBytes, chunkSize, compression, bitmap,
  bitmapLength)` with kido-darwin's `disk.manifest.json` (`compression` 0 raw,
  1 lz4, 2 deflate; the bitmap has a bit per present chunk);
- **boot:** `vm_cold_boot(ramMib, unixTime, kernel, kernelLength, initrd,
  initrdLength, initrdGzip, bootArgs, bootArgsLength, seed, seedLength)` from
  kido-darwin's `manifest.json` `coldBoot`, or `vm_restore_snapshot(ptr,
  length)` of a snapshot `vm_save_snapshot(compression)` made with this same
  build (`vm_snapshot_ptr`, `vm_snapshot_len`, `vm_snapshot_clear`);
- **running:** `vm_step_batch(instructions)`, `vm_stats(ptr)` (pc,
  instructions, exit reason, halted, chunks and bytes fetched, dirty blocks,
  RAM as eight u64), `vm_last_error_ptr`/`vm_last_error_len` after a non-zero
  return. `vm_step_batch` skips the time in which the guest only waits;
  `vm_step_batch_with_time(instructions, nowNs)` keeps the guest's clock at
  yours;
- **speed:** the guest's hot code can be compiled to wasm: `vm_jit_init`, then
  after each batch `vm_jit_poll_invalidations`, `vm_jit_poll_compile_request`,
  `vm_kirito_compile_page` and `vm_jit_register_compiled_page_entries`. A cold
  boot is then about six times as fast;
- **console:** `vm_push_console_input(ptr, length)`, `vm_drain_console()` with
  `vm_console_ptr()`;
- **network:** the guest's TCP as a Wisp v1 mux: `vm_net_set_connected`,
  `vm_net_poll(nowMs)`, `vm_net_push_wisp(ptr, length)`,
  `vm_net_drain_wisp()` with `vm_net_wisp_ptr()`, `vm_net_stream_rx_room(id)`;
- **Metal:** `vm_configure_metal` and `vm_metal_*`, for a WebGPU bridge.

`lib/abi.json` is the ABI of kido-wasm's own v0.11.0 release wasm, and the build
fails if the module it makes has another. The module differs from that release
in what `vm_kirito_compile_page` makes: a user program's code is compiled page
by page. A snapshot is tied to the build
that made it: take one with this package and restore it with the same version.

`THIRD-PARTY-NOTICES.md` has every crate the module links and Rust's standard
library. kido-wasm is Apache-2.0 (`LICENSE`).

## Build

```bash
bash scripts/host-run.sh kido
```

rustup's Rust (the recipe pins it), `cargo build --release --locked --offline
--target wasm32-unknown-unknown -p kido-wasm-entry` over vendored dependencies,
no wasm-opt.
