#!/usr/bin/env bash
# See ../REPRODUCE.md for the pinned input directories and toolchain hashes.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
: "${SUDO_SRC:?}" "${WASIX_RUST:?}" "${SYSROOT:?}" "${LIBC_SRC:?}"
out=${1:?absolute empty build directory}
mkdir -p "$out"
[[ -z $(ls -A "$out") && "$out" == /* ]]
cd "$out"
rev=e4cfa9cf7b71e287dd5046633c0f5276072d147d
git -C "$SUDO_SRC" archive "$rev" src/{gettext,pam,sudo/pam.rs,cutils/mod.rs,system/signal/set.rs} | tar xf -
# Supply the WASIX binding selection for mod sys; no Linux target cfg spoofing.
cp src/pam/{sys_linuxpam.rs,sys.rs}
cp "$here/no-terminal.rs" src/pam/rpassword.rs
# askpass helper has no caller in the hook-only conversation.
: >src/pam/askpass.rs
awk '/^pub fn cerr</ || /^pub unsafe fn string_from_ptr\(/{p=1} p{print} /^}/{p=0}' src/cutils/mod.rs >src/cutils-probe.rs
awk '/^\/\/ A signal set that can be used to mask signals/{p=1} p' src/system/signal/set.rs >src/sigset-probe.rs
awk '/^pub const PAM_/{gsub(":", "", $3); gsub(";", "", $6); print "#define",$3,$6}' src/pam/sys.rs >pam-values.h
cp "$here/main.rs" src/main.rs
cp "$here/Cargo.toml" "$here/Cargo.lock" .
"${CLANG:-clang}" --target=wasm32-wasi --sysroot="$SYSROOT" -matomics -mbulk-memory -O2 -std=c11 -D_GNU_SOURCE -Wall -Wextra -Werror -I. -c "$here/libpam.c" -o libpam.o
ar=("$WASIX_RUST"/lib/rustlib/*/bin/llvm-ar)
"${ar[0]}" crs libpam.a libpam.o
export RUSTC="$WASIX_RUST/bin/rustc"
lib="$SYSROOT/lib/wasm32-wasip1"
export RUSTFLAGS="-C link-self-contained=no -L native=$lib -L native=$out -C link-arg=$lib/crt1-command.o"
cargo +1.97.0 build --release --locked --target wasm32-wasmer-wasi --config "patch.crates-io.libc.path=\"$LIBC_SRC\""
