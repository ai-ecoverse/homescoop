const LIBS = Array.from({ length: 29 }, (_, i) => `m${String(i + 1).padStart(2, '0')}`);
const SUM = LIBS.reduce((s, _, i) => s + (i + 1) * (i + 1), 0);
const HEAP_KIB = 64 * 1024;
const ROUNDS = 2;
const LOG_LINES = 40 * 32768;
const LOG_BYTES = LOG_LINES * 32 + 'cargo:rerun-if-changed=build.rs\n'.length;

function buildScript(i) {
  const gen = `    let out = std::env::var("OUT_DIR").unwrap();\n    std::fs::write(format!("{out}/n.rs"), "pub const N: u64 = ${(i + 1) * (i + 1)};\\n").unwrap();\n`;
  if (i > 0) return `fn main() {\n${gen}    println!("cargo:rerun-if-changed=build.rs");\n}\n`;
  return `use std::fmt::Write as _;\n\nfn main() {\n${gen}    let mut log = String::with_capacity(${LOG_LINES} * 32);\n    for i in 0..${LOG_LINES} {\n        writeln!(log, "m01 build log line {i:012}").unwrap();\n    }\n    std::io::Write::write_all(&mut std::io::stdout().lock(), log.as_bytes()).unwrap();\n    println!("cargo:rerun-if-changed=build.rs");\n}\n`;
}

function workspace() {
  const files = {
    'Cargo.toml': `[workspace]\nmembers = ["app", ${LIBS.map((m) => `"${m}"`).join(', ')}]\nresolver = "2"\n`,
    'app/Cargo.toml': `[package]\nname = "app"\nversion = "0.1.0"\nedition = "2021"\nbuild = "build.rs"\n\n[dependencies]\n${LIBS.map((m) => `${m} = { path = "../${m}" }`).join('\n')}\n`,
    'app/build.rs': `fn main() {\n    println!("cargo:rerun-if-changed=build.rs");\n    println!("cargo:rustc-env=APP_MEMBERS=${LIBS.length + 1}");\n}\n`,
    'app/src/main.rs': `fn main() {\n    let sum = ${LIBS.map((m) => `${m}::N`).join(' + ')};\n    println!("members={} sum={}", env!("APP_MEMBERS"), sum);\n}\n`,
  };
  LIBS.forEach((m, i) => {
    files[`${m}/Cargo.toml`] = `[package]\nname = "${m}"\nversion = "0.1.0"\nedition = "2021"\nbuild = "build.rs"\n\n[dependencies]\n${LIBS.slice(0, i).map((d) => `${d} = { path = "../${d}" }`).join('\n')}\n`;
    files[`${m}/build.rs`] = buildScript(i);
    files[`${m}/src/lib.rs`] = 'include!(concat!(env!("OUT_DIR"), "/n.rs"));\n';
  });
  return files;
}

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const W = '/home/grow';
  const mib = (kib) => `${Math.round(kib / 1024)} MiB`;
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const sh = (s) => run(['bash', '-c', s], { cwd: W, env: { SLICC_WASM_BACKTRACE: '1' } });
  for (const [path, text] of Object.entries(workspace())) await write(`${W}/${path}`, text);

  const peaks = [];
  const growth = [];
  let traps = 0;
  for (let round = 1; round <= ROUNDS; round++) {
    const start = await sh(`rm -rf target build.rc build.pid; bash -c 'cargo build --offline >build.out 2>build.err & echo $! > build.pid; wait $!; echo $? > build.rc' </dev/null >/dev/null 2>&1 &`);
    assert.equal(start.status, 0, out(start));
    let rc;
    let peak = 0;
    const steps = [];
    const t0 = Date.now();
    for (let i = 0; i < 1200 && rc === undefined; i++) {
      await new Promise((res) => setTimeout(res, 1000));
      const p = await sh('[ -s build.rc ] && { read -r rc < build.rc; echo "done $rc"; exit 0; }; [ -s build.pid ] || exit 0; read -r pid < build.pid; while read -r k v u; do [ "$k" = VmSize: ] && echo "vm $v"; done < /proc/$pid/status 2>/dev/null; exit 0');
      const d = /done (\d+)/.exec(p.stdout);
      if (d) rc = Number(d[1]);
      const v = /vm (\d+)/.exec(p.stdout);
      if (v && Number(v[1]) > peak) {
        peak = Number(v[1]);
        steps.push(`${mib(peak)} at ${Math.round((Date.now() - t0) / 1000)} s`);
      }
    }
    peaks.push(peak);
    growth.push(steps.join(', ') || 'never read');
    console.log(`grow: round ${round}, ${Math.round((Date.now() - t0) / 1000)} s, cargo VmSize ${growth[round - 1]}`);
    const e = await sh('t=0; c=0; while IFS= read -r l; do case $l in *"wasm trap"*) t=$((t+1));; *Compiling*) c=$((c+1));; esac; done < build.err; echo "traps=$t compiling=$c"; for f in target/*/debug/build/m01/*/run/stdout; do [ -f "$f" ] && echo "log $(wc -c < "$f")"; done');
    traps += Number(/traps=(\d+)/.exec(e.stdout)?.[1] ?? 1);
    assert.equal(rc, 0, `round ${round}: cargo build of the 30-member workspace: rc=${rc} ${(await sh('tail -c 1500 build.err')).stdout}`);
    assert.match(e.stdout, /compiling=30$/m, `round ${round}: a clean build compiles all 30 members: ${e.stdout}`);
    assert.match(e.stdout, new RegExp(`^log ${LOG_BYTES}$`, 'm'), `round ${round}: cargo saves all ${LOG_BYTES} bytes of m01's build script stdout as its output: ${e.stdout}`);
  }
  const r = await sh('./target/wasm32-wasip1/debug/app.wasm');
  assert.equal(r.stdout, `members=30 sum=${SUM}\n`, out(r));
  console.log(`grow: ${peaks.length} clean cargo builds of a 30-member workspace with a build.rs each, m01's printing ${mib(LOG_BYTES / 1024)} to stdout: ${traps} traps, cargo VmSize peaks ${peaks.map(mib).join(', ')}`);
  assert.equal(traps, 0, 'no wasm trap in cargo');
  peaks.forEach((p, i) => assert.ok(p > HEAP_KIB, `round ${i + 1}: cargo's wasm memory grows past the 64 MiB initial heap, so the allocator refresh's grow path runs (VmSize ${growth[i]})`));
}
