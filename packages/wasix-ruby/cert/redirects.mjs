const pipes = (n) => `rs, ws = ${n}.times.map { IO.pipe }.transpose; a, b, c = ws; `;
const read = (command, how) => `pid = spawn(${JSON.stringify(command)}, ${how}); ws.each(&:close); Process.wait pid; p rs.map { |r| r.read.split.sort.join(" ") }, $?.exitstatus`;
const TWO = 'echo out; echo err >&2';

export const ROWS = {
  'out: :err, err: :out': [`${pipes(2)}saved = [$stdout.dup, $stderr.dup]; $stdout.reopen a; $stderr.reopen b; pid = spawn("${TWO}", out: :err, err: :out); $stdout.reopen saved[0]; $stderr.reopen saved[1]; ws.each(&:close); Process.wait pid; p rs.map(&:read), $?.exitstatus`, '["err\\n", "out\\n"]\n0\n'],
  'system, out: :err, err: :out': ['p system("echo out; echo err >&2", out: :err, err: :out)', 'err\ntrue\n', 'out\n'],
  'a chain: 1 to a, 2 to the old 1': [`${pipes(2)}saved = $stdout.dup; $stdout.reopen a; pid = spawn("${TWO}", 1 => b, 2 => 1); $stdout.reopen saved; ws.each(&:close); Process.wait pid; p rs.map(&:read), $?.exitstatus`, '["err\\n", "out\\n"]\n0\n'],
  'three descriptors in a circle': [`${pipes(3)}x, y, z = ws.map(&:fileno); ${read('echo x >&$X; echo y >&$Y; echo z >&$Z', 'x => y, y => z, z => x').replace('spawn(', 'spawn({ "X" => x.to_s, "Y" => y.to_s, "Z" => z.to_s }, ')}`, '["z", "x", "y"]\n0\n'],
  'two circles': [`${pipes(3)}saved = [$stdout.dup, $stderr.dup]; $stdout.reopen a; $stderr.reopen b; x, y = b.fileno, c.fileno; pid = spawn({ "X" => x.to_s, "Y" => y.to_s }, "${TWO}; echo x >&$X; echo y >&$Y", 1 => 2, 2 => 1, x => y, y => x); $stdout.reopen saved[0]; $stderr.reopen saved[1]; ws.each(&:close); Process.wait pid; p rs.map(&:read), $?.exitstatus`, '["err\\n", "out\\ny\\n", "x\\n"]\n0\n'],
  'a circle, and a copy of one of its descriptors': [`${pipes(2)}x, y = ws.map(&:fileno); pid = spawn({ "X" => x.to_s, "Y" => y.to_s }, "echo x >&$X; echo y >&$Y; echo out", x => y, y => x, 1 => x); ws.each(&:close); Process.wait pid; p rs.map(&:read), $?.exitstatus`, '["y\\nout\\n", "x\\n"]\n0\n'],
  'a circle, and descriptors just above it': [`${pipes(2)}x, y = ws.map(&:fileno); top = y + 1; pid = spawn({ "X" => x.to_s, "Y" => y.to_s, "T" => top.to_s }, "echo x >&$X; echo y >&$Y; echo t >&$T", x => y, y => x, top => y); ws.each(&:close); Process.wait pid; p rs.map(&:read), $?.exitstatus`, '["y\\n", "x\\nt\\n"]\n0\n'],
  'err: [:child, :out]': [`${pipes(1)}${read(TWO, 'out: a, err: [:child, :out]')}`, '["err out"]\n0\n'],
  'err: [:child, :out] with out: :err': [`${pipes(1)}saved = $stderr.dup; $stderr.reopen a; pid = spawn("${TWO}", out: :err, err: [:child, :out]); $stderr.reopen saved; ws.each(&:close); Process.wait pid; p rs.map(&:read), $?.exitstatus`, '["out\\nerr\\n"]\n0\n'],
  'a descriptor onto itself': [`${pipes(1)}x = a.fileno; pid = spawn({ "X" => x.to_s }, "echo x >&$X; echo out", x => x, 1 => x); a.close; Process.wait pid; p rs.map(&:read), $?.exitstatus`, '["x\\nout\\n"]\n0\n'],
  'a circle through a descriptor that is not open': ['p((spawn("true", 1 => 2, 2 => 77, 77 => 1) rescue $!.class))', 'Errno::EBADF\n'],
  'nothing stays open here': [`${pipes(2)}x, y = ws.map(&:fileno); free = -> { File.open("/etc/passwd", &:fileno) }; was = free.(); 20.times { Process.wait spawn("true", x => y, y => x) }; p free.() - was`, '0\n'],
};

export default async function ({ run, assert }) {
  const wrong = [];
  for (const [name, [code, want, err = '']] of Object.entries(ROWS)) {
    const r = await run(['ruby', '-e', code], { cwd: '/tmp' });
    if (r.status !== 0 || r.stdout !== want || r.stderr !== err) wrong.push(`${name}: rc=${r.status} ${JSON.stringify(r.stdout.slice(0, 200))} ${r.stderr.slice(0, 200)}`);
  }
  console.log(`redirects: ${Object.keys(ROWS).length - wrong.length} of ${Object.keys(ROWS).length} rows right\n${wrong.join('\n')}`);
  assert.deepEqual(wrong, [], `redirections of child programs:\n${wrong.join('\n')}`);
}
