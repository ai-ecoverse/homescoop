const DERIVE = [
  'use proc_macro::TokenStream;',
  '#[proc_macro_derive(Hello)]',
  'pub fn derive(input: TokenStream) -> TokenStream {',
  '    let s = input.to_string();',
  '    let name = s.split_whitespace().skip_while(|w| *w != "struct").nth(1).unwrap().trim_end_matches(|c: char| !c.is_alphanumeric());',
  '    format!("impl {name} {{ pub fn hello() -> &\'static str {{ \\"hello from {name}\\" }} }}").parse().unwrap()',
  '}', '',
].join('\n');

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const out = (r) => `rc=${r.status}\n${r.stdout}${r.stderr}`;
  const W = 'home/ws';
  await write(`${W}/Cargo.toml`, '[workspace]\nmembers = ["hello", "app"]\nresolver = "2"\n');
  await write(`${W}/hello/Cargo.toml`, '[package]\nname = "hello"\nversion = "0.1.0"\nedition = "2021"\n[lib]\nproc-macro = true\n');
  await write(`${W}/hello/src/lib.rs`, DERIVE);
  await write(`${W}/app/Cargo.toml`, '[package]\nname = "app"\nversion = "0.1.0"\nedition = "2021"\n[dependencies]\nhello = { path = "../hello" }\n');
  await write(`${W}/app/src/main.rs`, [
    'use hello::Hello;',
    '#[derive(Hello, Debug, Clone, PartialEq)]',
    'struct Widget { n: u32 }',
    'fn double(x: u32) -> u32 { x * 2 }',
    'fn main() { let w = Widget { n: double(21) }; println!("{} {:?}", Widget::hello(), w.clone()); }',
    '#[cfg(test)] mod t { #[test] fn d() { assert_eq!(super::double(4), 8); } }', '',
  ].join('\n'));
  let r = await run(['cargo', 'build', '--offline', '--release'], { cwd: `/${W}` });
  assert.equal(r.status, 0, `cargo build with a local proc-macro: ${out(r)}`);
  r = await run(['bash', '-c', 'ls target/wasm32-wasip1/release/*.wasm && target/wasm32-wasip1/release/app.wasm'], { cwd: `/${W}` });
  assert.equal(r.status, 0, out(r));
  assert.match(r.stdout, /hello from Widget Widget \{ n: 42 \}/, out(r));
  r = await run(['cargo', 'test', '--offline', '-p', 'app', '--no-run'], { cwd: `/${W}` });
  assert.equal(r.status, 0, `cargo test --no-run: ${out(r)}`);
  r = await run(['bash', '-c', 'for t in target/wasm32-wasip1/debug/deps/app-*.wasm; do "$t"; done'], { cwd: `/${W}` });
  assert.equal(r.status, 0, out(r));
  assert.match(r.stdout, /test result: ok\. 1 passed/, out(r));

  await write('home/pm/hello/lib.rs', DERIVE);
  await write('home/pm/app/main.rs', 'use hello::Hello;\n#[derive(Hello)]\nstruct Gadget;\nfn main() { println!("{}", Gadget::hello()); }\n');
  r = await run(['bash', '-c', 'rustc --edition 2021 --crate-type proc-macro --crate-name hello --extern proc_macro lib.rs && ls -A'], { cwd: '/home/pm/hello' });
  assert.equal(r.status, 0, `rustc --crate-type proc-macro: ${out(r)}`);
  assert.match(r.stdout, /^hello\.wasm$/m, `the proc macro is a program, hello.wasm: ${out(r)}`);
  r = await run(['bash', '-c', 'rustc --edition 2021 main.rs --extern hello=/home/pm/hello/hello.wasm -o app.wasm && ./app.wasm'], { cwd: '/home/pm/app' });
  assert.equal(r.status, 0, `rustc --extern a proc macro, then run: ${out(r)}`);
  assert.equal(r.stdout, 'hello from Gadget\n', out(r));

  await write('home/tt/t.rs', 'pub fn double(x: u32) -> u32 { x * 2 }\n#[test]\nfn doubles() { assert_eq!(double(4), 8); }\n');
  r = await run(['bash', '-c', 'rustc --test t.rs -o t.wasm && ./t.wasm'], { cwd: '/home/tt' });
  assert.equal(r.status, 0, `rustc --test: ${out(r)}`);
  assert.match(r.stdout, /^test doubles \.\.\. ok$/m, out(r));
  assert.match(r.stdout, /^test result: ok\. 1 passed; 0 failed/m, out(r));

  await write('home/th/main.rs', 'fn main() { let r = std::thread::spawn(|| 1).join(); println!("spawn={}", r.is_ok()); }\n');
  r = await run(['rustc', 'main.rs', '-o', 'th.wasm'], { cwd: '/home/th' });
  assert.equal(r.status, 0, `a program naming std::thread links: ${out(r)}`);
  r = await run(['/home/th/th.wasm'], { cwd: '/home/th' });
  assert.notEqual(r.status, 0, `std::thread::spawn panics when the thread can't be spawned (upstream: wasm32-wasip1 has no threads): ${out(r)}`);
  assert.match(r.stderr, /failed to spawn thread: .*kind: Unsupported/, `and says why: ${out(r)}`);
  await write('home/th/builder.rs', 'fn main() {\n    match std::thread::Builder::new().spawn(|| 6 * 7) {\n        Ok(h) => println!("joined {}", h.join().unwrap()),\n        Err(e) => println!("spawn failed: {:?}", e.kind()),\n    }\n    println!("returned");\n}\n');
  r = await run(['bash', '-c', 'rustc builder.rs -o builder.wasm && ./builder.wasm'], { cwd: '/home/th' });
  assert.equal(r.status, 0, `std::thread::Builder::spawn returns at run time, no trap: ${out(r)}`);
  assert.equal(r.stdout, 'spawn failed: Unsupported\nreturned\n', out(r));
  assert.doesNotMatch(r.stderr, /wasm trap/, out(r));
  console.log('procmacro: cargo + local proc-macro derive, cargo test, rustc proc macro --extern, rustc --test, std::thread link and run ok');
}
