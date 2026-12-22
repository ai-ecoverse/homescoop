const lines = (...l) => `${l.join('\n')}\n`;

const OLD = lines('one', 'two');
const NEW = lines('one', 'TWO');
const DIFF = lines('--- f', '+++ f', '@@ -1,2 +1,2 @@', ' one', '-two', '+TWO');
const SAYS = 'patching file - (read from f)\n';

const LONG = 30000;
const long = Array.from({ length: LONG }, (_, i) => `line ${i + 1}`);
const LONG_NEW = lines(...long.slice(0, -1), 'the last line');
const LONG_DIFF = lines('--- long', '+++ long', `@@ -${LONG - 1},2 +${LONG - 1},2 @@`, ` line ${LONG - 1}`, `-line ${LONG}`, '+the last line');

async function rows({ run, pty, assert }, { who, user, cwd }) {
  const sh = (script, stdin) => run(['bash', '-c', script], { cwd, user, ...(stdin !== undefined && { stdin }) });
  const put = async (name, text) => {
    const r = await sh(`cat > ${name}`, text);
    assert.equal(r.status, 0, `${who}: ${name}: ${r.stderr}`);
  };
  const exp = async (script, stdout, stderr = SAYS) => {
    const r = await sh(script);
    const what = `${who}: ${script}`;
    assert.equal(r.status, 0, `${what}: rc ${r.status}, stdout ${JSON.stringify(r.stdout.slice(0, 200))}, stderr ${JSON.stringify(r.stderr.slice(0, 200))}`);
    assert.ok(r.stdout === stdout, `${what}: stdout has ${r.stdout.length} characters, want ${stdout.length}: ${JSON.stringify(r.stdout.slice(0, 200))}`);
    assert.equal(r.stderr, stderr, `${what}: stderr`);
  };
  await put('f', OLD);
  await put('d', DIFF);
  await put('long', lines(...long));
  await put('long.d', LONG_DIFF);

  await exp('set -o pipefail; patch -o - f d | cat', NEW);
  await exp('set -o pipefail; patch -o - long long.d | cat', LONG_NEW, SAYS.replace('from f', 'from long'));
  await exp('mkfifo p && { cat p & patch -o - f d > p; s=$?; wait; rm p; exit $s; }', NEW);
  await exp('patch -o - f d > out && cat out', NEW);
  await exp('echo before > log && patch -o - f d >> log && cat log', `before\n${NEW}`);
  await exp('patch -o - long long.d > out && cat out', LONG_NEW, SAYS.replace('from f', 'from long'));

  const t = await pty(['patch', '-o', '-', 'f', 'd'], { cwd, user });
  assert.equal(t.status, 0, `${who}: patch -o - f d on a terminal: rc ${t.status}: ${JSON.stringify(t.out)}`);
  assert.equal(t.out, `${SAYS}${NEW}`.replaceAll('\n', '\r\n'), `${who}: patch -o - f d on a terminal`);

  await exp('cat f && ls', `${OLD}d\nf\nlog\nlong\nlong.d\nout\n`, '');
}

export default async function stdout(ctx) {
  const { run, addUser, assert } = ctx;
  await addUser({ name: 'cone' });
  for (const { user, cwd } of [{ cwd: '/root/stdout' }, { user: 'cone', cwd: '/home/cone/stdout' }]) {
    const who = user ?? 'root';
    const made = await run(['bash', '-c', 'mkdir -p "$0" && id -un', cwd], { cwd: '/', user });
    assert.equal(made.stdout, `${who}\n`, `${who}: ${cwd}: ${made.stderr}`);
    await rows(ctx, { who, user, cwd });
  }
}
