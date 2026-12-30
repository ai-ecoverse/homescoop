const BIG = 3_000_000;

export const ROWS = {
  'backticks, 3 MB': ['o = `head -c 3000000 /dev/zero`; p o.bytesize, $?.exitstatus', `${BIG}\n0\n`],
  'backticks through a shell, 3 MB': ['o = `head -c 3000000 /dev/zero && echo end`; p o.bytesize, $?.exitstatus', `${BIG + 4}\n0\n`],
  'IO.popen, 3 MB': ['IO.popen(["head", "-c", "3000000", "/dev/zero"]) { |io| sleep 0.3; p io.read.bytesize }; p $?.exitstatus', `${BIG}\n0\n`],
  'IO.popen with err: [:child, :out], 3 MB': ['IO.popen(["sh", "-c", "head -c 3000000 /dev/zero >&2; echo out", err: [:child, :out]]) { |io| p io.read.bytesize }; p $?.exitstatus', `${BIG + 4}\n0\n`],
  'IO.popen r+, written to later': ['IO.popen("cat", "r+") { |io| sleep 0.3; io.write "z"; io.close_write; p io.read }; p $?.exitstatus', '"z"\n0\n'],
  'IO.popen w, written to later': ['IO.popen("cat", "w") { |io| sleep 0.3; io.write "z\\n" }; p $?.exitstatus', 'z\n0\n'],
  'capture2e, 3 MB': ['o, s = Open3.capture2e("head", "-c", "3000000", "/dev/zero"); p o.bytesize, s.exitstatus', `${BIG}\n0\n`],
  'capture3, 3 MB on stdout and on stderr at once': ['o, e, s = Open3.capture3("head -c 3000000 /dev/zero & head -c 3000000 /dev/zero >&2; wait"); p o.bytesize, e.bytesize, s.exitstatus', `${BIG}\n${BIG}\n0\n`],
  'capture3, a short stdin_data, ten times': ['p 10.times.map { o, e, s = Open3.capture3("cat", stdin_data: "in"); [o, e, s.exitstatus] }.uniq', '[["in", "", 0]]\n'],
  'capture2, a short stdin_data': ['o, s = Open3.capture2("wc", "-c", stdin_data: "in"); p o.strip, s.exitstatus', '"2"\n0\n'],
  'capture3, 3 MB of stdin_data': ['o, e, s = Open3.capture3("cat", stdin_data: "x" * 3000000); p o == "x" * 3000000, e, s.exitstatus', 'true\n""\n0\n'],
  'spawn with in:': ['r, w = IO.pipe; pid = spawn("cat", in: r); r.close; sleep 0.3; w.write "q\\n"; w.close; Process.wait pid; p $?.exitstatus', 'q\n0\n'],
  'spawn with out:, 3 MB': ['r, w = IO.pipe; pid = spawn("head", "-c", "3000000", "/dev/zero", out: w); w.close; sleep 0.3; p r.read.bytesize; Process.wait pid; p $?.exitstatus', `${BIG}\n0\n`],
  'spawn with err:, 3 MB': ['r, w = IO.pipe; pid = spawn("head -c 3000000 /dev/zero >&2", err: w); w.close; sleep 0.3; p r.read.bytesize; Process.wait pid; p $?.exitstatus', `${BIG}\n0\n`],
  'spawn with [:out, :err] and [:child, :out], 3 MB each': ['[{ [:out, :err] => :w }, { out: :w, err: [:child, :out] }].each { |how| r, w = IO.pipe; pid = spawn("head -c 3000000 /dev/zero >&2; echo out", how.transform_values { |v| v == :w ? w : v }); w.close; sleep 0.3; p r.read.bytesize; Process.wait pid; p $?.exitstatus }', `${BIG + 4}\n0\n`.repeat(2)],
  'spawn with a descriptor that becomes stdin on the way': ['r, w = IO.pipe; pid = spawn("cat <&5", 5 => r, in: [:child, 5]); r.close; sleep 0.3; w.write "q\\n"; w.close; Process.wait pid; p $?.exitstatus', 'q\n0\n'],
  'a child that inherits stdin and stdout': ['r, w = IO.pipe; o, i = IO.pipe; saved = [$stdin.dup, $stdout.dup]; $stdin.reopen(r); $stdout.reopen(i); [$stdin, $stdout].each { |io| io.nonblock = true }; i.close; r.close; pid = spawn("cat; head -c 3000000 /dev/zero"); $stdin.reopen(saved[0]); $stdout.reopen(saved[1]); sleep 0.3; w.write "q"; w.close; p o.read.bytesize; Process.wait pid; p $?.exitstatus', `${BIG + 1}\n0\n`],
  "system with this process's own pipe": ['r, w = IO.pipe; t = Thread.new { sleep 0.3; r.read.bytesize }; p system("head", "-c", "3000000", "/dev/zero", out: w); w.close; p t.value', `true\n${BIG}\n`],
  'the ends that Ruby keeps': ['r, w = IO.pipe; r2, w2 = IO.pipe; was = [w, r2].map(&:nonblock?); pid = spawn("cat", in: r, out: w2); [r, w2].each(&:close); now = [w, r2].map(&:nonblock?); w.close; Process.wait pid; p now == was, now.uniq.size', 'true\n1\n'],
};

export default async function ({ run, assert }) {
  const wrong = [];
  for (const [name, [code, want]] of Object.entries(ROWS)) {
    const r = await run(['ruby', '-ropen3', '-rio/nonblock', '-e', code], { cwd: '/tmp' });
    if (r.status !== 0 || r.stdout !== want || r.stderr !== '') wrong.push(`${name}: rc=${r.status} ${JSON.stringify(r.stdout.slice(0, 200))} ${r.stderr.slice(0, 200)}`);
  }
  console.log(`pipes: ${Object.keys(ROWS).length - wrong.length} of ${Object.keys(ROWS).length} rows right\n${wrong.join('\n')}`);
  assert.deepEqual(wrong, [], `pipes to and from child programs:\n${wrong.join('\n')}`);
}
