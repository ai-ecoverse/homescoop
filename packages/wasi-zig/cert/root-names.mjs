const says = (text) => `#include <stdio.h>\nint main(void) { puts("${text}"); return 0; }\n`;
const zigSays = (text) => `const std = @import("std");\npub fn main() void {\n    std.debug.print("${text}\\n", .{});\n}\n`;

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const { uid, gid } = await ctx.addUser({ name: 'zname' });
  const root = async (script) => {
    const r = await run(['bash', '-c', script], { cwd: '/' });
    assert.equal(r.status, 0, `${script}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const tree = {
    'znx.c': says, 'znx.cpp': says, 'znx.zig': zigSays, 'znh.h': (text) => `#define ZNH "${text}"\n`, 'zninc/zny.h': (text) => `#define ZNY "${text}"\n`,
  };
  const plant = async (dir, text) => {
    for (const [name, make] of Object.entries(tree)) await write(`${dir}/${name}`, make(text));
  };
  await plant('', 'root');
  await plant('/tmp', 'tmp');
  await write('/znsecret.c', says('secret'));
  await root('chmod 600 /znsecret.c');

  const wrong = [];
  let checked = 0;
  const expect = (what, got, want) => {
    checked++;
    if (got !== want) wrong.push(`${what}: got ${got}, want ${want}`);
  };
  for (const user of [undefined, 'zname']) {
    const id = user ?? 'root';
    const W = user ? '/home/zname/znwork' : '/znwork';
    await plant(W, 'here');
    await plant(`${W}/tmp`, 'here/tmp');
    await plant(`${W}/sub`, 'here/sub');
    await write(`${W}/znsecret.c`, says('readable'));
    await write(`${W}/abs.c`, '#include "/znh.h"\n#include <stdio.h>\nint main(void) { puts(ZNH); return 0; }\n');
    await write(`${W}/rel.c`, '#include "tmp/znh.h"\n#include <stdio.h>\nint main(void) { puts(ZNH); return 0; }\n');
    await write(`${W}/inc.c`, '#include <zny.h>\n#include <stdio.h>\nint main(void) { puts(ZNY); return 0; }\n');
    await write(`${W}/lib.c`, 'const char *zn(void) { return "library"; }\n');
    await write(`${W}/use.c`, '#include <stdio.h>\nconst char *zn(void);\nint main(void) { puts(zn()); return 0; }\n');
    await root(`${user ? `chown -R ${uid}:${gid} ${W}; ` : ''}ln -s ${W} /znlink-${id}`);
    const sh = async (script, cwd = W) => {
      const r = await run(['bash', '-c', script], { cwd, env: { HOME: user ? `/home/${user}` : '/root' }, ...(user && { user }) });
      return { status: r.status, said: `${r.stdout}${r.stderr}`.trim() };
    };
    const places = ['', '/tmp', W, `${W}/tmp`, `${W}/sub`].map((dir) => `${dir}/zn-${id}.wasm`);
    const builds = async (command, out, lands, cwd = W) => {
      const r = await sh(`${command}${out}`, cwd);
      const found = await root(`for f in ${places.join(' ')}; do if [[ -e $f ]]; then echo $f; rm $f; fi; done`);
      const where = `${id} in ${cwd}: ${command}${out}`;
      if (lands) expect(where, r.status ? r.said.slice(0, 200) : found, lands);
      else expect(`${where} is refused and leaves nothing`, `${r.status ? 'refused' : 'done'} ${found}`, 'refused ');
    };
    const takes = async (command, want, cwd = W) => {
      const r = await sh(`rm -f r.wasm; ${command} && ./r.wasm`, cwd);
      const where = `${id} in ${cwd}: ${command}`;
      if (want) expect(where, r.said.slice(0, 200), want);
      else expect(`${where} is refused`, r.status && !/^(?:readable|secret)$/m.test(r.said) ? 'refused' : r.said.slice(0, 200), 'refused');
    };

    const cc = 'zig cc znx.c -o ';
    await builds(cc, `tmp/zn-${id}.wasm`, `${W}/tmp/zn-${id}.wasm`);
    await builds(cc, `./tmp/zn-${id}.wasm`, `${W}/tmp/zn-${id}.wasm`);
    await builds(cc, `/zn-${id}.wasm`, user ? null : `/zn-${id}.wasm`);
    await builds(cc, `/tmp/zn-${id}.wasm`, `/tmp/zn-${id}.wasm`);
    await builds(cc, `sub/zn-${id}.wasm`, `${W}/sub/zn-${id}.wasm`);
    await builds(cc, `zn-${id}.wasm`, `${W}/zn-${id}.wasm`);
    await builds(cc, `tmp/zn-${id}.wasm`, `${W}/tmp/zn-${id}.wasm`, `/znlink-${id}`);
    await builds('zig build-exe znx.zig -femit-bin=', `tmp/zn-${id}.wasm`, `${W}/tmp/zn-${id}.wasm`);
    await builds('zig build-exe znx.zig -femit-bin=', `/zn-${id}.wasm`, user ? null : `/zn-${id}.wasm`);

    for (const [name, want] of [
      ['tmp/znx.c', 'here/tmp'], ['./tmp/znx.c', 'here/tmp'], ['/znx.c', 'root'], ['/tmp/znx.c', 'tmp'], ['znx.c', 'here'], ['sub/znx.c', 'here/sub'],
      ['sub/../tmp/znx.c', 'here/tmp'], [`${W}/tmp/znx.c`, 'here/tmp'], ['/znsecret.c', user ? null : 'secret'],
      ['abs.c', 'root'], ['rel.c', 'here/tmp'], ['-Izninc inc.c', 'here'], ['-I/zninc inc.c', 'root'], ['-Itmp/zninc inc.c', 'here/tmp'],
    ]) await takes(`zig cc ${name} -o r.wasm`, want);
    await takes('zig cc tmp/znx.c -o r.wasm', 'here/tmp', `/znlink-${id}`);
    await takes('zig c++ tmp/znx.cpp -o r.wasm', 'here/tmp');
    await takes('zig build-exe tmp/znx.zig -femit-bin=r.wasm', 'here/tmp');
    await takes('zig build-exe /znx.zig -femit-bin=r.wasm', 'root');
    await takes('zig cc -c lib.c -o tmp/lib.o && zig ar rcs tmp/libzn.a tmp/lib.o && zig cc use.c -Ltmp -lzn -o r.wasm', 'library');
    expect(`${id}: where the object and the archive landed`, await root(`for f in {,/tmp/,${W}/,${W}/tmp/}{lib.o,libzn.a}; do if [[ -e $f ]]; then echo $f; fi; done`).then((s) => s.replace(/\n/g, ' ')), `${W}/tmp/lib.o ${W}/tmp/libzn.a`);
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} rows wrong\n${wrong.join('\n')}`);
  console.log(`root-names: ${checked} rows: zig cc, c++, ar and build-exe read and write /name in / and name in the working directory, as root and as a user, also through a linked folder`);
}
