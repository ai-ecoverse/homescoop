#!/usr/bin/env bash
set -euo pipefail
ROOT="${HOMESCOOP_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
export HOMESCOOP_ROOT="$ROOT"
# shellcheck source=build-common.sh
source "$ROOT/scripts/build-common.sh"
homescoop_load_recipe wasi-pnpm
COMMIT="$(node "$ROOT/scripts/read-recipe.mjs" wasi-pnpm --field source.commit)"
RUST="$(node "$ROOT/scripts/read-recipe.mjs" wasi-pnpm --field toolchain.rust)"
PATCHES="$HOMESCOOP_PKG/patches"
CHECK="$ROOT/scripts/wasi-pnpm-cargo-test.mjs"

SRC_TGZ="$WORK/pnpm-$COMMIT.tar.gz"
SRC="$WORK/pnpm-cargo-test-$COMMIT"
homescoop_fetch "$SRC_URL" "$SRC_SHA" "$SRC_TGZ"
rm -rf "$SRC"
mkdir -p "$SRC"
tar -xzf "$SRC_TGZ" -C "$SRC" --strip-components=1
for p in "$PATCHES"/*.patch; do
  echo "== patch $(basename "$p")"
  patch -p1 -d "$SRC" <"$p"
done
sed -i.bak '/^# >>> pnpm-managed cargo sources >>>$/,/^# <<< pnpm-managed cargo sources <<<$/d' "$SRC/.cargo/config.toml"

export RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}" CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export PATH="$CARGO_HOME/bin:$PATH"
rustup toolchain install "$RUST" --profile minimal

packages=()
while read -r crate; do
  packages+=(-p "$crate")
done < <(node "$CHECK" crates "$PATCHES")
((${#packages[@]})) || { echo "wasi-pnpm-cargo-test: FAIL the patches change no crate"; exit 1; }

NEXTEST=0.9.154
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) nextest_arch=x86_64-unknown-linux-gnu nextest_sha=4168dffaa1d41dd9490c7027e4f59fe654d0a139cebcc96bf418d42c7c4b0e31 ;;
  *) echo "wasi-pnpm-cargo-test: FAIL no cargo-nextest pin for $(uname -sm)"; exit 1 ;;
esac
NEXTEST_TGZ="$WORK/cargo-nextest-$NEXTEST-$nextest_arch.tar.gz"
homescoop_fetch "https://github.com/nextest-rs/nextest/releases/download/cargo-nextest-$NEXTEST/$(basename "$NEXTEST_TGZ")" "$nextest_sha" "$NEXTEST_TGZ"
mkdir -p "$WORK/bin"
tar -xzf "$NEXTEST_TGZ" -C "$WORK/bin"
export PATH="$WORK/bin:$PATH"

export CARGO_TERM_COLOR=never CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0
export CARGO_BUILD_JOBS=2 CARGO_PROFILE_DEV_CODEGEN_UNITS=4 CARGO_PROFILE_TEST_CODEGEN_UNITS=4
nextest=(cargo "+$RUST" nextest run --locked "${packages[@]}" --lib --bins -E 'not test(=ci_detection::tests::every_ci_info_vendor_is_detected)')
echo "== ${nextest[*]}"
cd "$SRC"
start=$SECONDS
"${nextest[@]}" --no-run
built=$SECONDS

SANDBOX="$WORK/pnpm-cargo-test-home"
rm -rf "$SANDBOX"
mkdir -p "$SANDBOX/config" "$SANDBOX/cache"
: >"$SANDBOX/config/npmrc"
LOG="$WORK/pnpm-cargo-test.log"
status=0
env HOME="$SANDBOX" XDG_CONFIG_HOME="$SANDBOX/config" XDG_CACHE_HOME="$SANDBOX/cache" \
  PNPM_CONFIG_CI=false PNPM_CONFIG_NPMRC_AUTH_FILE="$SANDBOX/config/npmrc" PNPM_TEST_NPMRC_AUTH_FILE="$SANDBOX/config/npmrc" \
  "${nextest[@]}" --no-fail-fast --status-level pass --final-status-level fail 2>&1 | tee "$LOG" || status=$?
echo "== built in $((built - start))s, tested in $((SECONDS - built))s"
node "$CHECK" verdict "$PATCHES" "$LOG" "$status" "$SRC"
