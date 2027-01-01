# Negative proof (wasm-kido)

## 0.9.5-1 (2027-01-01)

`@ai-ecoverse/wasm-kido@0.3.1-1` fails `cert/boot.mjs`, which wants the recipe's
version, and `check-abi.mjs --expect abi.json`: it has no
`env.host_fetch_ram_chunk`, no `vm_jit_*` and no `vm_kirito_*`. `abi.json` is now what `check-abi.mjs` reads from the v0.9.5
release wasm (sha256
`1c0dfab33e7e5541efecbd1f073dbf438800a11dab1e0f5bd0da87d24aec5fb2`).

Without `user-code-units-one-page.patch` the module fails `cert/boot.mjs`'s jit
checks. Without `drop-old-flags-first.patch` it fails the build's random blocks:
65 of 33,051 integer blocks (count 40000, seed 20270101).

## 0.3.1-1: the first release (2026-11-30)

There is no earlier version. The module is built from kido-wasm's source at
v0.3.1; the spike (slicc-bios `spike/kido`) ran kido-wasm's own release wasm
of that tag. The negatives:

- **Another ABI fails the build.** `build.sh` runs `check-abi.mjs --expect
  abi.json`; `abi.json` is what `check-abi.mjs` reads from the v0.3.1 release
  wasm (sha256 `c9077ef973a31b92685c78106fd2714637465dd3d5043b642ceda517815e52a4`).
  kido-wasm's main after v0.3.1 adds Metal graphics, so a bump that changes an
  export fails until `abi.json` is refreshed on purpose.
- **The module needs its host.** `cert/boot.mjs` requires instantiating it
  without `env.host_fetch_disk_chunk` to fail.
