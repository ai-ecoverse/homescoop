#!/usr/bin/env bash
# Assemble a throwaway crate from *committed* files at one revision; never patch a checkout.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
: "${SUDO_SRC:?sudo-rs checkout}" "${WASIX_RUST:?extracted WASIX Rust toolchain}" "${SYSROOT:?extracted package/sysroot}" "${LIBC_SRC:?extracted libc-0.2.186+wasix.1 crate}"
out=${1:?empty build directory (absolute path)}
mkdir -p "$out"
[[ -z $(ls -A "$out") && "$out" == /* ]]
rev=e4cfa9cf7b71e287dd5046633c0f5276072d147d
mkdir "$out/src"
git -C "$SUDO_SRC" archive "$rev" src/{sudoers,defaults,gettext,common,system/interface.rs,exec/mod.rs} | tar xf - -C "$out"
# Keep only data types/display helpers and canonicalization, not the Unix launcher.
cd "$out"
cp "$here/main.rs" src/main.rs
awk '/^pub const HARDENED_ENUM_VALUE_0/{p=1} p' src/common/mod.rs >src/common/values.rs
awk '/^pub fn canonicalize</{p=1} p && /^#\[cfg\(test\)\]/{exit} p' src/common/resolve.rs >src/common/canonical.rs
awk '/^pub enum Umask/{print "#[repr(u32)]";p=1} p{print} p && /^}/{exit}' src/exec/mod.rs >src/umask.rs
cp "$here/Cargo.toml" "$here/Cargo.lock" .
export RUSTC="$WASIX_RUST/bin/rustc"
lib="$SYSROOT/lib/wasm32-wasip1"
export RUSTFLAGS="-C link-self-contained=no -L native=$lib -C link-arg=$lib/crt1-command.o"
cargo +1.97.0 build --release --locked --target wasm32-wasmer-wasi --config "patch.crates-io.libc.path=\"$LIBC_SRC\""
