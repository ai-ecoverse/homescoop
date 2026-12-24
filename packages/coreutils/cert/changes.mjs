const ROWS = [
  { why: 'timeout -q says nothing about a command it cannot start', sh: 'timeout -q 1 no-such-command; echo "rc $?"', out: 'rc 127\n' },
  { why: 'timeout -q stops a command as before', sh: 'timeout -q 1 sleep 5; echo "rc $?"', out: 'rc 124\n' },
  { why: 'without -q it says why', sh: 'timeout 1 no-such-command 2>&1; echo "rc $?"', out: /^timeout: failed to run command .no-such-command.: No such file or directory\nrc 127\n$/ },
  { why: 'cp -i and mv -i exit 0 when the answer is no', sh: 'echo a > a; echo b > b; echo n | cp -i a b 2>/dev/null; echo "rc $?"; echo n | mv -i a b 2>/dev/null; echo "rc $?"; cat a b', out: 'rc 0\nrc 0\na\nb\n' },
  { why: 'env and printenv write values as they are into a pipe', sh: 'env -i "A=b c" env | head -n 1; env -i "A=b c" printenv | head -n 1; env -i "A=b c" env --quoting-style=shell | head -n 1', out: "A=b c\nA=b c\nA='b c'\n" },
  { why: 'coreutils PROGRAM runs that program', sh: 'coreutils echo hi; coreutils no-such-program 2>&1; echo "rc $?"', out: "hi\ncoreutils: unknown program 'no-such-program'\nrc 1\n" },
  { why: 'install and ginstall copy with a mode', sh: 'install -m 640 a c && ginstall -m 600 a d && stat -c "%a %n" c d', out: '640 c\n600 d\n' },
  { why: 'install names itself install', sh: 'install 2>&1 | head -n 1', out: 'install: missing file operand\n' },
  { why: 'chmod -R changes every file and leaves links alone', sh: 'mkdir -p t/u && : > t/f && ln -s f t/l && chmod -R 700 t && stat -c "%a %n" t t/f t/u', out: '700 t\n700 t/f\n700 t/u\n' },
];

export default async function (ctx) {
  const { run, assert } = ctx;
  const made = await run(['mkdir', '-p', '/tmp/cu-changes']);
  assert.equal(made.status, 0, made.stderr);
  for (const { why, sh, out } of ROWS) {
    const r = await run(['bash', '-c', sh], { cwd: '/tmp/cu-changes' });
    if (out instanceof RegExp) assert.match(r.stdout, out, why);
    else assert.equal(r.stdout, out, why);
    assert.equal(r.stderr, '', why);
  }
  console.log(`changes: ${ROWS.map((r) => r.why).join('; ')}`);
}
