# Negative proof (kido-darwin)

## 26.5.20261129-1: the first release (2026-11-30)

There is no earlier version. The negatives:

- **Unpacked, the image doesn't boot.** kido-wasm reads its disk only through
  `host_fetch_disk_chunk` and `vm_configure_disk`'s present bitmap, so the OCI
  layer's raw+zstd `disk.img` can't be handed to it; `pack.mjs` is what makes
  `share/darwin/chunks/`. `cert/boot.mjs` checks every chunk inflates to one
  non-zero 256 KiB chunk and that `chunks/` holds exactly `presentChunks`.
- **Without `guest.setup`, no network.** `cert/boot.mjs` runs netcat to a name
  before the setup and requires it to fail with no connection reaching the
  host; the same netcat after `netsetup` and the `launchctl load` of notifyd
  and mDNSResponder reaches the host by IP and by name. A cold boot differs
  here from kido's r4 snapshot, which slicc-bios's spike restored with the
  network already up.
