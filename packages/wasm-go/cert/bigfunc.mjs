export default async function bigfunc(ctx) {
  const { assert, write } = ctx;
  await ctx.addUser({ name: 'otto' });
  const home = '/home/otto';
  const dir = `${home}/big`;
  const body = Array.from({ length: 1000 }, (_, i) => `\tsink = append(sink, "k${i}")\n`).join('');
  await write(`${dir}/go.mod`, 'module example.com/big\n\ngo 1.27\n');
  await write(`${dir}/main.go`, `package main\n\nimport "fmt"\n\nvar sink []string\n\nfunc big() {\n${body}}\n\nfunc main() {\n\tbig()\n\tfmt.Println(len(sink), sink[999])\n}\n`);
  const r = await ctx.run(['go', 'run', '.'], { cwd: dir, user: 'otto', env: { HOME: home, GOFLAGS: '', GOPROXY: 'off' } });
  const out = `rc=${r.status}\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(0, 2000)}`;
  assert.doesNotMatch(r.stderr, /memory access out of bounds|wasm trap/, `compile hashes a nil Aux in a map past one table (Go issue 83042): ${out}`);
  assert.equal(r.status, 0, out);
  assert.equal(r.stdout, '1000 k999\n', out);
  console.log('bigfunc: compile builds a function with 1000 distinct string constants (ssa cse map past one table, nil interface keys) and the program prints 1000 k999');
}
