const PAGE = 'q 0 0 1 rg 10 10 80 80 re f Q';

function pdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${3 + 2 * i} 0 R`).join(' ')}] >>`];
  for (let i = 0; i < pages; i++) objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents ${4 + 2 * i} 0 R >>`, `<< /Length ${PAGE.length} >>\nstream\n${PAGE}\nendstream`);
  let out = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  return `${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

export default async function replaceInput(ctx) {
  const { run, assert } = ctx;
  const carol = await ctx.addUser({ name: 'carol' });
  for (const [user, ids] of [[undefined, '0:0'], ['carol', `${carol.uid}:${carol.gid}`]]) {
    const who = user ?? 'root';
    const cwd = `${user ? `/home/${user}` : '/root'}/replace`;
    const go = (argv, stdin) => run(argv, { cwd, ...(user && { user }), ...(stdin && { stdin }) });
    const made = await run(['bash', '-c', 'mkdir -p "$0"', cwd], { cwd: '/', ...(user && { user }) });
    assert.equal(made.status, 0, made.stderr);
    const ok = async (argv, stdin) => {
      const r = await go(argv, stdin);
      assert.deepEqual([r.status, r.stderr], [0, ''], `${who}: ${argv.join(' ')}: ${r.stdout}${r.stderr}`);
      return r.stdout;
    };
    await ok(['bash', '-c', 'umask 022; cat > in.pdf'], pdf(3));
    for (const argv of [['--rotate=+90:1'], ['--linearize'], ['--encrypt', 'user', 'owner', '256', '--']]) {
      await ok(['bash', '-c', 'umask 022; qpdf "$@" --replace-input in.pdf', 'qpdf', ...argv]);
      assert.equal(await ok(['ls', '-A']), 'in.pdf\n', `${who}: ${argv[0]} leaves no other file`);
      assert.equal(await ok(['stat', '-c', '%u:%g %a', 'in.pdf']), `${ids} 644\n`, `${who}: ${argv[0]}: owner and mode`);
      assert.equal(await ok(['qpdf', '--password=user', '--show-npages', 'in.pdf']), '3\n', `${who}: ${argv[0]}: the pages`);
    }
    assert.match(await ok(['qpdf', '--password=owner', '--check', 'in.pdf']), /No syntax or stream encoding errors found/, who);
    await ok(['bash', '-c', 'cat > two.pdf'], pdf(2));
    await ok(['qpdf', 'two.pdf', '--pages', '.', '1', '--', 'one.pdf']);
    assert.equal(await ok(['qpdf', '--show-npages', 'one.pdf']), '1\n', who);
    const empty = await go(['qpdf', '--empty', '--pages', '.', '--', 'none.pdf']);
    assert.equal(empty.status, 2, `${who}: --empty has no "." to take pages from: rc ${empty.status}`);
    assert.match(empty.stderr, /--pages: "\." may not be used with --empty/, who);
  }
  console.log('replace-input: as root and as carol, --replace-input with --rotate, --linearize and --encrypt changes the file, keeps owner and mode, and leaves no other file; --empty with --pages . is a usage error');
}
