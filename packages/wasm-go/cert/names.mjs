const TOOLS = '/node_modules/@ai-ecoverse/wasm-go/goroot/pkg/tool/wasip1_wasm';

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const { uid, gid } = await ctx.addUser({ name: 'gotool' });
  const wrong = [];
  let checked = 0;
  for (const user of [undefined, 'gotool']) {
    const id = user ?? 'root';
    const W = `/gotool-${id}`;
    for (const [dir, where] of [[W, 'outer'], [`${W}/sub`, 'inner']]) {
      await write(`${dir}/go.mod`, `module example.com/${where}\n\ngo 1.27\n`);
      await write(`${dir}/main.go`, `package main\n\nimport (\n\t_ "embed"\n\t"os"\n)\n\n//go:embed f\nvar f string\n\nfunc main() {\n\tb, err := os.ReadFile("f")\n\tprintln("${where}", f, string(b), err == nil)\n}\n`);
      await write(`${dir}/f`, where);
      await write(`${dir}/p/bad.go`, `package p\n\nvar X int = "${where}"\n`);
      await write(`${dir}/p/bad.s`, `\tBAD_${where}\n`);
      await write(`${dir}/p/ok.go`, 'package p\n');
    }
    await write('/tmp/gotool.go', 'package tmp\n');
    const own = await run(['bash', '-c', `chown -R ${uid}:${gid} ${W} && mkdir -p /home/gotool`], { cwd: '/' });
    if (user) assert.equal(own.status, 0, own.stderr);
    const env = { HOME: user ? '/home/gotool' : '/root', GOFLAGS: '', GOPROXY: 'off' };
    const rows = [
      ['go run', 'env -C sub go run .', /^inner inner inner true$/],
      ['go build -o', 'env -C sub go build -o made . ; ls made sub/made 2>/dev/null', /^sub\/made$/],
      ['go env GOMOD', 'env -C sub go env GOMOD', new RegExp(`^${W}/sub/go\\.mod$`)],
      ['go build -C', 'go build -C sub -o made2 . ; ls made2 sub/made2 2>/dev/null', /^sub\/made2$/],
      ['compile reads', `env -C sub ${TOOLS}/compile -p p -o bad.o p/bad.go`, /cannot use "inner"/],
      ['compile writes', `env -C sub ${TOOLS}/compile -p p -o ok.o p/ok.go; ls ok.o sub/ok.o 2>/dev/null`, /^sub\/ok\.o$/],
      ['asm reads', `env -C sub ${TOOLS}/asm -p p -o s.o p/bad.s`, /BAD_inner/],
      ['compile reads a name in / that starts like a folder', `${TOOLS}/compile -p p -o /dev/null /tmpgotool.go`, /open \/tmpgotool\.go: no such file or directory/i],
      ['compile writes a name in / that starts like a folder', `${TOOLS}/compile -p p -o /tmpgo-${id}.o p/ok.go; ls /tmpgo-${id}.o /tmp/go-${id}.o 2>/dev/null`, user ? /\/tmpgo-gotool\.o: permission denied$/i : /^\/tmpgo-root\.o$/],
    ];
    for (const [what, script, want] of rows) {
      checked++;
      const r = await run(['bash', '-c', script], { cwd: W, env, ...(user && { user }) });
      const got = `${r.stdout}${r.stderr}`.trim();
      if (!want.test(got) || got.includes(`/tmp/go-${id}.o`)) wrong.push(`${id}: ${what}: ${JSON.stringify(got.slice(0, 300))}, want ${want}`);
    }
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  console.log(`names: ${checked} rows: go, compile and asm read and write /name in / and name in the folder they run in, as root and as a user`);
}
