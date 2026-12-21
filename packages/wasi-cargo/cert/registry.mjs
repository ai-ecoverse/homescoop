import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const REGISTRY = 'https://registry.cert.test';
const MTIME = 1767225600;

function crate(name, version, files) {
  const blocks = [];
  for (const [path, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const h = Buffer.alloc(512);
    h.write(`${name}-${version}/${path}`, 0);
    h.write('0000644\0', 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
    h.write(`${MTIME.toString(8).padStart(11, '0')}\0`, 136);
    h.write('        ', 148);
    h.write('0', 156);
    h.write('ustar\0', 257);
    h.write('00', 263);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

const manifest = (name) => `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n`;
const TINYADD_LIB = 'pub fn add(a: u32, b: u32) -> u32 {\n    a + b\n}\n';
const TINYADD = crate('tinyadd', '0.1.0', { 'Cargo.toml': manifest('tinyadd'), 'src/lib.rs': TINYADD_LIB });
const BADSUM = crate('badsum', '0.1.0', { 'Cargo.toml': manifest('badsum'), 'src/lib.rs': 'pub fn bad() -> u32 {\n    1\n}\n' });
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const TINYADD_SUM = sha256(TINYADD);
const BADSUM_INDEX = sha256(Buffer.from('not the badsum crate'));
const entry = (name, cksum) => `${JSON.stringify({ name, vers: '0.1.0', deps: [], cksum, features: {}, yanked: false })}\n`;

const FILES = {
  '/index/config.json': { type: 'application/json', text: JSON.stringify({ dl: `${REGISTRY}/dl`, api: REGISTRY }) },
  '/index/ti/ny/tinyadd': { type: 'text/plain', text: entry('tinyadd', TINYADD_SUM) },
  '/index/ba/ds/badsum': { type: 'text/plain', text: entry('badsum', BADSUM_INDEX) },
  '/dl/tinyadd/0.1.0/download': { type: 'application/gzip', b64: TINYADD.toString('base64') },
  '/dl/badsum/0.1.0/download': { type: 'application/gzip', b64: BADSUM.toString('base64') },
};

const REGISTRY_RESPONDER = new Function('req', `
  const files = ${JSON.stringify(FILES)};
  const f = files[new URL(req.url).pathname];
  if (!f) return { status: 404, headers: [['content-type', 'text/plain']], body: 'not found\\n' };
  const body = f.b64 ? Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0)) : f.text;
  return { status: 200, headers: [['content-type', f.type]], body };
`);

const DOWN_RESPONDER = new Function('req', `
  return { status: 503, headers: [['content-type', 'text/plain']], body: 'registry down\\n' };
`);

const CONFIG = [
  '[source.crates-io]',
  'replace-with = "certreg"',
  '',
  '[source.certreg]',
  `registry = "sparse+${REGISTRY}/index/"`,
  '',
].join('\n');

export default async function (ctx) {
  const { run, write, read, assert } = ctx;
  const carol = await ctx.addUser({ name: 'carol' });
  const H = '/home/carol';
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const sh = (s, cwd = H, env = {}) => run(['bash', '-c', s], { cwd, user: 'carol', env });
  const own = async () => {
    const r = await run(['chown', '-R', `${carol.uid}:${carol.gid}`, H], { cwd: '/home' });
    assert.equal(r.status, 0, `chown: ${out(r)}`);
  };
  await ctx.serve(REGISTRY_RESPONDER);

  let r = await sh('echo "$HOME"; [ -z "${CARGO_HOME:-}" ] && echo no-cargo-home');
  assert.equal(r.stdout, `${H}\nno-cargo-home\n`, `carol's HOME, and no CARGO_HOME: ${out(r)}`);
  await write(`${H}/.cargo/config.toml`, CONFIG);
  await own();

  r = await sh('cargo new --vcs git app');
  assert.equal(r.status, 0, `git2.patch: cargo new --vcs git: ${out(r)}`);
  assert.equal(await read(`${H}/app/.git/HEAD`), 'ref: refs/heads/master\n', 'git2.patch: libgit2 initialised the repository');
  assert.equal(await read(`${H}/app/.gitignore`), '/target\n', 'cargo new --vcs git writes .gitignore');
  r = await sh('test -d .git/objects && test -d .git/refs/heads && test -f .git/config && stat -c %U .git/HEAD', `${H}/app`);
  assert.equal(r.stdout, 'carol\n', `the repository is carol's: ${out(r)}`);

  r = await sh('cargo new --vcs none --lib answer');
  assert.equal(r.status, 0, `cargo new --lib answer: ${out(r)}`);
  await write(`${H}/answer/Cargo.toml`, `${manifest('answer')}\n[lib]\nproc-macro = true\n`);
  await write(`${H}/answer/src/lib.rs`, 'use proc_macro::TokenStream;\n\n#[proc_macro]\npub fn answer(_: TokenStream) -> TokenStream {\n    "42u32".parse().unwrap()\n}\n');
  await write(`${H}/app/Cargo.toml`, `${manifest('app')}\n[dependencies]\ntinyadd = "0.1"\nanswer = { path = "../answer" }\n`);
  await write(`${H}/app/src/main.rs`, 'fn main() {\n    println!("sum={} answer={}", tinyadd::add(40, 2), answer::answer!());\n}\n');
  await own();

  r = await sh('cargo run --release', `${H}/app`);
  assert.equal(r.status, 0, `cargo run --release against the sparse registry: ${out(r)}`);
  assert.match(r.stderr, /Updating `certreg` index/, out(r));
  assert.match(r.stderr, /Downloaded tinyadd v0\.1\.0/, `the crate came from the registry: ${out(r)}`);
  assert.match(r.stderr, /Compiling tinyadd v0\.1\.0/, out(r));
  assert.match(r.stderr, /Compiling answer v0\.1\.0 \(\/home\/carol\/answer\)/, `the proc-macro crate: ${out(r)}`);
  assert.equal(r.stdout, 'sum=42 answer=42\n', out(r));

  const lock = await read(`${H}/app/Cargo.lock`);
  assert.ok(lock.includes(`name = "tinyadd"\nversion = "0.1.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "${TINYADD_SUM}"\n`), `Cargo.lock holds the index cksum ${TINYADD_SUM}:\n${lock}`);

  r = await sh('for f in .cargo/registry/cache/*/tinyadd-0.1.0.crate; do sha256sum "$f"; stat -c %U "$f"; done; for d in .cargo/registry/src/*/tinyadd-0.1.0; do cat "$d/.cargo-ok"; echo; cat "$d/src/lib.rs"; done');
  assert.match(r.stdout, new RegExp(`^${TINYADD_SUM}  \\.cargo/registry/cache/registry\\.cert\\.test-[0-9a-f]{16}/tinyadd-0\\.1\\.0\\.crate\ncarol\n\\{"v":1\\}\n${esc(TINYADD_LIB)}$`), `home.patch: the crate is cached under $HOME/.cargo, and tar.patch: it is unpacked: ${out(r)}`);

  await ctx.serve(DOWN_RESPONDER);
  r = await sh('rm -rf target ~/.cargo/registry/src && cargo build --offline --release && ./target/wasm32-wasip1/release/app.wasm', `${H}/app`);
  assert.equal(r.status, 0, `--offline rebuild from the cache, with the registry down: ${out(r)}`);
  assert.doesNotMatch(r.stderr, /Downloaded|Updating/, out(r));
  assert.match(r.stderr, /Compiling tinyadd v0\.1\.0/, out(r));
  assert.equal(r.stdout, 'sum=42 answer=42\n', out(r));
  r = await sh('cat .cargo/registry/src/*/tinyadd-0.1.0/src/lib.rs');
  assert.equal(r.stdout, TINYADD_LIB, `tar.patch: unpacked again from the cached .crate: ${out(r)}`);

  await write(`${H}/app/Cargo.lock`, lock.replace(TINYADD_SUM, '0'.repeat(64)));
  await own();
  r = await sh('cargo build --offline --release', `${H}/app`);
  assert.equal(r.status, 101, `a Cargo.lock checksum that doesn't match is refused: ${out(r)}`);
  assert.match(r.stderr, /checksum for `tinyadd v0\.1\.0` changed between lock files/, out(r));
  await write(`${H}/app/Cargo.lock`, lock);
  await own();

  await ctx.serve(REGISTRY_RESPONDER);
  r = await sh('cargo new --vcs none bad && printf \'badsum = "0.1"\\n\' >> bad/Cargo.toml && cd bad && cargo build');
  assert.equal(r.status, 101, `badsum is refused: ${out(r)}`);
  assert.match(r.stderr, /failed to verify the checksum of `badsum v0\.1\.0/, out(r));
  r = await sh('ls -d .cargo/registry/cache/*/badsum* .cargo/registry/src/*/badsum* bad/target/*/debug/bad.wasm 2>/dev/null; echo end');
  assert.equal(r.stdout, 'end\n', `nothing of badsum is kept, and nothing was built: ${out(r)}`);

  await write(`${H}/ch/config.toml`, CONFIG);
  await own();
  r = await sh('cargo fetch && ls ~/ch/registry/cache/*/', `${H}/app`, { CARGO_HOME: `${H}/ch` });
  assert.equal(r.status, 0, `CARGO_HOME elsewhere: ${out(r)}`);
  assert.equal(r.stdout, 'tinyadd-0.1.0.crate\n', `the crate lands in CARGO_HOME: ${out(r)}`);

  r = await sh('mkdir ~/h2 && HOME=$HOME/h2 cargo fetch && ls ~/h2/.cargo/registry/cache/*/', `${H}/app`);
  assert.equal(r.status, 0, `home.patch: HOME=~/h2 with no CARGO_HOME: ${out(r)}`);
  assert.equal(r.stdout, 'tinyadd-0.1.0.crate\n', `cargo's home follows $HOME, not the user database: ${out(r)}`);
  console.log(`registry: tinyadd ${TINYADD.length} bytes sha256 ${TINYADD_SUM}, badsum refused, --offline from the cache`);
}
