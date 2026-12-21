const REASON = "rustdoc isn't available in slicc";

const WS = {
  'Cargo.toml': '[workspace]\nmembers = ["a", "b"]\nresolver = "2"\n',
  'a/Cargo.toml': '[package]\nname = "a"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nb = { path = "../b" }\n',
  'a/src/main.rs': 'fn main() {\n    println!("a: two={}", b::two());\n}\n',
  'b/Cargo.toml': '[package]\nname = "b"\nversion = "0.1.0"\nedition = "2021"\n',
};
const lib = (want) => `/// \`\`\`\n/// assert_eq!(b::two(), 2);\n/// \`\`\`\npub fn two() -> u32 {\n    2\n}\n\n#[cfg(test)]\nmod t {\n    #[test]\n    fn two() {\n        assert_eq!(super::two(), ${want});\n    }\n}\n`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const dave = await ctx.addUser({ name: 'dave' });
  const W = '/home/dave/dw';
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const sh = (s, env = {}) => run(['bash', '-c', s], { cwd: W, user: 'dave', env });
  const put = async (files) => {
    for (const [path, text] of Object.entries(files)) await write(`${W}/${path}`, text);
    const r = await run(['chown', '-R', `${dave.uid}:${dave.gid}`, '/home/dave'], { cwd: '/home' });
    assert.equal(r.status, 0, `chown: ${out(r)}`);
  };
  await put({ ...WS, 'b/src/lib.rs': lib(2) });

  let r = await sh('cargo run --offline -p a');
  assert.equal(r.status, 0, `cargo run -p a: ${out(r)}`);
  assert.equal(r.stdout, 'a: two=2\n', out(r));

  r = await sh('cargo test --offline');
  assert.equal(r.status, 0, `cargo test in the workspace: ${out(r)}`);
  assert.match(r.stdout, /test t::two \.\.\. ok/, out(r));
  assert.match(r.stderr, new RegExp(`warning: doc tests skipped: ${REASON}`), out(r));

  r = await sh('cargo test --offline -p b', { RUSTDOC: '/nope/rustdoc' });
  assert.equal(r.status, 0, `RUSTDOC=/nope/rustdoc cargo test -p b: ${out(r)}`);
  assert.match(r.stderr, new RegExp(`warning: doc tests skipped: ${REASON}`), `the configured path gets the same skip: ${out(r)}`);

  await put({ 'b/src/lib.rs': lib(3) });
  r = await sh('cargo test --offline -p b');
  assert.equal(r.status, 101, `a failing unit test fails cargo test: ${out(r)}`);
  assert.match(r.stdout, /running 1 test\ntest t::two \.\.\. /, out(r));
  assert.doesNotMatch(r.stdout, /test t::two \.\.\. ok/, out(r));
  assert.match(r.stderr, /error: test failed, to rerun pass `-p b --lib`/, out(r));
  assert.doesNotMatch(r.stderr, /doc tests skipped/, `fail-fast stops before the doc tests: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /os error 44/, out(r));
  r = await sh('cargo test --offline --no-fail-fast -p b');
  assert.equal(r.status, 101, `--no-fail-fast: the failing unit test still decides the exit status: ${out(r)}`);
  assert.doesNotMatch(r.stdout, /test t::two \.\.\. ok/, out(r));
  assert.match(r.stderr, new RegExp(`warning: doc tests skipped: ${REASON}`), `with the skip: ${out(r)}`);
  assert.match(r.stderr, /error: 1 target failed:\n\s+`-p b --lib`/, out(r));
  assert.doesNotMatch(r.stderr, /os error 44|process `rustdoc/, out(r));
  await put({ 'b/src/lib.rs': lib(2) });

  r = await sh('cargo doc --offline', { RUSTDOC: '/nope/rustdoc' });
  assert.equal(r.status, 101, `RUSTDOC=/nope/rustdoc cargo doc: ${out(r)}`);
  assert.match(r.stderr, new RegExp(`cargo doc needs rustdoc: ${REASON}`), out(r));
  assert.doesNotMatch(r.stderr, /os error 44/, out(r));

  for (const [args, env] of [['-p b', {}], ['-p b --lib', {}], ['-p a --bin a', {}], ['-p b', { RUSTDOC: '/nope/rustdoc' }]]) {
    const what = `${env.RUSTDOC ? `RUSTDOC=${env.RUSTDOC} ` : ''}cargo rustdoc ${args}`;
    r = await sh(`cargo rustdoc --offline ${args}`, env);
    assert.equal(r.status, 101, `${what}: ${out(r)}`);
    assert.match(r.stderr, new RegExp(`cargo rustdoc needs rustdoc: ${REASON}`), `${what}: ${out(r)}`);
    assert.doesNotMatch(r.stderr, /os error 44|could not execute process/, `${what}: ${out(r)}`);
  }
  r = await sh('[ -e target/doc ] && echo doc; [ -e target/wasm32-wasip1/doc ] && echo target-doc; stat -c %U target');
  assert.equal(r.stdout, 'dave\n', `no target/doc, and target/ is dave's: ${out(r)}`);

  r = await sh('cargo run --offline -p a');
  assert.equal(r.status, 0, `cargo run -p a still works: ${out(r)}`);
  assert.equal(r.stdout, 'a: two=2\n', out(r));
  console.log('rustdoc: the skip with a failing unit test, RUSTDOC=/nope/rustdoc, cargo rustdoc -p/--lib/--bin in a workspace as dave');
}
