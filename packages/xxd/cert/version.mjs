export default async function (ctx) {
  const { run, assert } = ctx;
  for (const flag of ['-v', '--version']) {
    const r = await run(['xxd', flag], { cwd: '/tmp' });
    assert.equal(r.status, 0, `xxd ${flag}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stdout, '', `xxd ${flag}: stdout`);
    assert.match(r.stderr, /^xxd \d{4}-\d{2}-\d{2} by Juergen Weigert et al\.\n$/, `xxd ${flag}: stderr`);
  }
  console.log('version: xxd -v and --version print "xxd <date> by Juergen Weigert et al." on stderr, rc 0, as native xxd does');
}
