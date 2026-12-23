# `@ai-ecoverse/py-kiwisolver`

kiwisolver 1.5.1 for slicc WASIX CPython 3.15 (`cpython-315-wasm32-wasix`). Since the Python 3.15 flip (homescoop#761) this is `latest`; the cp314 builds stay on npm by exact version ([release notes](https://github.com/ai-ecoverse/homescoop/blob/main/docs/release-notes/python-3.15.md)).

`kiwisolver/_cext.cpython-315-wasm32-wasix.so` is a `dylink.0` side module that `python.wasm` loads by `dlopen`.

- **Build:** in homescoop's CI from the PyPI sdist, with wasixcc++ (legacy wasm exceptions, PIC). It is built against `@ai-ecoverse/wasix-python` 3.15.3-9's headers and the libc++ headers of wasix-sysroot 2025.9.30-49's `sysroot-ehpic`, the C++ runtime that `python.wasm` exports.
- **Python range:** 3.15.3-9 or any later 3.15 release. With an older wasix-python, use `@ai-ecoverse/py-kiwisolver@1.5.1-13`.
- **Call signatures:** the no-argument methods and strength getters take CPython's second parameter (`kiwisolver-wasm-call-signatures.patch`, homescoop#588).
