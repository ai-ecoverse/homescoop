import { verdict, waits } from '../../../scripts/wasm-waits.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasi-cargo/bin/cargo.wasm';
const CRATES = 40;
const ROUNDS = 3;

export default async function (ctx) {
  const { run, write, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/cargo.wasm', waits(await readBytes(WASM)));
  assert.ok(ok, line);

  const W = '/home/sleep';
  const manifest = (name, deps) => `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n${deps.map((n) => `c${n} = { path = "../c${n}" }\n`).join('')}`;
  const all = Array.from({ length: CRATES }, (_, i) => i);
  const values = [];
  for (const i of all) {
    const below = [i - 8, i - 11].filter((n) => n >= 0);
    values.push(below.reduce((sum, n) => sum + values[n], i));
    await write(`${W}/c${i}/Cargo.toml`, manifest(`c${i}`, below));
    if (i % 10 === 3) await write(`${W}/c${i}/build.rs`, 'fn main() { println!("cargo::rustc-env=N=1"); }\n');
    await write(`${W}/c${i}/src/lib.rs`, `pub fn f() -> u64 { ${[i, ...below.map((n) => `c${n}::f()`)].join(' + ')} }\n`);
  }
  await write(`${W}/app/Cargo.toml`, manifest('app', all));
  await write(`${W}/app/src/main.rs`, `fn main() { println!("{}", ${all.map((i) => `c${i}::f()`).join(' + ')}); }\n`);
  const want = `${values.reduce((a, b) => a + b, 0)}\n`;
  for (let round = 1; round <= ROUNDS; round++) {
    const r = await run(['bash', '-c', 'rm -rf target && cargo build --offline -j8 && target/wasm32-wasip1/debug/app.wasm'], { cwd: `${W}/app` });
    assert.equal(r.status, 0, `build ${round} of ${CRATES + 1} crates with -j8: rc=${r.status}\n${r.stderr.slice(-2500)}`);
    assert.equal(r.stdout, want, `build ${round}: the program's answer`);
  }
  console.log(`sleep: ${line}; ${ROUNDS} clean builds of ${CRATES + 1} crates with -j8`);
}
