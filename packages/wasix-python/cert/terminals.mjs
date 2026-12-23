const TERMINALS = ['xterm-256color', 'xterm', 'screen-256color', 'screen', 'tmux-256color', 'vt100', 'linux', 'dumb'];

const INPUT = String.raw`
import readline
readline.parse_and_bind("set enable-bracketed-paste off")
first = input("first> ")
second = input("second> ")
print("got", repr(first), repr(second), flush=True)
`;

const ENTRIES = String.raw`
import ctypes, json, os, sys
libc = ctypes.CDLL(None)
libc.tgetstr.restype = ctypes.c_char_p
text = lambda name: (libc.tgetstr(name, None) or b"").decode()
buf = ctypes.create_string_buffer(65536)
out = {}
for term in sys.argv[1:]:
    out[term] = [libc.tgetent(buf, term.encode()), libc.tgetnum(b"co"), text(b"cm") != "", text(b"ku") != ""]
def entry(insert_line):
    name = "cert-%d" % len(insert_line)
    os.environ["TERMCAP"] = name + "|made for the cert:am:co#97:ko=al,:cm=\\E[%i%d;%dH:al=" + insert_line + ":"
    os.environ["TERM"] = name
    return [libc.tgetent(buf, name.encode()), libc.tgetnum(b"co"), len(text(b"al")), len(text(b"kA"))]
out["termcap"] = [entry("i" * n) for n in (3, 1500, 4000, 6000, 40000)]
out["padding"] = entry("i" * 1500 + "$<5>")
print(json.dumps(out))
`;

export default async function (ctx) {
  const { run, pty, write, assert } = ctx;
  await write('/tmp/terminal_input.py', INPUT);
  await write('/tmp/terminal_entries.py', ENTRIES);
  for (const term of TERMINALS.filter((t) => t !== 'dumb')) {
    const up = term === 'linux' ? '\x1b[A' : '\x1bOA';
    const t = await pty(['python3', '/tmp/terminal_input.py'], {
      cwd: '/tmp',
      env: { TERM: term },
      steps: [{ expect: 'first> ' }, { write: 'helo\x1b[Dl\r' }, { expect: 'second> ' }, { write: `${up}\x01>\r` }, { expect: 'got [^\\n]*\\n' }],
      timeoutMs: 15000,
    });
    assert.ok(!t.failedStep, `${term}: stuck at ${JSON.stringify(t.failedStep)}:\n${JSON.stringify(t.out)}`);
    assert.match(t.out, /got 'hello' '>hello'/, `${term}: the left arrow, the up arrow and ^A edit the line: ${JSON.stringify(t.out)}`);
  }
  const r = await run(['python3', '/tmp/terminal_entries.py', ...TERMINALS], { cwd: '/tmp' });
  assert.equal(r.status, 0, `rc=${r.status}\n${r.stdout}\n${r.stderr}`);
  const got = JSON.parse(r.stdout.trim().split('\n').pop());
  for (const term of TERMINALS) assert.deepEqual(got[term], [1, 80, term !== 'dumb', term !== 'dumb'], `${term} is compiled in: found, columns, cursor motion, up arrow`);
  assert.deepEqual(got.termcap.map((x) => x.slice(0, 2)), Array(5).fill([1, 97]), `an entry from $TERMCAP, with strings of up to 40000 characters: ${r.stdout}`);
  assert.deepEqual(got.termcap.map((x) => x.slice(2)), [[3, 3], [1500, 1500], [4000, 0], [0, 0], [0, 0]], `ko=al makes the insert-line key from al; ncurses drops what doesn't fit its 4096 bytes: ${r.stdout}`);
  assert.deepEqual(got.padding, [1, 97, 1504, 1500], `the key has no padding: ${r.stdout}`);
  console.log(`terminals: GNU Readline edits a line and recalls the one before on ${TERMINALS.length - 1} compiled-in terminals, and tgetent finds all ${TERMINALS.length} and an entry from $TERMCAP, with strings of 3 to 40000 characters`);
}
