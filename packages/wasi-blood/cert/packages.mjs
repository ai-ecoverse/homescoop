const manifest = (name, more = '') => `Package {\n    name: "${name}"\n    version: "0.1.0"\n${more}}\n`;
const main = (body) => `pub fn main() fails { std.sys.IoError } {\n    provide { std.sys.Host } { std.sys.Stdio.write_out("${body}\\n")? }\n}\n`;
const OLD = `namespace old

pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {
    let header = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"
    let word = if std.log.parse_traceparent(header) is .Some(_) { "trace" } else { "none" }
    std.sys.Stdio.write_out("$word\\n")?
}
`;

export default async function (ctx) {
  const { run, read, write, assert } = ctx;
  const { upstream } = ctx.installed[0].homescoop;
  const H = '/home/cone/work';
  await ctx.addUser({ name: 'cone' });
  const workspace = async (name, deps = '') => {
    await write(`${H}/${name}/workspace.blood`, 'Workspace { members: ["app", "two"] }\n');
    await write(`${H}/${name}/two/package.blood`, manifest('two'));
    await write(`${H}/${name}/two/two.blood`, 'namespace two\n\npub fn times(n: u64) -> u64 { n * 2u64 }\n');
    await write(`${H}/${name}/app/package.blood`, manifest('app', `    entry: "app.main"\n${deps}`));
    await write(`${H}/${name}/app/main.blood`, `namespace app\n\n${main('${two.times(21u64)}')}`);
  };
  const two = '    deps: [Dep { name: "two", source: .Path { path: "../two" } }]\n';
  await workspace('added');
  await workspace('locked', two);
  await workspace('removed', two);
  await write(`${H}/words/package.blood`, manifest('words'));
  await write(`${H}/words/words.blood`, 'namespace words\n\npub fn shout(s: str) -> str { "$s!" }\n');
  await write(`${H}/fetched/package.blood`, manifest('fetched', '    entry: "fetched.main"\n'));
  await write(`${H}/fetched/main.blood`, `namespace fetched\n\n${main('${words.shout("hello")}')}`);
  await write(`${H}/copy/copy.blood`, `pub fn main() fails { std.sys.IoError, std.Malformed } {
    provide { std.sys.Host } {
        std.sys.write_text("from.txt", "first\\n")?
        let keep = std.sys.CopyOptions { overwrite: std.sys.CopyOverwrite.FailIfExists }
        let n = std.sys.Fs.copy_file_with("from.txt", "to.txt", keep)?
        std.sys.write_text("from.txt", "second\\n")?
        let again = try { std.sys.Fs.copy_file_with("from.txt", "to.txt", keep)?; "copied" } catch { std.sys.IoError { kind, .. } => "$kind" }
        std.sys.Stdio.write_out("$n $again \${std.sys.Fs.read_text("to.txt")?}")?
    }
}
`);
  await write(`${H}/old/package.blood`, manifest('old', '    entry: "old.main"\n'));
  await write(`${H}/old/main.blood`, OLD);
  await write(`${H}/pinned/package.blood`, manifest('old', '    toolchain: "0.0.23"\n    entry: "old.main"\n'));
  await write(`${H}/pinned/main.blood`, OLD);
  const own = await run(['bash', '-c', `chown -R cone /home/cone`], { cwd: '/' });
  assert.equal(own.status, 0, own.stderr);
  const sh = (name, line) => run(['bash', '-c', line], { cwd: `${H}/${name}`, user: 'cone' });
  const text = (name, file) => read(`${H}/${name}/${file}`);

  const rows = {
    'pkg add': async () => {
      const r = await sh('added/app', 'blood pkg add ../two && blood run');
      return [r, r.status === 0 && r.stdout.endsWith('42\n') && /name: "two"/.test(await text('added/app', 'package.blood'))];
    },
    'pkg add from a Git repository': async () => {
      const made = await sh('words', 'git init -q -b main . && git config user.email cone@example.test && git config user.name cone && git add -- package.blood words.blood && git commit -qm one && git tag v0.1.0');
      assert.equal(made.status, 0, made.stderr);
      const r = await sh('fetched', `blood pkg add file://${H}/words --tag v0.1.0 && blood run && cd ~/.cache/blood/v1/pkgs && chmod -R u+w . && rm -rf ./* ./.[!.]* && cd - >/dev/null && blood run`);
      return [r, r.status === 0 && r.stdout.split('\n').filter((l) => l === 'hello!').length === 2];
    },
    'pkg lock': async () => {
      const r = await sh('locked/app', 'blood pkg lock && test -s ../package.lock && blood run');
      return [r, r.status === 0 && r.stdout.endsWith('42\n')];
    },
    'pkg remove': async () => {
      const r = await sh('removed/app', 'blood pkg remove two');
      return [r, r.status === 0 && !/"two"/.test(await text('removed/app', 'package.blood'))];
    },
    'rewrite --to': async () => {
      const r = await sh('old', `blood rewrite --to ${upstream} --from 0.0.23 --apply --allow-dirty && blood run`);
      return [r, r.status === 0 && r.stdout.endsWith('trace\n') && /std\.log\.SpanContext\.parse_traceparent/.test(await text('old', 'main.blood'))];
    },
    'rewrite --to with a pinned version': async () => {
      const r = await sh('pinned', `BLOOD_TOOLCHAIN=local blood rewrite --to ${upstream} --apply --allow-dirty && blood run`);
      return [r, r.status === 0 && r.stdout.endsWith('trace\n') && (await text('pinned', 'package.blood')).includes(`toolchain: "${upstream}"`)];
    },
    'a copy that keeps an existing file': async () => {
      const r = await sh('copy', 'blood run copy.blood && ls');
      return [r, r.status === 0 && r.stdout === '6 File exists first\ncopy.blood\nfrom.txt\nto.txt\n'];
    },
    'pkg search --sig': async () => {
      const r = await sh('old', 'blood pkg search --sig Router');
      return [r, r.status === 0 && /^ +fn http\.\S+\(/m.test(r.stdout)];
    },
  };
  const broken = [];
  const why = [];
  for (const [name, row] of Object.entries(rows)) {
    const [r, ok] = await row();
    if (!ok) broken.push(name);
    if (!ok) why.push(`${name}: rc=${r.status} ${(r.stdout + r.stderr).slice(-400)}`);
  }
  assert.equal(broken.length, 0, `as cone these don't work: ${broken.join(', ')}\n${why.join('\n')}`);
  console.log(`packages: as cone, ${Object.keys(rows).join(', ')}`);
}
