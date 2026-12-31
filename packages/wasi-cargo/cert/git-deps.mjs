async function responder(req) {
  const m = new URL(req.url).pathname.match(/^\/dep\.git\/(.+)$/);
  const b64 = m && req.method === 'GET' ? await window.opfs.readBase64(`srv/cargo-dep.git/${m[1]}`) : null;
  if (b64 === null) return { status: 404, statusText: 'Not Found', headers: [['content-type', 'text/plain']], body: 'nope\n' };
  const raw = atob(b64);
  const body = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) body[i] = raw.charCodeAt(i);
  return { headers: [['content-type', 'application/octet-stream']], body };
}

export default async function (ctx) {
  const { run, write, assert, addUser, serve } = ctx;
  await serve(responder);
  const gina = await addUser({ name: 'gina' });
  const H = '/home/gina';
  const out = (r) => `rc=${r.status}\n--- stdout\n${r.stdout.slice(-1500)}\n--- stderr\n${r.stderr.slice(-2500)}`;
  const id = { GIT_AUTHOR_NAME: 'R', GIT_AUTHOR_EMAIL: 'r@cert.test', GIT_COMMITTER_NAME: 'R', GIT_COMMITTER_EMAIL: 'r@cert.test' };
  const root = async (cmd) => {
    const r = await run(['bash', '-c', cmd], { cwd: '/srv/cargo-dep', env: id });
    assert.equal(r.status, 0, `root: ${cmd}: ${out(r)}`);
  };
  const user = (cmd, env = {}) => run(['bash', '-c', cmd], { cwd: `${H}/app`, user: 'gina', env: { GIT_TERMINAL_PROMPT: '0', ...env } });
  const publish = 'git push -q --tags ../cargo-dep.git main && git -C ../cargo-dep.git update-server-info';
  const lib = (word) => write('srv/cargo-dep/src/lib.rs', `pub fn word() -> &'static str { "${word}" }\n`);
  const app = async (more = '', url = 'https://cert.test/dep.git') => {
    await write(`${H}/app/Cargo.toml`, `[package]\nname = "app"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\ndep = { git = "${url}"${more} }\n`);
    const r = await run(['chown', '-R', `${gina.uid}:${gina.gid}`, `${H}/app`], { cwd: '/' });
    assert.equal(r.status, 0, out(r));
  };
  const BUILD = 'cargo build && target/wasm32-wasip1/debug/app.wasm';

  await write('srv/cargo-dep/Cargo.toml', '[package]\nname = "dep"\nversion = "0.1.0"\nedition = "2021"\n');
  await lib('one');
  await root(`git init -q -b main . && git add Cargo.toml src/lib.rs && git commit -q -m one && git tag v1 && git init -q --bare -b main ../cargo-dep.git && ${publish}`);
  await write(`${H}/app/src/main.rs`, 'fn main() { println!("{}", dep::word()); }\n');
  await app();

  let r = await user(BUILD);
  assert.equal(r.status, 0, `a git dependency over https: ${out(r)}`);
  assert.equal(r.stdout, 'one\n', out(r));
  assert.match(r.stderr, /Updating git repository `https:\/\/cert\.test\/dep\.git`/, out(r));
  r = await user(BUILD);
  assert.equal(r.status, 0, out(r));
  assert.doesNotMatch(r.stderr, /Updating|Compiling/, `the second build fetches and builds nothing: ${out(r)}`);

  await lib('two');
  await root(`git commit -q -am two && ${publish}`);
  r = await user(`cargo update && ${BUILD}`);
  assert.equal(r.status, 0, `cargo update: ${out(r)}`);
  assert.equal(r.stdout, 'two\n', out(r));
  await app(', tag = "v1"');
  r = await user(BUILD);
  assert.equal(r.status, 0, `a tag: ${out(r)}`);
  assert.equal(r.stdout, 'one\n', out(r));
  r = await user(BUILD.replace('build', 'build --offline'));
  assert.equal(r.status, 0, `--offline from the cache: ${out(r)}`);
  assert.equal(r.stdout, 'one\n', out(r));
  r = await user('stat -c %U ~/.cargo/git/db/*');
  assert.equal(r.stdout, 'gina\n', out(r));

  await app('', 'https://cert.test/missing.git');
  r = await user('cargo build');
  assert.equal(r.status, 101, `a repository that isn't there: ${out(r)}`);
  assert.match(r.stderr, /`git fetch` failed for https:\/\/cert\.test\/missing\.git/, out(r));
  assert.doesNotMatch(r.stderr, /git-fetch-with-cli/, `no hint to a setting that only refuses here: ${out(r)}`);
  r = await user('cargo build', { CARGO_NET_GIT_FETCH_WITH_CLI: 'false' });
  assert.equal(r.status, 101, out(r));
  assert.match(r.stderr, /this needs the `git` command\n\s*help: install it with `npm install -g @ai-ecoverse\/wasm-git`/, `without git: ${out(r)}`);
  console.log('git-deps: a dependency from an https git repository builds, updates to a new commit, builds from a tag and offline; without git cargo says what to install');
}
