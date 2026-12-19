const MAIN = `package main

import (
	"errors"
	"fmt"
	"os"
	"strconv"
)

func main() {
	switch os.Args[1] {
	case "any":
		m := map[any]int{}
		for i := 0; i < 2000; i++ {
			m[i] = i
		}
		m[nil] = -1
		v, ok := m[nil]
		delete(m, nil)
		_, still := m[nil]
		fmt.Println("any", len(m), v, ok, still)
	case "error":
		m := map[error]int{}
		for i := 0; i < 2000; i++ {
			m[errors.New(strconv.Itoa(i))] = i
		}
		m[nil] = -2
		v, ok := m[nil]
		delete(m, nil)
		_, still := m[nil]
		fmt.Println("error", len(m), v, ok, still)
	}
}
`;

export default async function nilkey(ctx) {
  const { assert, write } = ctx;
  await ctx.addUser({ name: 'nilly' });
  const home = '/home/nilly';
  const dir = `${home}/nilkey`;
  const env = { HOME: home, GOFLAGS: '', GOPROXY: 'off' };
  const out = (r) => `rc=${r.status}\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(0, 2000)}`;
  await write(`${dir}/go.mod`, 'module example.com/nilkey\n\ngo 1.27\n');
  await write(`${dir}/main.go`, MAIN);
  const b = await ctx.run(['go', 'build', '-o', 'nilkey', '.'], { cwd: dir, user: 'nilly', env });
  assert.equal(b.status, 0, `go build with wasm-go against this std: ${out(b)}`);
  for (const [kind, want] of [['any', 'any 2000 -1 true false\n'], ['error', 'error 2000 -2 true false\n']]) {
    const r = await ctx.run([`${dir}/nilkey`, kind], { cwd: dir, user: 'nilly', env });
    assert.doesNotMatch(`${r.stdout}${r.stderr}`, /memory access out of bounds|wasm trap/, `a nil ${kind} key in a map past one table hashes inside the directory (Go issue 83042): ${out(r)}`);
    assert.equal(r.status, 0, out(r));
    assert.equal(r.stdout, want, out(r));
  }
  console.log('nilkey: a program go build links against this std stores, finds and deletes a nil any and a nil error key in maps of 2000 keys and exits 0');
}
