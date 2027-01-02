# Reproduce the spike

Bash, git, curl, tar, shasum, rustup and Node 26+. Run from this homescoop branch's root. All guest writes are to a new memory root. Build products and compiler logs go into a new scratch directory, not `packages/`. Only the Darwin arm64 run was measured; the Linux toolchain asset pin below is from the same homescoop recipe.

```bash
set -eu -o pipefail
spike=$PWD/docs/spikes/sudo-rs
npm ci --ignore-scripts --no-audit --no-fund
export PATH="$HOME/.cargo/bin:$PATH"
rustup toolchain install 1.97.0 --profile minimal
work=$(mktemp -d); cd "$work"; work=$PWD
export SUDO_SRC="$work/sudo" WASIX_RUST="$work/wr" SYSROOT="$work/package/sysroot" LIBC_SRC="$work/libc-0.2.186+wasix.1"
git clone -q --depth 1 -b v0.2.15 https://github.com/trifectatechfoundation/sudo-rs "$SUDO_SRC"
test "$(git -C "$SUDO_SRC" rev-parse HEAD)" = e4cfa9cf7b71e287dd5046633c0f5276072d147d
case $(uname -sm) in
  'Darwin arm64') triple=aarch64-apple-darwin; sha=815927a3894ac7a0d4b9709a5825a85678c94733225b9e4da574cfb9674b4059;;
  'Linux x86_64') triple=x86_64-unknown-linux-gnu; sha=b57356d9592fdf6aa7c3b65f83ad7b6c9879a99263b6337f04ee652c704cacd9;;
  *) echo 'no pinned WASIX Rust asset for this host' >&2; exit 1;;
esac
fetch() { curl -fLsS --retry 2 "$1" -o "$3" && printf '%s  %s\n' "$2" "$3" | shasum -a 256 -c -; }
fetch "https://github.com/wasix-org/rust/releases/download/v2026-09-18.1%2Brust-1.97/rust-toolchain-$triple.tar.gz" "$sha" rust.tgz
fetch 'https://registry.npmjs.org/@ai-ecoverse/wasix-sysroot/-/wasix-sysroot-2025.9.30-44.tgz' baccd02c2914f1378889d308eb6d805d60637ee16e693100fcb7d22cddbbf240 sys.tgz
fetch 'https://cargo-registry.wasix.org/api/v1/crates/libc/0.2.186+wasix.1/download' 8a0e2d795fc5ff346e240901da8607885eb94938cc4f8b3073dd135487ddd931 libc.crate
mkdir "$WASIX_RUST"; tar xzf rust.tgz -C "$WASIX_RUST"
chmod +x "$WASIX_RUST"/bin/* "$WASIX_RUST"/lib/rustlib/*/bin/* "$WASIX_RUST"/lib/rustlib/*/bin/gcc-ld/*
tar xzf sys.tgz package/sysroot package/package.json; tar xzf libc.crate
"$WASIX_RUST/bin/rustc" -vV; "$WASIX_RUST/bin/rustc" --print cfg --target wasm32-wasmer-wasi
```

## Positive: build and run the policy probe

```bash
"$spike/build-policy.sh" "$work/probe"
wasm=$work/probe/target/wasm32-wasmer-wasi/release/policy-probe.wasm
wc -c "$wasm"
node "$spike/compare.mjs" "$wasm" > "$work/matrix.jsonl"
diff -u "$spike/evidence/matrix.jsonl" "$work/matrix.jsonl"
```

The runner asserts the outcomes as well as recording them. One kernel `console.warn` on the unsupported command-path glob is expected on the host's stderr. `main.rs` and `Cargo.toml` are inputs to `build-policy.sh`, not a standalone source distribution; do not `cargo build` in the docs directory. The assembly script uses `git archive` of the exact revision, including `src/sudoers` without edits. It extracts enum values/display helpers, `Umask`, and canonicalization from the pinned files to avoid pulling in the Unix exec layer. No Wasm, downloaded crates or generated upstream sources are committed.

## Negative: upstream build attempts and sysroot links

The following records Cargo stderr and asserts a build failure rather than short-circuiting on the first one. It changes only the lockfile in the disposable upstream clone. `--message-format=short` keeps each compiler diagnostic and its location together. No `--cfg target_os="linux"`, blanket `--allow-undefined`, fake PAM, or patched-out security checks.

```bash
cd "$SUDO_SRC"
lib=$SYSROOT/lib/wasm32-wasip1
export RUSTC="$WASIX_RUST/bin/rustc"
export RUSTFLAGS="-C link-self-contained=no -L native=$lib -C link-arg=$lib/crt1-command.o"
failbuild() {
  local log=$1; shift; local rc=0
  cargo +1.97.0 build --release --locked --message-format=short "$@" >"$work/$log.txt" 2>&1 || rc=$?
  tail -1 "$work/$log.txt"; test "$rc" -eq 101
}
target=(--target wasm32-wasmer-wasi)
patch_libc=(--config "patch.crates-io.libc.path=\"$LIBC_SRC\"")
failbuild stock-lib "${target[@]}" --lib
failbuild stock-sudo "${target[@]}" --bin sudo
failbuild stock-visudo "${target[@]}" --bin visudo
cargo +1.97.0 update "${patch_libc[@]}" -p libc --precise '0.2.186+wasix.1'
failbuild fork-lib "${target[@]}" "${patch_libc[@]}" --lib
failbuild fork-sudo "${target[@]}" "${patch_libc[@]}" --bin sudo
failbuild fork-visudo "${target[@]}" "${patch_libc[@]}" --bin visudo
failbuild apparmor "${target[@]}" "${patch_libc[@]}" --bin sudo --features apparmor
unset RUSTC RUSTFLAGS
git restore Cargo.lock # scratch clone only
rustup target add --toolchain 1.97.0 wasm32-wasip1
failbuild p1-lib --target wasm32-wasip1 --lib
```

```bash
cd "$work"
ld=("$WASIX_RUST"/lib/rustlib/"$triple"/bin/gcc-ld/wasm-ld)
for sym in pam openpty close_range setresuid; do
  args=(--export="$sym"); if [[ $sym == pam ]]; then args=(-lpam); fi
  rc=0; echo "== $sym"
  "${ld[0]}" --no-entry -L"$lib" "$lib/crt1-reactor.o" -lc -lutil -lclang_rt.builtins-wasm32 "${args[@]}" -o "link-$sym.wasm" || rc=$?
  echo "status $rc"
done
# Optional symbol inventory; these are definitions, not proof of runtime behaviour.
"$WASIX_RUST/lib/rustlib/$triple/bin/llvm-nm" --defined-only "$lib/libc.a" > libc-defs.txt
```

Expected results: [report](README.md) and [link transcript](evidence/sysroot-link.txt). The stored compiler transcripts omit Cargo progress lines/absolute work paths; they retain the errors, warnings and summaries. To compare a full per-target log, filter with `grep -E '^(src/|error:|warning:)'`.
