export default async function (ctx) {
  const { assert, run } = ctx;
  const info = await run(['php', '-i'], { cwd: '/tmp' });
  assert.equal(info.status, 0, info.stderr);
  const field = (section, name) => {
    const body = info.stdout.split(`\n${section}\n\n`)[1] ?? '';
    return new RegExp(`^${name} => (.*)$`, 'm').exec(body.split('\n\n')[0])?.[1];
  };
  assert.deepEqual(
    {
      zlibCompiled: field('zlib', 'Compiled Version'),
      zlibLinked: field('zlib', 'Linked Version'),
      sqlite3: field('sqlite3', 'SQLite Library'),
      pdoSqlite: field('pdo_sqlite', 'SQLite Library'),
    },
    { zlibCompiled: '1.4', zlibLinked: '1.4', sqlite3: '3.55.0', pdoSqlite: '3.55.0' },
    `phpinfo's library versions: zlib ${field('zlib', 'Linked Version')}, SQLite ${field('sqlite3', 'SQLite Library')}`,
  );
  const code = 'echo ZLIB_VERSION, "|", dechex(ZLIB_VERNUM), "|", SQLite3::version()["versionString"], "|", (new PDO("sqlite::memory:"))->getAttribute(PDO::ATTR_SERVER_VERSION), "\\n";';
  assert.equal((await run(['php', '-r', code], { cwd: '/tmp' })).stdout, '1.4|1400|3.55.0|3.55.0\n');
  const notices = (await ctx.read(`/node_modules/${ctx.npmName}/THIRD-PARTY-NOTICES.md`)) ?? '';
  for (const heading of ['zlib 1.4 (@ai-ecoverse/wasix-zlib 1.4.0-1), Zlib', 'SQLite 3.55.0, public domain (SPDX blessing)']) {
    assert.ok(notices.includes(`\n## ${heading}\n`), `THIRD-PARTY-NOTICES.md has no section "${heading}"`);
  }
}
