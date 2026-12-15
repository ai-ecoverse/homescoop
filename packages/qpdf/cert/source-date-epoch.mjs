const EPOCH = { SOURCE_DATE_EPOCH: '1700000000' };
const PDF_DATE = 'D:20231114221320Z';

export default async function sourceDateEpoch(ctx) {
  const { run, readBytes, assert } = ctx;
  const cwd = '/home/qpsde';
  const pause = () => new Promise((r) => setTimeout(r, 1100));
  const go = (argv, env) => run(argv, { cwd, env });
  const ok = async (argv, env) => {
    const r = await go(argv, env);
    assert.equal(r.status, 0, `${argv.join(' ')} ${JSON.stringify(env ?? {})}: rc=${r.status} stderr=${r.stderr}`);
    return r;
  };
  const bytes = async (name) => {
    const b = await readBytes(`${cwd}/${name}`);
    assert.ok(b && b.length > 0, `${name} was written`);
    return Buffer.from(b);
  };
  const id = (b) => /\/ID \[<([0-9a-f]{32})>/.exec(b.toString('latin1'))?.[1];

  assert.equal((await run(['mkdir', '-p', cwd], { cwd: '/home' })).status, 0);

  await ok(['qpdf', '--empty', 'e.pdf'], EPOCH);
  const first = await bytes('e.pdf');
  assert.ok(id(first), `qpdf --empty writes an /ID: ${first.toString('latin1').slice(-200)}`);
  await pause();
  await ok(['qpdf', '--empty', 'e.pdf'], EPOCH);
  const again = await bytes('e.pdf');
  assert.ok(first.equals(again), `SOURCE_DATE_EPOCH=${EPOCH.SOURCE_DATE_EPOCH}: qpdf --empty a second later writes the same bytes (/ID ${id(first)} vs ${id(again)})`);
  await ok(['qpdf', '--empty', 'other.pdf'], EPOCH);
  const other = await bytes('other.pdf');
  assert.ok(first.equals(other), `SOURCE_DATE_EPOCH set: another output name writes the same bytes (/ID ${id(first)} vs ${id(other)})`);
  await ok(['qpdf', '--empty', '--deterministic-id', 'det.pdf']);
  const det = await bytes('det.pdf');
  assert.ok(first.equals(det), `SOURCE_DATE_EPOCH set gives the --deterministic-id output (/ID ${id(first)} vs ${id(det)})`);

  await ok(['qpdf', '--empty', 'n.pdf']);
  const unset = id(await bytes('n.pdf'));
  await pause();
  await ok(['qpdf', '--empty', 'n.pdf']);
  const unsetLater = id(await bytes('n.pdf'));
  assert.notEqual(unset, unsetLater, 'without SOURCE_DATE_EPOCH the /ID comes from the clock, so a second later it differs');
  assert.notEqual(unset, id(det), 'without SOURCE_DATE_EPOCH the /ID is not the deterministic one');

  await ok(['qpdf', '--empty', 'blank.pdf'], { SOURCE_DATE_EPOCH: '' });
  assert.notEqual(id(await bytes('blank.pdf')), id(det), 'an empty SOURCE_DATE_EPOCH counts as unset');

  const bad = await go(['qpdf', '--empty', 'bad.pdf'], { SOURCE_DATE_EPOCH: 'soon' });
  assert.equal(bad.status, 2, `SOURCE_DATE_EPOCH=soon: rc=${bad.status} stderr=${bad.stderr}`);
  assert.match(bad.stderr, /invalid value for SOURCE_DATE_EPOCH: soon/);
  const left = await readBytes(`${cwd}/bad.pdf`);
  assert.equal(left?.length, 0, 'SOURCE_DATE_EPOCH=soon: as upstream, qpdf has opened bad.pdf before it stops, so an empty bad.pdf is left');

  const note = await run(['bash', '-c', 'printf "attached\\n" > note.txt'], { cwd });
  assert.equal(note.status, 0, note.stderr);
  await ok(['qpdf', '--empty', '--add-attachment', 'note.txt', '--', 'att.pdf'], EPOCH);
  const qdf = (await ok(['qpdf', '--qdf', '--object-streams=disable', 'att.pdf', '-'])).stdout;
  assert.ok(qdf.includes(`/CreationDate (${PDF_DATE})`), `the attachment's default /CreationDate is SOURCE_DATE_EPOCH in UTC, ${PDF_DATE}: ${qdf.match(/\/CreationDate \([^)]*\)/)?.[0]}`);
  assert.ok(qdf.includes(`/ModDate (${PDF_DATE})`), `the attachment's default /ModDate is ${PDF_DATE}: ${qdf.match(/\/ModDate \([^)]*\)/)?.[0]}`);
}
