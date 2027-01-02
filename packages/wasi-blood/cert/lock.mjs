const ROUNDS = 10;
const manifest = (name, more = '') => `Package {\n    name: "${name}"\n    version: "0.1.0"\n${more}}\n`;

export default async function (ctx) {
  const { run, read, write, assert } = ctx;
  const H = '/home/cone/locks';
  await ctx.addUser({ name: 'cone' });
  await ctx.addUser({ name: 'mina' });
  const sh = async (line, user, cwd = '/') => {
    const r = await run(['bash', '-c', line], { cwd, ...(user && { user }) });
    return { ...r, text: `rc=${r.status}\n${r.stdout}${r.stderr}` };
  };
  const project = async (name) => {
    await write(`${H}/${name}/workspace.blood`, 'Workspace { members: ["app", "one", "two"] }\n');
    for (const n of ['one', 'two']) {
      await write(`${H}/${name}/${n}/package.blood`, manifest(n));
      await write(`${H}/${name}/${n}/${n}.blood`, `namespace ${n}\n\npub fn value() -> u64 { 1u64 }\n`);
    }
    await write(`${H}/${name}/app/package.blood`, manifest('app', '    entry: "app.main"\n'));
    await write(`${H}/${name}/app/main.blood`, 'namespace app\n\npub fn main() { }\n');
    assert.equal((await sh('chown -R cone /home/cone')).status, 0);
    return `${H}/${name}/app`;
  };
  const uid = (await sh('id -u', 'cone')).stdout.trim();
  const dir = `/tmp/blood-locks-${uid}`;

  const cwd = await project('refused');
  const before = await read(`${cwd}/package.blood`);
  const traps = {
    "another user's private folder": [`mkdir -m 700 ${dir}`, 'mina'],
    "another user's open folder": [`mkdir -m 777 ${dir}; chmod 777 ${dir}`, 'mina'],
    "a link to cone's own private folder": [`mkdir -m 700 /home/cone/mine; ln -s /home/cone/mine ${dir}`, 'cone'],
    "cone's own folder, open to others": [`mkdir ${dir}; chmod 777 ${dir}`, 'cone'],
  };
  for (const [what, [line, user]] of Object.entries(traps)) {
    assert.equal((await sh(`rm -rf ${dir} /home/cone/mine`)).status, 0);
    const set = await sh(line, user);
    assert.equal(set.status, 0, `${what}: ${set.text}`);
    const r = await sh('blood pkg add ../one', 'cone', cwd);
    assert.notEqual(r.status, 0, `blood pkg add uses ${what}: ${r.text}`);
    assert.match(r.text, /expected private 0700 directory/, `${what}: ${r.text}`);
    assert.equal(await read(`${cwd}/package.blood`), before, `${what}: package.blood changed`);
    const inside = await sh(`ls -A ${dir}/`);
    assert.equal(inside.stdout, '', `${what}: blood wrote into it: ${inside.text}`);
  }
  assert.equal((await sh(`rm -rf ${dir} /home/cone/mine`)).status, 0);

  let both = 0;
  for (let i = 0; i < ROUNDS; i++) {
    const at = await project(`race${i}`);
    const r = await sh('blood pkg add ../one & a=$!; blood pkg add ../two & b=$!; wait $a; echo "one $?"; wait $b; echo "two $?"', 'cone', at);
    const text = await read(`${at}/package.blood`);
    for (const n of ['one', 'two']) {
      const code = new RegExp(`^${n} (\\d+)$`, 'm').exec(r.stdout)?.[1];
      assert.ok(code, r.text);
      assert.equal(text.includes(`name: "${n}"`), code === '0', `round ${i}: blood pkg add ${n} ended with ${code}: ${r.text}\n${text}`);
    }
    assert.match(r.stdout, /^(?:one|two) 0$/m, `round ${i}: neither was added: ${r.text}`);
    if (/^(?:one|two) [1-9]/m.test(r.stdout)) assert.match(r.text, /package\.blood changed during the operation; re-run the command/, `round ${i}: ${r.text}`);
    if (/^one 0$/m.test(r.stdout) && /^two 0$/m.test(r.stdout)) both++;
    const check = await sh('blood pkg lock && blood check', 'cone', at);
    assert.equal(check.status, 0, `round ${i}: ${check.text}\n${text}`);
  }
  const mode = await sh(`stat -c '%a %U %F' ${dir}`);
  assert.equal(mode.stdout, '700 cone directory\n', mode.text);
  console.log(`lock: ${Object.keys(traps).length} folders refused; ${ROUNDS} times two blood pkg add at once, both added in ${both}, else one says to run it again`);
}
