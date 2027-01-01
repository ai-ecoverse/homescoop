#!/usr/bin/env python3
"""Generate a Rust 1.101 bootstrap config for a static WASI-hosted rustc."""

import argparse
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--wasi-sdk", required=True, type=Path)
    parser.add_argument(
        "--program-wasi-sdk",
        type=Path,
        help="the wasi-sdk for wasm32-wasip1, whose libc compiled programs link (default: --wasi-sdk)",
    )
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument(
        "--llvm-config",
        type=Path,
        help="external LLVM for the wasm32-wasip1-threads host (wasi-llvm's bin/llvm-config)",
    )
    parser.add_argument("--build", default="x86_64-unknown-linux-gnu")
    parser.add_argument(
        "--link-arg",
        action="append",
        default=[],
        help="an extra -Clink-arg for the wasm32-wasip1-threads host (rustc.wasm's link)",
    )
    parser.add_argument(
        "--library-path",
        type=Path,
        help="a directory searched for libc.a before the sysroot's (rustc.wasm's link)",
    )
    args = parser.parse_args()
    sdk = args.wasi_sdk.resolve(strict=True)
    sysroot = sdk / "share/wasi-sysroot"
    program_sdk = (args.program_wasi_sdk or args.wasi_sdk).resolve(strict=True)
    program_sysroot = program_sdk / "share/wasi-sysroot"
    linker = program_sdk / "bin/clang"
    host_linker = sdk / "bin/clang++"
    cc = sdk / "bin/wasm32-wasip1-threads-clang"
    cxx = sdk / "bin/wasm32-wasip1-threads-clang++"
    ar = sdk / "bin/ar"
    ranlib = sdk / "bin/ranlib"
    for required in (sysroot, program_sysroot, linker, host_linker, cc, cxx, ar, ranlib):
        if not required.exists():
            parser.error(f"missing wasi-sdk path: {required}")
    # Without --llvm-config, bootstrap builds the in-tree LLVM for the WASI host too.
    host_llvm = ""
    if args.llvm_config:
        llvm_config = args.llvm_config.resolve(strict=True)
        host_llvm = f'llvm-config = "{llvm_config}"\n'
    extra_link = "".join(f'  "-Clink-arg={a}",\n' for a in args.link_arg)
    library_path = f'  "-Lnative={args.library_path.resolve(strict=True)}",\n' if args.library_path else ""
    config = f'''profile = "compiler"
change-id = "ignore"

[build]
build = "{args.build}"
docs = false
compiler-docs = false
extended = false
tools = []
host = ["wasm32-wasip1-threads"]
target = ["{args.build}", "wasm32-wasip1", "wasm32-wasip1-threads"]
cargo-native-static = true

[rust]
codegen-backends = ["llvm"]
deny-warnings = false
debug = false
debuginfo-level = 0
incremental = false
remap-debuginfo = true
strip = false
llvm-bitcode-linker = false
llvm-tools = false

[llvm]
static-libstdcpp = true
ninja = false
download-ci-llvm = false
link-shared = false
targets = "WebAssembly;X86"
experimental-targets = ""

[install]
prefix = "dist"
sysconfdir = "etc"

[target.'wasm32-wasip1']
wasi-root = "{program_sysroot}"
linker = "{linker}"
codegen-backends = ["llvm"]

[target.'wasm32-wasip1-threads']
{host_llvm}wasi-root = "{sysroot}"
# rustc.wasm links through wasi-sdk clang++ rather than the self-contained
# rust-lld, which this build does not ship. -nodefaultlibs drops libc++abi;
# libdl supplies the dlopen stubs that LLVM DynamicLibrary references.
linker = "{host_linker}"
rustflags = [
{library_path}  "-Clink-self-contained=no",
  "-Clink-arg=--sysroot={sysroot}",
  "-Clink-arg=-pthread",
  "-Clink-arg=-lc++abi",
  "-Clink-arg=-ldl",
  "-Clink-arg=-lwasi-emulated-mman",
  "-Clink-arg=-Wl,--max-memory=4294967296",
{extra_link}]
cc = "{cc}"
cxx = "{cxx}"
ar = "{ar}"
ranlib = "{ranlib}"
codegen-backends = ["llvm"]

[target.'{args.build}']
cc = "gcc"
'''
    args.output.write_text(config)


if __name__ == "__main__":
    main()
