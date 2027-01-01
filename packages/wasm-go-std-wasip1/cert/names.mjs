import { compiledNames } from '../../../scripts/browser-cert/compiled-names.mjs';

const PROGRAM = `package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"
)

func main() {
	for _, op := range os.Args[1:] {
		kind, path, _ := strings.Cut(op, ":")
		said := "ok"
		var err error
		switch kind {
		case "read":
			var b []byte
			b, err = os.ReadFile(path)
			said = strings.TrimSpace(string(b))
		case "write":
			err = os.WriteFile(path, []byte("new\\n"), 0o666)
		case "mkdir":
			err = os.Mkdir(path, 0o777)
		case "rename":
			from, to, _ := strings.Cut(path, ",")
			err = os.Rename(from, to)
		case "chdir":
			err = os.Chdir(path)
		case "cwd":
			said, err = os.Getwd()
		}
		switch {
		case errors.Is(err, fs.ErrNotExist):
			said = "NotFound"
		case errors.Is(err, fs.ErrPermission):
			said = "PermissionDenied"
		case err != nil:
			said = err.Error()
		}
		fmt.Printf("%s=%s\\n", op, said)
	}
}
`;

const D = '/cpnames/a/b';
const NO_ROOT = {
  names: ['b', 'open /cpn: Bad file number', D],
  starts: [['ok', '/tmp', 'tmp'], ['open /cpn: Bad file number', 'ok', '/tmp', 'tmp'], ['ok', 'ok', '/cpnames', 'top'], ['ok', `${D}/tmp`, 'btmp'], ['chdir /nothere: Bad file number', D, 'b'], ['ok', 'ok', 'new']],
};

async function folders(ctx) {
  const { run, write, assert } = ctx;
  const { uid, gid } = await ctx.addUser({ name: 'gonames' });
  const wrong = [];
  let checked = 0;
  for (const user of [undefined, 'gonames']) {
    const W = `/gonames-${user ?? 'root'}`;
    for (const [file, text] of Object.entries({ [`${W}/f`]: 'outer', [`${W}/sub/f`]: 'inner', [`${W}/sub/tmp/f`]: 'innertmp', '/tmp/gonx': 'tmp' })) await write(file, `${text}\n`);
    if (user) assert.equal((await run(['chown', '-R', `${uid}:${gid}`, W], { cwd: '/' })).status, 0);
    const go = '/cpbuild/go.wasm';
    await write(`/node_modules/goplain/package.json`, JSON.stringify({ name: 'goplain', version: '1.0.0', slicc: { abi: 'wasi', commands: { goplain: { wasm: 'p.wasm' } } } }));
    assert.equal((await run(['cp', go, '/node_modules/goplain/p.wasm'], { cwd: '/' })).status, 0);
    const rows = [
      ['/tmpgonx is not /tmp/gonx', `${go} read:/tmpgonx`, 'read:/tmpgonx=NotFound'],
      ['a new file in / whose name starts like a folder', `${go} write:/tmpgonew-${user}; ls -d /tmpgonew-${user} /tmp/gonew-${user} 2>/dev/null`, user ? `write:/tmpgonew-${user}=PermissionDenied` : `write:/tmpgonew-${user}=ok\n/tmpgonew-${user}`],
      ['env -C sub reads', `env -C sub ${go} read:f read:tmp/f read:../f cwd`, `read:f=inner\nread:tmp/f=innertmp\nread:../f=outer\ncwd=${W}/sub`],
      ['env -C sub writes', `env -C sub ${go} write:made; ls made sub/made 2>/dev/null`, 'write:made=ok\nsub/made'],
      ['a package command without preopenRoot, env -C sub reads', 'env -C sub goplain read:f read:tmp/f cwd', `read:f=inner\nread:tmp/f=innertmp\ncwd=${W}/sub`],
      ['a package command without preopenRoot, env -C sub writes', 'env -C sub goplain write:made2; ls made2 sub/made2 2>/dev/null', 'write:made2=ok\nsub/made2'],
      ['env -C / reads', `env -C / ${go} read:tmp/gonx cwd`, 'read:tmp/gonx=tmp\ncwd=/'],
      ...(user ? [] : [['sudo env -C sub reads', `sudo env -C sub ${go} read:f cwd`, `read:f=inner\ncwd=${W}/sub`]]),
    ];
    for (const [what, script, want] of rows) {
      checked++;
      const r = await run(['bash', '-c', script], { cwd: W, env: { HOME: '/root' }, ...(user && { user }) });
      const got = `${r.stdout}${r.stderr}`.trim();
      if (got !== want) wrong.push(`${user ?? 'root'}: ${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    }
  }
  return { checked, wrong };
}

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const build = async (cwd) => {
    await write(`${cwd}/go.mod`, 'module example.com/names\n\ngo 1.27\n');
    await write(`${cwd}/main.go`, PROGRAM);
    const built = await run(['go', 'build', '-o', 'go.wasm', '.'], { cwd, env: { HOME: '/root', GOFLAGS: '', GOPROXY: 'off' } });
    assert.equal(built.status, 0, `go build: ${built.stdout}${built.stderr}`);
  };
  const checked = await compiledNames(ctx, { build, programs: [{ wasm: 'go.wasm', label: 'a Go program' }], plain: NO_ROOT });
  const more = await folders(ctx);
  assert.equal(more.wrong.length, 0, `${more.wrong.length} of ${more.checked} rows wrong\n${more.wrong.join('\n')}`);
  console.log(`names: ${checked + more.checked} rows: a program that go build links against this std reads and writes /name in / and name in the folder it runs in, as root and as a user`);
}
