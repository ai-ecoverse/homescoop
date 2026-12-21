const norm = (s) => s.replace(/━+/g, '━').replace(/ in \d+(?:\.\d+)?(?:µs|ms|s)\./g, ' in T.');
const SOME = (cmd) => `${cmd} ━\n\n  × Some errors were emitted while running checks.\n  \n\n`;
const INTERNAL = (path, summary, cmd) =>
  `${path} fs/io  INTERNAL  ━\n\n  × Permission denied (os error 2)\n  \n  ! This diagnostic was derived from an internal Biome error. Potential bug, please report it if necessary.\n  \n\n${summary}\n` +
  `${cmd} ━\n\n  × No files were processed in the specified paths.\n  \n  i Check your biome.json or biome.jsonc to ensure the paths are not ignored by the configuration.\n  \n  i These paths were provided but ignored:\n  \n  - ${path}\n  \n\n`;
const CANT_READ = (path) =>
  `${path} fs/cantRead ━\n\n  × Cannot read file.\n    \n    Caused by:\n      Permission denied (os error 2)\n  \n  × Biome can't read the following file, maybe for permissions reasons or it doesn't exist.\n  \n\n` +
  `Checked 0 files in T. No fixes applied.\nFound 1 error.\n${SOME('check')}`;
const DIR = (path) => `${path} fs/io ━\n\n  × Permission denied (os error 2)\n  \n\nChecked 0 files in T. No fixes applied.\nFound 1 error.\n${SOME('check')}`;

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  const ctwo = await addUser({ name: 'ctwo' });
  const P = '/home/cone/proj';
  const sh = (script, user, cwd) => run(['bash', '-c', script], { cwd, ...(user && { user }) });
  const exp = async (argv, user, cwd, status, stderr) => {
    const r = await run(['biome', ...argv], { cwd, ...(user && { user }) });
    const what = `${user ?? 'root'}: biome ${argv.join(' ')} in ${cwd}`;
    assert.equal(r.stdout, '', `${what}: stdout`);
    assert.equal(norm(r.stderr), stderr, `${what}: stderr`);
    assert.equal(r.status, status, `${what}: rc (stderr=${r.stderr})`);
    return r;
  };
  const ids = `${cone.uid}:${cone.gid}`;

  const mine = await sh([
    `mkdir -p ${P}/src && cd ${P}`,
    'printf "{}\\n" > biome.json',
    'printf \'const a = "x"\\nexport { a }\\n\' > src/fmt.ts',
    'printf "export const b = 1;\\n" > src/ok.ts',
    'printf \'export const s = "mine";\\n\' > src/mine.ts',
    'chmod 600 src/mine.ts',
    'stat -c "%a %u:%g %n" /home/cone src/fmt.ts src/mine.ts',
  ].join(' && '), 'cone', '/home/cone');
  assert.equal(mine.status, 0, `cone: setup in ~: ${mine.stderr}`);
  assert.equal(mine.stdout, `700 ${ids} /home/cone\n644 ${ids} src/fmt.ts\n600 ${ids} src/mine.ts\n`, "cone's home is 0700 and its files are cone's");

  const dirty = await run(['biome', 'check', '--colors=off', '.'], { cwd: P, user: 'cone' });
  assert.equal(dirty.status, 1, `cone: biome check . in ~: ${dirty.stderr}`);
  assert.equal(dirty.stdout, '');
  const d = norm(dirty.stderr);
  assert.match(d, /^src\/fmt\.ts:2:1 assist\/source\/organizeImports {2}FIXABLE {2}━\n/, `cone: check .: ${dirty.stderr}`);
  assert.match(d, /\nsrc\/fmt\.ts format ━\n\n {2}× Formatter would have printed the following content:\n/);
  assert.ok(d.endsWith(`\nChecked 4 files in T. No fixes applied.\nFound 2 errors.\n${SOME('check')}`), `cone: check . summary: ${d.slice(-200)}`);
  assert.doesNotMatch(d, /Permission denied|mine\.ts/, "cone reads its own 0600 file");
  await exp(['format', '--colors=off', '--write', '.'], 'cone', P, 0, 'Formatted 4 files in T. Fixed 1 file.\n');
  await exp(['check', '--colors=off', '--write', '.'], 'cone', P, 0, 'Checked 4 files in T. Fixed 1 file.\n');
  await exp(['check', '--colors=off', '.'], 'cone', P, 0, 'Checked 4 files in T. No fixes applied.\n');
  const after = await sh('cat src/fmt.ts && stat -c "%a %u:%g %n" src/fmt.ts src/mine.ts', 'cone', P);
  assert.equal(after.stdout, `const a = "x";\n\nexport { a };\n644 ${ids} src/fmt.ts\n600 ${ids} src/mine.ts\n`, "cone's formatted file stays cone's, 0644");

  const theirs = await sh([
    'mkdir -p /srv/proj/src /srv/locked && cd /srv/proj',
    'printf "{}\\n" > biome.json',
    'printf \'export const s = "root-only"\\n\' > src/secret.ts',
    'printf \'const r = "x"\\nexport { r }\\n\' > src/ro.ts',
    'printf "export const d = 1;\\n" > /srv/locked/x.ts',
    'chmod 600 src/secret.ts',
    'chmod 700 /srv/locked',
    'stat -c "%a %u:%g %n" /srv/proj src/secret.ts src/ro.ts /srv/locked',
  ].join(' && '), undefined, '/');
  assert.equal(theirs.stdout, '755 0:0 /srv/proj\n600 0:0 src/secret.ts\n644 0:0 src/ro.ts\n700 0:0 /srv/locked\n', `root: setup: ${theirs.stderr}`);
  const two = await sh('mkdir -p /tmp/ctwo && printf \'export const t = "two";\\n\' > /tmp/ctwo/two.ts && chmod 600 /tmp/ctwo/two.ts && stat -c "%a %u:%g %n" /tmp/ctwo/two.ts', 'ctwo', '/home/ctwo');
  assert.equal(two.stdout, `600 ${ctwo.uid}:${ctwo.gid} /tmp/ctwo/two.ts\n`, `ctwo: setup: ${two.stderr}`);

  const secret = await exp(['check', '--colors=off', 'src/secret.ts'], 'cone', '/srv/proj', 1, INTERNAL('src/secret.ts', 'Checked 1 file in T. No fixes applied.', 'check'));
  assert.doesNotMatch(secret.stderr, /root-only/, "cone's biome printed root's 0600 file");
  await exp(['format', '--colors=off', '--write', 'src/ro.ts'], 'cone', '/srv/proj', 1, INTERNAL('src/ro.ts', 'Formatted 1 file in T. No fixes applied.', 'format'));
  const ro = await sh('cat src/ro.ts && stat -c "%a %u:%g" src/ro.ts', 'cone', '/srv/proj');
  assert.equal(ro.stdout, 'const r = "x"\nexport { r }\n644 0:0\n', "root's 0644 file is left as it was");
  await exp(['check', '--colors=off', '/tmp/ctwo/two.ts'], 'cone', '/home/cone', 1, INTERNAL('/tmp/ctwo/two.ts', 'Checked 1 file in T. No fixes applied.', 'check'));
  await exp(['check', '--colors=off', `${P}/src/ok.ts`], 'ctwo', '/home/ctwo', 1, CANT_READ(`${P}/src/ok.ts`));
  await exp(['check', '--colors=off', P], 'ctwo', '/home/ctwo', 1, CANT_READ(P));
  await exp(['check', '--colors=off', '/srv/locked/x.ts'], 'cone', '/home/cone', 1, CANT_READ('/srv/locked/x.ts'));
  await exp(['check', '--colors=off', '/srv/locked'], 'cone', '/home/cone', 1, DIR('/srv/locked'));

  const root = await run(['biome', 'check', '--colors=off', 'src/secret.ts'], { cwd: '/srv/proj' });
  assert.equal(root.status, 1, `root: biome check src/secret.ts: ${root.stderr}`);
  assert.match(norm(root.stderr), /^src\/secret\.ts format ━\n\n {2}× Formatter would have printed the following content:\n {2}\n {4}1 │ export·const·s·=·"root-only";\n/, `root reads its own 0600 file: ${root.stderr}`);
  assert.ok(norm(root.stderr).endsWith(`Checked 1 file in T. No fixes applied.\nFound 1 error.\n${SOME('check')}`));
  console.log("users: cone's biome check, format --write and check --write in ~ (its files stay cone's); on root's and ctwo's 0600 files and root's read-only 0644 file, fs/io Permission denied and 'No files were processed', rc 1; in cone's 0700 home and root's 0700 directory, fs/cantRead or fs/io, rc 1; as Biome 2.6.11 prints them");
}
