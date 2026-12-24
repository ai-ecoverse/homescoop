export default async function (ctx) {
  const { run, write, assert } = ctx;
  await ctx.addUser({ name: 'alice' });
  const sh = (s) => run(['bash', '-c', s], { cwd: '/home/alice/t', user: 'alice' });
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const listing = (stdout) => stdout.split('\n').filter((l) => l && !/^rc=/.test(l)).sort();
  const LTO = /-C lto=fat and -C lto=thin aren't available in this rustc: its (?:LLVM 22 can't read the standard library's LLVM 23|LLVM 21 can't read the standard library's LLVM 22) bitcode; build without -C lto \(Cargo: lto = false\)/;
  await write('/home/alice/t/hi.rs', 'fn main() { println!("hi from rustc"); }\n');

  for (const lto of ['fat', 'thin']) {
    const r = await sh(`mkdir -p ../lto-${lto} && cp hi.rs ../lto-${lto}/ && cd ../lto-${lto} && rustc -O -C lto=${lto} hi.rs -o lto.wasm; echo "rc=$?"; ls -A`);
    assert.match(r.stdout, /^rc=1$/m, `#1237 rustc -O -C lto=${lto} is refused: ${out(r)}`);
    assert.match(r.stderr, LTO, `#1237 -C lto=${lto} fails with 0017's reason on stderr: ${out(r)}`);
    console.log(`hygiene: -C lto=${lto} -O: ${r.stderr.trim().split('\n').find((l) => /error/.test(l))}`);
    assert.deepEqual(listing(r.stdout), ['hi.rs'], `#953 a refused -C lto=${lto} leaves no program, objects or temp dirs: ${listing(r.stdout).join(' ')}`);
  }

  const plain = await sh('rustc hi.rs -o hi.wasm && ./hi.wasm && ls -A');
  assert.equal(plain.status, 0, `rustc hi.rs: ${out(plain)}`);
  assert.match(plain.stdout, /^hi from rustc$/m);
  const left = plain.stdout.split('\n').filter((l) => l && l !== 'hi from rustc').sort();
  assert.deepEqual(left, ['hi.rs', 'hi.wasm'], `#953 only the source and the program are left: ${left.join(' ')}`);

  const bad = await sh("printf 'fn main() { let x: u32 = \"no\"; }\\n' > bad.rs; rustc bad.rs -o bad.wasm");
  assert.notEqual(bad.status, 0, 'a type error fails');
  assert.match(bad.stderr, /error\[E0308\]/, `a type error is reported: ${out(bad)}`);
  const leftBad = await sh('ls -A');
  assert.doesNotMatch(leftBad.stdout, /rcgu|^rustc/m, `#953 a failed compile leaves nothing either: ${leftBad.stdout}`);

  await write('/home/alice/t/link.rs', 'extern "C" { fn nope(); }\nfn main() { unsafe { nope() } }\n');
  const link = await sh('mkdir -p lnk && cp link.rs lnk/ && cd lnk && rustc link.rs -o link.wasm; echo "rc=$?"; ls -A');
  assert.match(link.stdout, /^rc=1$/m, `a link failure exits 1: ${out(link)}`);
  assert.match(link.stderr, /rust-lld: error: .*undefined symbol: nope/, `LLD's error is shown: ${out(link)}`);
  assert.match(link.stderr, /linking with rust-lld failed/, `and rustc's: ${out(link)}`);
  assert.deepEqual(listing(link.stdout), ['link.rs'], `#1439 a failed link leaves only its input: ${listing(link.stdout).join(' ')}`);

  await write('/home/alice/t/lib.rs', 'pub fn add(a: i32, b: i32) -> i32 { a + b }\n');
  await write('/home/alice/t/use.rs', 'fn main() { println!("add={}", lto::add(40, 2)); }\n');
  const rlib = await sh('mkdir -p rl && cp lib.rs use.rs rl/ && cd rl && rustc -C lto=fat --crate-type rlib --crate-name lto lib.rs && ls -A');
  assert.equal(rlib.status, 0, `#1464 -C lto=fat --crate-type rlib builds: ${out(rlib)}`);
  assert.deepEqual(listing(rlib.stdout), ['lib.rs', 'liblto.rlib', 'use.rs'], `#1464 the rlib is written, and no temp files are left: ${rlib.stdout}`);
  const linked = await sh('cd rl && rustc --edition 2021 use.rs --extern lto=liblto.rlib -o use.wasm && ./use.wasm && ls -A');
  assert.equal(linked.status, 0, `the -C lto=fat rlib links into a program: ${out(linked)}`);
  assert.match(linked.stdout, /^add=42$/m, `and the program runs: ${out(linked)}`);
  assert.deepEqual(listing(linked.stdout).filter((l) => l !== 'add=42'), ['lib.rs', 'liblto.rlib', 'use.rs', 'use.wasm'], `the link leaves only the program: ${linked.stdout}`);

  const refused = {};
  for (const [dir, flags] of [
    ['mix', '--crate-type rlib,cdylib -C lto=fat'],
    ['st', '--crate-type rlib,staticlib -C lto=thin'],
    ['em', '--crate-type rlib,cdylib -C lto=fat --emit=metadata,link'],
  ]) {
    const r = await sh(`mkdir -p ${dir} && cp lib.rs ${dir}/ && cd ${dir} && rustc ${flags} --crate-name lt lib.rs; echo "rc=$?"; ls -A`);
    assert.match(r.stdout, /^rc=1$/m, `#1543 rustc ${flags} exits 1: ${out(r)}`);
    assert.match(r.stderr, LTO, `#1543 rustc ${flags} prints 0017's refusal: ${out(r)}`);
    refused[flags] = listing(r.stdout);
  }
  const onlyLib = Object.fromEntries(Object.keys(refused).map((k) => [k, ['lib.rs']]));
  assert.deepEqual(refused, onlyLib, `#1543 a refused -C lto build with an rlib among its crate types leaves only lib.rs: ${JSON.stringify(refused)}`);

  const pkg = JSON.parse((await run(['cat', '/node_modules/@ai-ecoverse/wasi-rustc/package.json'], { cwd: '/' })).stdout);
  assert.equal(pkg.slicc.dependencies, undefined, `#1087 no slicc.dependencies: ${JSON.stringify(pkg.slicc.dependencies)}`);
  console.log('hygiene: a compile leaves only its output; a failed link only its input; -C lto is refused with its reason and leaves nothing; an LTO rlib links and runs; no wasm-clang dependency');
}
