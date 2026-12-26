const CLOSED = [
  ['tac -', 1],
  ['tac', 1],
  ['sort -R -', 2],
  ['shuf', 1],
  ['cat -', 1],
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const sh = (script) => run(['bash', '-c', script], { cwd: '/tmp' });
  const { stdout: probe } = await sh('cat - <&- 2> /dev/null; echo $?');
  const closed = probe !== '0\n';
  for (const [command, status] of CLOSED) {
    const r = await sh(`timeout -s KILL 5 bash -c 'exec ${command} <&-'`);
    assert.equal(r.status, closed ? status : 0, `${command} with stdin closed: ${r.stdout.slice(0, 200)}${r.stderr.slice(0, 200)}`);
    if (closed) assert.match(r.stderr, /Bad file descriptor/, `${command} says why`);
    assert.equal(r.stdout, '', command);
  }
  let r = await sh('all=$(seq 200); a=$(seq 200 | sort -R); b=$(seq 200 | sort -R); c=$(seq 200 | shuf); for x in "$a" "$b" "$c"; do [ "$(sort -n <<< "$x")" = "$all" ] || echo lost; done; [ "$a" = "$b" ] && echo same; true');
  assert.deepEqual([r.stdout, r.stderr, r.status], ['', '', 0], 'sort -R and shuf keep every line, and the order changes');
  r = await sh('a=$(mktemp) && b=$(mktemp -d) && [ "$a" != "$b" ] && [ -f "$a" ] && [ -d "$b" ] && rm -r "$a" "$b" && printf "a\\nb\\n" | tac');
  assert.deepEqual([r.stdout, r.stderr, r.status], ['b\na\n', '', 0], 'mktemp and tac from a pipe');
  console.log(`closed stdin: ${CLOSED.length} commands end ${closed ? 'with an error' : 'as with an empty stdin, which this kernel gives them'}; random order and temporary files work`);
}
