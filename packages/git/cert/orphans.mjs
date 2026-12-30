const PKG = '/node_modules/@ai-ecoverse/wasm-git';

export default async function orphans(ctx) {
  const { run, assert, installed } = ctx;
  const commands = Object.values(installed[0].slicc.commands).map((c) => c.wasm);
  const ls = await run(['bash', '-c', `cd ${PKG} && for w in bin/*.wasm libexec/git-core/*.wasm; do [ -f "\${w%.wasm}" ] && echo "+$w" || echo "-$w"; done`], { cwd: '/tmp' });
  assert.equal(ls.status, 0, ls.stderr);
  const files = ls.stdout.split('\n').filter(Boolean);
  assert.ok(files.length >= 15, `every wasm of the package is listed: ${files.join(' ')}`);
  const alone = files.filter((f) => f[0] === '-' && !commands.includes(f.slice(1))).map((f) => f.slice(1));
  assert.deepEqual(alone, [], `a wasm that no program of the package loads: ${alone.join(' ')}`);
  console.log(`git orphans: each of the ${files.length} wasm files belongs to a program of the package`);
}
