import { vendor } from '../../../scripts/browser-cert/crates.mjs';

const CRATES = [
  ['libc', '0.2.192', '8cccbe505377e09edd634cc071be482879f2a2c6e8503a71693da34dba924308'],
  ['num-traits', '0.2.19', '071dfc062690e90b734c0b2273ce72ad0ffa95f0c74596bc250dcfd960262841'],
  ['autocfg', '1.5.2', '107d767ae7f210ff0fc54d5c3a5b82d419af40bac5d038cc0a8a85c1c9720d0c'],
  ['rustversion', '1.0.23', 'cf54715a573b99ac80df0bc206da022bcd442c974952c7b9720069370852e21f'],
];

const COMPILERS = [
  { why: 'nobody names one', cc: 'cc', cxx: 'c++' },
  { why: 'CC in the environment', env: { CC: 'mine' }, cxx: 'c++' },
  { why: 'TARGET_CC in the environment', env: { TARGET_CC: 'mine' }, cxx: 'c++' },
  { why: 'HOST_CC in the environment', env: { HOST_CC: 'mine' }, cxx: 'c++' },
  { why: 'CC_wasm32_wasip1 in the environment', env: { CC_wasm32_wasip1: 'mine' }, cc: 'mine', cxx: 'c++' },
  { why: 'CXX in the environment', env: { CXX: 'mine' }, cc: 'cc' },
  { why: 'TARGET_CXX in the environment', env: { TARGET_CXX: 'mine' }, cc: 'cc' },
  { why: 'CXX_wasm32_wasip1 in the environment', env: { CXX_wasm32_wasip1: 'mine' }, cc: 'cc', cxx: 'mine' },
  { why: 'CC in [env]', config: 'CC = "mine"', cxx: 'c++' },
  { why: 'CC_wasm32-wasip1 in [env]', config: '"CC_wasm32-wasip1" = "mine"', cxx: 'c++' },
  { why: 'CC_wasm32_wasip1 in [env]', config: 'CC_wasm32_wasip1 = "mine"', cc: 'mine', cxx: 'c++' },
  { why: 'CXX_wasm32-wasip1 in [env]', config: '"CXX_wasm32-wasip1" = "mine"', cc: 'cc' },
];

export default async function (ctx) {
  const { run, write, readBytes, assert, addUser } = ctx;
  const rosa = await addUser({ name: 'rosa' });
  const H = '/home/rosa';
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-3000)}`;
  const own = async () => assert.equal((await run(['chown', '-R', `${rosa.uid}:${rosa.gid}`, H], { cwd: '/' })).status, 0);
  const cargo = (dir, args, env = {}) => run(['bash', '-c', `cargo ${args}`], { cwd: `${H}/${dir}`, user: 'rosa', env });
  const manifest = (name, more = '') => `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n${more}`;
  const modules = async (path) => [...new Set(WebAssembly.Module.imports(await WebAssembly.compile(await readBytes(path))).map((i) => i.module))];

  const config = await vendor({ write, to: `${H}/vendor`, crates: CRATES });
  await write(`${H}/app/.cargo/config.toml`, config);
  await write(`${H}/app/Cargo.toml`, manifest('app', `\n[dependencies]\n${CRATES.filter(([n]) => n !== 'autocfg').map(([n, v]) => `${n} = "=${v}"\n`).join('')}`));
  await write(`${H}/app/src/main.rs`, `#[rustversion::since(1.101)]
const NEW: bool = true;
#[rustversion::before(1.101)]
const NEW: bool = false;

fn main() {
    println!("{} {} {}", num_traits::pow(2u32, 5), libc::EINVAL, NEW);
    println!("{:?}", std::process::Command::new("rustc").output().map_err(|e| e.kind()).err());
}
`);
  await own();
  let r = await cargo('app', 'run --offline');
  assert.equal(r.status, 0, `libc, num-traits and rustversion build: ${out(r)}`);
  assert.equal(r.stdout, '32 28 true\nSome(Unsupported)\n', out(r));
  assert.deepEqual(await modules(`${H}/app/target/wasm32-wasip1/debug/app.wasm`), ['wasi_snapshot_preview1'], 'the program still imports only WASI');

  await write(`${H}/fails/Cargo.toml`, manifest('fails'));
  await write(`${H}/fails/src/main.rs`, 'fn main() {}\n');
  await write(`${H}/fails/build.rs`, 'fn main() { println!("cargo::warning=soon"); eprintln!("the reason"); std::process::exit(3); }\n');
  await own();
  r = await cargo('fails', 'build --offline');
  assert.equal(r.status, 101, out(r));
  assert.match(r.stderr, /failed to run custom build command for `fails[\s\S]*\(exit status: 3\)\n\s*--- stdout\n\s*cargo::warning=soon\n+\s*--- stderr\n\s*the reason\n/, `a failed build script shows what it said: ${out(r)}`);

  await write(`${H}/macros/Cargo.toml`, manifest('macros', '\n[lib]\nproc-macro = true\n'));
  await write(`${H}/macros/src/lib.rs`, 'use proc_macro::TokenStream;\n#[proc_macro]\npub fn version(_: TokenStream) -> TokenStream {\n    let o = std::process::Command::new("rustc").arg("--version").output().unwrap();\n    format!("{:?}", String::from_utf8(o.stdout).unwrap().split(\' \').next().unwrap()).parse().unwrap()\n}\n');
  await write(`${H}/uses/Cargo.toml`, manifest('uses', '\n[dependencies]\nmacros = { path = "../macros" }\n'));
  await write(`${H}/uses/src/main.rs`, 'fn main() { println!("{} {:?}", macros::version!(), std::env::var("CC_wasm32_wasip1").ok()); }\n');
  await own();
  r = await cargo('uses', 'run --offline');
  assert.equal(r.status, 0, `a macro that starts rustc: ${out(r)}`);
  assert.equal(r.stdout, 'rustc None\n', `and cargo run doesn't name a C compiler: ${out(r)}`);

  await write(`${H}/cc/Cargo.toml`, manifest('cc'));
  await write(`${H}/cc/build.rs`, 'fn main() {\n    let v = |n: &str| std::env::var(n).unwrap_or("-".into());\n    println!("cargo::rustc-env=SEEN={} {}", v("CC_wasm32_wasip1"), v("CXX_wasm32_wasip1"));\n}\n');
  await write(`${H}/cc/src/main.rs`, 'fn main() { println!("{}", env!("SEEN")); }\n');
  for (const { why, env = {}, config: table = '', cc = '-', cxx = '-' } of COMPILERS) {
    await write(`${H}/cc/.cargo/config.toml`, table ? `[env]\n${table}\n` : '');
    await own();
    r = await cargo('cc', 'clean -q && cargo run -q --offline', env);
    assert.equal(r.status, 0, `${why}: ${out(r)}`);
    assert.equal(r.stdout, `${cc} ${cxx}\n`, `${why}: the C and C++ compiler a build script gets`);
  }
  console.log(`build-scripts: libc, num-traits and rustversion build, and the program imports only WASI; a failed build script shows its output; a macro starts rustc; ${COMPILERS.length} rows for the C compiler`);
}
