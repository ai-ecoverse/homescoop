const PROGRAM = `use std::fs;
use std::io::{Read, Write};
use std::process::{Command, Stdio};

fn sh(script: &str) -> Command {
    let mut c = Command::new("bash");
    c.args(["-c", script]);
    c
}

fn text(c: &mut Command) -> String {
    match c.output() {
        Ok(o) => format!("{:?} {}", String::from_utf8_lossy(&o.stdout), o.status),
        Err(e) => format!("{:?}", e.kind()),
    }
}

fn main() {
    match Command::new("rustc").arg("--version").output() {
        Ok(o) => println!("rustc: {}", String::from_utf8_lossy(&o.stdout).starts_with("rustc ")),
        Err(e) => {
            println!("rustc: {:?}: {e}", e.kind());
            println!("read-only: {}", fs::metadata("rw").unwrap().permissions().readonly());
            return;
        }
    }
    println!("status: {:?}", sh("exit 3").status().unwrap().code());
    println!("missing: {}", text(&mut Command::new("no-such-program")));
    println!("env: {}", text(sh("echo \${A-none} \${HOME-none}").env("A", "1").env_remove("HOME")));
    println!("folder: {}", text(sh("pwd").current_dir("/tmp")));
    std::env::set_current_dir("sub").unwrap();
    println!("after a change of folder: {}", text(&mut sh("pwd")));
    std::env::set_current_dir("..").unwrap();
    let mut cat = Command::new("cat").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    cat.stdin.take().unwrap().write_all(b"through a pipe").unwrap();
    println!("pipes: {:?}", String::from_utf8(cat.wait_with_output().unwrap().stdout).unwrap());
    let both = sh("for ((i = 0; i < 20000; i++)); do echo out$i; echo err$i >&2; done").output().unwrap();
    println!("both outputs: {} {}", both.stdout.len(), both.stderr.len());
    println!("null: {}", text(sh("echo lost && cat").stdout(Stdio::null())));
    let first = Command::new("echo").arg("a pipeline").stdout(Stdio::piped()).spawn().unwrap();
    println!("pipeline: {}", text(Command::new("cat").stdin(first.stdout.unwrap())));
    let (mut reader, writer) = std::io::pipe().unwrap();
    println!("io::pipe: {:?}", sh("echo one").stdout(writer).status().unwrap().code());
    let mut line = String::new();
    reader.read_to_string(&mut line).unwrap();
    println!("io::pipe: {line:?}");
    let mut sleep = Command::new("sleep").arg("60").spawn().unwrap();
    println!("running: {:?}", sleep.try_wait().unwrap());
    sleep.kill().unwrap();
    let status = sleep.wait().unwrap();
    println!("killed: {status} {:?} {}", status.code(), status.success());
    let read_only = |path: &str| fs::metadata(path).unwrap().permissions().readonly();
    println!("read-only: {} {} {} {} {}", read_only("ro"), read_only("rw"), read_only("link"), read_only("."), fs::File::open("ro").unwrap().metadata().unwrap().permissions().readonly());
}
`;

const WANT = `rustc: true
status: Some(3)
missing: NotFound
env: "1 none\\n" exit status: 0
folder: "/tmp\\n" exit status: 0
after a change of folder: "/home/pia/p/sub\\n" exit status: 0
pipes: "through a pipe"
both outputs: 168890 168890
null: "" exit status: 0
pipeline: "a pipeline\\n" exit status: 0
io::pipe: Some(0)
io::pipe: "one\\n"
running: None
killed: signal: 9 None false
read-only: true false true false true
`;

const PLAIN = `rustc: Unsupported: operation not supported on this platform
read-only: true
`;

export default async function (ctx) {
  const { run, write, readBytes, assert, addUser } = ctx;
  const pia = await addUser({ name: 'pia' });
  const P = '/home/pia/p';
  const sh = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: P, user: 'pia' });
    assert.equal(r.status, 0, `${script}: rc=${r.status}\n${r.stdout.slice(-2000)}\n${r.stderr.slice(-2000)}`);
    return r;
  };
  await write(`${P}/p.rs`, PROGRAM);
  assert.equal((await run(['chown', '-R', `${pia.uid}:${pia.gid}`, P], { cwd: '/' })).status, 0);
  await sh('mkdir sub && echo x > ro && echo x > rw && chmod 444 ro && ln -s ro link');
  const program = async (file) => WebAssembly.compile(await readBytes(`${P}/${file}`));
  const modules = async (file) => [...new Set(WebAssembly.Module.imports(await program(file)).map((i) => i.module))].sort();

  const plain = await sh('rustc p.rs -o plain.wasm && ./plain.wasm');
  assert.equal(plain.stdout, PLAIN, 'a normal program: what upstream says');
  assert.deepEqual(await modules('plain.wasm'), ['wasi_snapshot_preview1'], 'a normal program imports only WASI');
  assert.deepEqual(WebAssembly.Module.exports(await program('plain.wasm')).map((e) => e.name).sort(), ['__main_void', '_start', 'memory'], 'and exports what it did before');

  const linked = await sh('rustc p.rs -o linked.wasm -C link-arg="$(rustc --print sysroot)/lib/rustlib/wasm32-wasip1/lib/self-contained/slicc-process.o" && ./linked.wasm');
  assert.equal(linked.stdout, WANT, linked.stderr.slice(-2000));
  assert.deepEqual(await modules('linked.wasm'), ['slicc_fs', 'wasi_snapshot_preview1', 'wasix_32v1'], 'the same program with slicc-process.o');
  console.log(`process: ${WANT.trim().split('\n').length} rows with slicc-process.o: output, status, environment, folders, pipes, kill, permission bits; without it the program is as from upstream`);
}
