import { verdict, waits } from '../../../scripts/wasm-waits.mjs';

const WASM = 'node_modules/@ai-ecoverse/wasi-rustc/bin/rustc.wasm';
const PROGRAM = `use std::sync::{Condvar, Mutex, Once, RwLock, mpsc};
use std::time::Duration;

fn main() {
    let (m, c, o, l) = (Mutex::new(1), Condvar::new(), Once::new(), RwLock::new(2));
    let (_g, r) = c.wait_timeout(m.lock().unwrap(), Duration::from_millis(1)).unwrap();
    o.call_once(|| println!("once {}", *l.read().unwrap()));
    let (_tx, rx) = mpsc::channel::<()>();
    std::thread::park_timeout(Duration::from_millis(1));
    println!("{} {}", r.timed_out(), rx.recv_timeout(Duration::from_millis(1)).is_err());
}
`;

export default async function (ctx) {
  const { run, write, readBytes, assert } = ctx;
  const { ok, line } = verdict('bin/rustc.wasm', waits(await readBytes(WASM)));
  assert.ok(ok, line);

  await write('home/sleep/p.rs', PROGRAM);
  const r = await run(['bash', '-c', 'rustc -O p.rs -o p.wasm && ./p.wasm'], { cwd: '/home/sleep' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'once 2\ntrue true\n', r.stderr);
  const imports = WebAssembly.Module.imports(await WebAssembly.compile(await readBytes('/home/sleep/p.wasm')));
  assert.deepEqual([...new Set(imports.map((i) => i.module))], ['wasi_snapshot_preview1'], 'a compiled program with locks and timeouts imports only WASI');
  console.log(`sleep: ${line}; a compiled program with locks and timeouts imports only wasi_snapshot_preview1`);
}
