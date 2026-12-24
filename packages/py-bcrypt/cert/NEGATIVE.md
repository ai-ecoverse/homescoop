# py-bcrypt: negative proof

## pip-check.mjs: 5.1.0-1 has the old wheel tag (5.1.0-2; homescoop#2605; 2026-12-23)

npm's 5.1.0-1 on wasix-python 3.15.3-9 fails it: `pip check` exits 1 with `bcrypt 5.1.0 is not supported on this platform`. `negatives` in `cert/meta.json` runs it in the `cert` job.

## 5.1.0-1: bcrypt 5.1.0, built from source (2026-12-09)

### 5.0.0-2 fails the 5.1.0 specs

npm `@ai-ecoverse/py-bcrypt@5.0.0-2` is bcrypt 5.0.0: `import.mjs` wants
`importlib.metadata.version("bcrypt")` and `bcrypt.__version__` 5.1.0 and gets
5.0.0, and `bcrypt.mjs` stops on `out.version` (5.0.0, want 5.1.0) before
its known answers. The known answers themselves are the same strings for
CPython's bcrypt 5.0.0 and 5.1.0 (the PyPI wheels, same inputs), as are the
error classes of the two new error inputs (a salt with a fourth `$` field,
which goes through 5.1.0's rewritten salt split, and a 73-byte password):
`ValueError` on both.

### Without `getrandom-dl.patch` for 0.4.3, nothing builds

bcrypt 5.1.0's `src/_bcrypt/Cargo.lock` takes getrandom 0.4.3, whose
`backends.rs` sends every WASI `target_env` but `p1` to its preview 2/3
backend. On `wasm32-wasmer-wasi-dl` with the patch reversed, `cargo build
--locked --release --target wasm32-wasmer-wasi-dl -p getrandom`:

```
error: Unknown version of WASI (only previews 1, 2 and 3 are supported)
 --> homescoop-crates/getrandom-0.4.3/src/backends/wasi_p2_3.rs:7:1
```

The 0.3.3 patch (the one before this release) doesn't apply to 0.4.3
without fuzz: `patch -F0` refuses its hunk (its last context line,
`} else if #[cfg(target_env = "p2")] {`, is `} else {` in 0.4.3). The
rewritten patch applies with `-F0`.

### 5.0.0-1's build.sh stops on the series pin

5.0.0-2 was a repack, so build.sh never ran against the series range
(homescoop#1939) in package.json. Its check wanted
`>=3.15.0-8 <3.15.1` and exits 1 on `pythonSeries('3.15.0-8')`
(`homescoop py-bcrypt: built against wasix-python 3.15.0-8, package wants
>=3.15.0-8 <3.15.1 || >=3.15.1-1 <3.15.2 || …`). build.sh now compares
with `pythonSeries()` of the python.wasm it builds against.

## python-range.mjs: 5.0.0-1 nests a second python under a later 3.15 patch release (5.0.0-2; homescoop#1939; 2026-11-18)

npm `@ai-ecoverse/py-bcrypt@5.0.0-1` takes wasix-python as the patch-line range. `npm install --package-lock-only` of its tarball beside a stand-in `@ai-ecoverse/wasix-python` 3.15.2-1 (a package.json-only tarball, `python-range.mjs`'s `fakePython`) resolves a second python from the registry: `node_modules/@ai-ecoverse/py-bcrypt/node_modules/@ai-ecoverse/wasix-python` 3.15.0-10. `_slicc_site` refuses a py-\* whose python isn't the one running, so on wasix-python 3.15.2-1 its import would fail. 5.0.0-2's repack, with the series range, resolves one python, at the top level, with 3.15.1-1, 3.15.2-1 and 3.15.29-1 stand-ins and with the floor and newest from npm.

## 5.0.0-1: the first build (2026-11-17)

There is no earlier py-bcrypt. The negatives are the two crate patches this
build takes from `scripts/rust-pyext/`, each left out once.

### Without `getrandom-dl.patch`, nothing builds

getrandom 0.3.3 picks its WASI backend by `target_env` (`p1`, `p2`) and
refuses `dl`, the environment of wasix-org/rust's `wasm32-wasmer-wasi-dl`:

```
error: Unknown version of WASI (only previews 1 and 2 are supported) or Rust version older than 1.80 was used
```

With the patch, `dl` takes the preview 1 backend (`random_get` from
`wasi_snapshot_preview1`), and `cert/bcrypt.mjs` sees 20 different salts.

### Without `target-lexicon-dl.patch`, nothing builds

As for py-cryptography: pyo3's build script panics with
`Unrecognized TARGET environment variable value: UnrecognizedEnvironment("dl")`.

## Specs non-vacuous

`bcrypt.mjs` compares `hashpw` and `kdf` with the exact strings CPython's
bcrypt 5.0.0 (the PyPI wheel) gives for the same inputs, needs `checkpw` to
refuse a wrong password, and needs each bad input to raise its exception
class: a build where they panicked would end python with a trap
(panic=abort) and fail on the exit status.
