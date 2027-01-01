export default async function (ctx) {
  const { run, write, assert } = ctx;
  const { upstream } = ctx.installed[0].homescoop;
  const D = '/home/hello';
  const sh = (script) => run(['bash', '-c', script], { cwd: D });
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-3000)}\n--- stderr\n${r.stderr.slice(-3000)}`;

  await write(`${D}/package.blood`, 'Package {\n    name: "hello"\n    version: "0.1.0"\n    entry: "hello.main"\n}\n');
  await write(`${D}/main.blood`, `namespace hello

pub fn main() needs { std.sys.Stdio, std.sys.Env } fails { std.sys.IoError } {
    let args = std.os.args()
    for a in args { std.sys.Stdio.write_out("arg $a\\n")? }
    let word = std.os.env("CERT_WORD") ?? "none"
    std.sys.Stdio.write_out("word=$word\\n")?
}
`);
  await write(`${D}/hello_tests.blood`, `namespace hello

test "passes" { assert 1u64 + 1u64 == 2u64 }
test "skips" { std.test.skip("not today") }
`);
  await write('/home/one/ops.blood', `pub fn main() fails { std.sys.IoError, std.Malformed, std.sys.Nonzero } {
    provide { std.sys.Host } {
        std.sys.Fs.make_dir_all("d/e")?
        std.sys.write_text("d/e/x.txt", "héllo\\n")?
        std.sys.write_text("d/y.txt", "y")?
        for e in std.sys.Fs.list("d")? { std.sys.Stdio.write_out("entry \${e.name}\\n")? }
        std.sys.Stdio.write_out(std.sys.Fs.read_text("d/e/x.txt")?)?
        let r = try { std.sys.Fs.read_text("nope")? } catch { std.sys.IoError { kind, path } => "error $kind $path", std.Malformed { .. } => "malformed" }
        std.sys.Stdio.write_out("$r\\n")?
        let cmd = std.sys.command("ls")
        std.sys.arg(mut cmd, "d")
        let listed = std.sys.Process.run(cmd)?
        std.sys.Stdio.write_out("ls says: \${listed.stdout}")?
    }
}
`);

  const ver = await sh('blood --version');
  assert.equal(ver.status, 0, out(ver));
  assert.ok(ver.stdout.includes(upstream), out(ver));

  const check = await sh('blood check');
  assert.equal(check.status, 0, out(check));

  const ran = await sh("CERT_WORD=tea blood run -- 'two words' b");
  assert.equal(ran.status, 0, out(ran));
  assert.equal(ran.stdout, 'arg two words\narg b\nword=tea\n', out(ran));

  const built = await sh('blood build --release -o /home/hello/hello.wasm && ./hello.wasm x; stat -c %A hello.wasm');
  assert.equal(built.status, 0, out(built));
  assert.ok(built.stdout.endsWith('arg x\nword=none\n-rwxr-xr-x\n'), out(built));

  const tested = await sh('blood test');
  assert.equal(tested.status, 0, out(tested));
  assert.match(tested.stdout + tested.stderr, /skip cases=1: not today/, out(tested));
  assert.match(tested.stdout + tested.stderr, /executed=2 passed=1 failed=0 skipped=1/, out(tested));

  await write(`${D}/bad_tests.blood`, 'namespace hello\n\ntest "wrong sum" { assert 1u64 + 1u64 == 3u64 }\n');
  const failing = await sh('blood test');
  assert.notEqual(failing.status, 0, out(failing));
  assert.match(failing.stdout + failing.stderr, /hello\.wrong sum/, out(failing));
  assert.match(failing.stdout + failing.stderr, /picked=3 .*passed=1 failed=1 skipped=1/, out(failing));

  await write(`${D}/bad_tests.blood`, 'namespace hello\n\nfn oops() -> u64 { "text" }\n');
  const wrong = await sh('blood check');
  assert.notEqual(wrong.status, 0, out(wrong));
  assert.match(wrong.stdout + wrong.stderr, /oops/, out(wrong));

  await write('/home/loan/package.blood', 'Package {\n    name: "loan"\n    version: "0.1.0"\n    entry: "loan.main"\n}\n');
  await write('/home/loan/main.blood', `namespace loan

struct P { s: [u8], n: u64 }
enum E { A { p: P }, B { x: u64 } }
struct Out { v: view P }

fn stash(mut out: Out, e: E) { match e { E.A { p } => { out.v = p }, E.B => () } }

fn f(s: [u8], other: view P) -> u64 {
    let cell = E.A { p: P { s, n: 1u64 } }
    let out = Out { v: other }
    stash(mut out, cell)
    cell = E.B { x: 2u64 }
    out.v.n
}

pub fn main() { }
`);
  const loan = await run(['blood', 'check'], { cwd: '/home/loan' });
  assert.match(loan.stdout + loan.stderr, /live_view: cannot mutate or move `cell` while view `out` borrows it/, `blood check refuses to overwrite a value that a view still uses: ${out(loan)}`);
  assert.notEqual(loan.status, 0, out(loan));

  const ops = await run(['bash', '-c', 'blood run ops.blood; stat -c %s d/e/x.txt'], { cwd: '/home/one' });
  assert.equal(ops.status, 0, out(ops));
  assert.equal(ops.stdout, 'entry e\nentry y.txt\nhéllo\nerror No such file or directory nope\nls says: e\ny.txt\n7\n', out(ops));
}
