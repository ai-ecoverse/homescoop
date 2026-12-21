export default async function (ctx) {
  const { run, write, assert } = ctx;
  const out = (r) => `rc=${r.status}\n${r.stdout}${r.stderr}`;
  let r;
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

  await write('home/tt/t.rs', 'pub fn double(x: u32) -> u32 { x * 2 }\n#[test]\nfn doubles() { assert_eq!(double(4), 8); }\n');
  r = await run(['bash', '-c', 'rustc --test t.rs -o t.wasm && ./t.wasm'], { cwd: '/home/tt' });
  assert.equal(r.status, 0, `rustc --test: ${out(r)}`);
  assert.match(r.stdout, /^test doubles \.\.\. ok$/m, out(r));
  assert.match(r.stdout, /^test result: ok\. 1 passed; 0 failed/m, out(r));
  console.log('threads: std::thread links, spawn panics with Unsupported, Builder::spawn returns Err(Unsupported); rustc --test runs its test');
}
