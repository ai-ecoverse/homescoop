export default async function (ctx) {
  const { run, write, assert } = ctx;
  const D = '/ftlcnames/sub';
  await ctx.addUser({ name: 'ftlcuser' });
  const source = (n) => `int main(void) { return ${n}; }\n`;
  await write('/ftlcn.c', source(7));
  await write(`${D}/ftlcn.c`, source(9));
  await write(`${D}/tmp/ftlcn.c`, source(11));
  await write('/tmp/ftlcn.c', source(13));
  // Prints its working directory and the first line of each file named.
  await write(`${D}/head.c`, `#include <stdio.h>
#include <unistd.h>
int main(int c, char **v) {
  char b[4096];
  puts(getcwd(b, sizeof b) ? b : "?");
  for (int i = 1; i < c; i++) {
    FILE *f = fopen(v[i], "r");
    fputs(f && fgets(b, sizeof b, f) ? b : "none\\n", stdout);
  }
}
`);
  const wrong = [];
  let checked = 0;
  const expect = (what, ok, r) => {
    checked++;
    if (!ok) wrong.push(`${what}: rc ${r.status} ${JSON.stringify((r.stdout + r.stderr).slice(0, 200))}`);
  };
  for (const user of [undefined, 'ftlcuser']) {
    const who = user ?? 'root';
    const O = `/tmp/ftlc-${who}`;
    const sh = (script) => run(['bash', '-c', script], { cwd: D, ...(user && { user }) });
    const made = await sh(`mkdir -p ${O} && ftlc head.c -o ${O}/head`);
    assert.equal(made.status, 0, `${who}: head.c: ${made.stderr}`);
    for (const PWD of [D, '/tmp', '/', '/nonexistent', '']) {
      for (const [name, n] of [['ftlcn.c', 9], ['./ftlcn.c', 9], ['tmp/ftlcn.c', 11], ['/ftlcn.c', 7], ['/tmp/ftlcn.c', 13], ['../../ftlcn.c', 7]]) {
        const r = await sh(`PWD='${PWD}' ftlc ${name} -o ${O}/n && ${O}/n`);
        expect(`${who}, PWD=${PWD}: ftlc ${name}, want ${n}`, r.status === n, r);
      }
      const r = await sh(`PWD='${PWD}' ${O}/head ftlcn.c /ftlcn.c tmp/ftlcn.c /head.c`);
      expect(`${who}, PWD=${PWD}: a compiled program`, r.stdout === `${D}\n${source(9)}${source(7)}${source(11)}none\n`, r);
    }
  }

  const root = await run(['bash', '-c', 'ftlc ftlcn.c -o /ftlcout && test ! -e ftlcout && /ftlcout'], { cwd: D });
  expect('root: -o /ftlcout is in /, not here', root.status === 9, root);
  const denied = await run(['bash', '-c', 'ftlc ftlcn.c -o /ftlcdenied'], { cwd: D, user: 'ftlcuser' });
  expect('ftlcuser: -o /ftlcdenied is refused', denied.status === 1 && /Permission denied/.test(denied.stderr), denied);

  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${checked} rows: /name is the root's and name the working directory's, whatever PWD says`);
}
