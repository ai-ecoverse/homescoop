const target = 'tables/users';
const front = (lines) => `---\ntype: Reference\ntitle: x\n${lines}---\n\n`;
const references = {
  'notes/body': ['a Markdown link', `${front('')}See [users](/tables/users.md).\n`],
  'notes/links': ['the links field', `${front('links:\n  - /tables/users\n')}Body.\n`],
  'notes/source': ['sources[].resource', `${front('sources: [{resource: /tables/users.md}]\n')}Body.\n`],
  'nested/computation': ['computation, from the bundle root without a leading slash', `${front('computation: tables/users.md\n')}Body.\n`],
  'notes/executor': ['executor.resource', `${front('executor: {resource: /tables/users.md}\n')}Body.\n`],
  'notes/attester': ['attester.resource', `${front('attester: {resource: /tables/users.md}\n')}Body.\n`],
  'notes/twice': ['a Markdown link and sources[].resource', `${front('sources: [{resource: /tables/users.md}]\n')}See [users](/tables/users.md).\n`],
};
const others = {
  [target]: `${front('sources: [{resource: /tables/users.md}]\n')}Itself.\n`,
  'local/tables/users': `${front('')}Same name, another folder.\n`,
  'local/near': `${front('sources: [{resource: tables/users.md}]\n')}The nearer users.\n`,
  'notes/outside': `${front('sources: [{resource: https://example.org/tables/users.md}]\n')}A web page.\n`,
};

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const out = (r) => `rc=${r.status}\n${r.stdout.slice(0, 3000)}\n${r.stderr.slice(0, 2000)}`;
  const bundle = '/home/app/references';
  for (const [id, [, text]] of Object.entries(references)) await write(`${bundle}/${id}.md`, text);
  for (const [id, text] of Object.entries(others)) await write(`${bundle}/${id}.md`, text);
  const want = Object.keys(references).sort();

  let r = await run(['okf', 'graph', bundle]);
  assert.equal(r.status, 0, out(r));
  const edges = JSON.parse(r.stdout).edges;
  assert.deepEqual(edges.filter((e) => e.to === target).map((e) => e.from).sort(), want, `graph: ${out(r)}`);

  r = await run(['okf', 'backlinks', bundle, target]);
  assert.equal(r.status, 0, out(r));
  const found = JSON.parse(r.stdout);
  for (const [id, [how]] of Object.entries(references)) {
    assert.ok(found.backlinks.includes(id), `backlinks of ${target} misses ${id}, which names it in ${how}: ${out(r)}`);
  }
  assert.deepEqual([...found.backlinks].sort(), want, `backlinks: ${out(r)}`);
  assert.equal(found.count, want.length, out(r));

  r = await run(['okf', 'backlinks', bundle, 'local/tables/users']);
  assert.equal(r.status, 0, out(r));
  assert.deepEqual(JSON.parse(r.stdout).backlinks, ['local/near'], out(r));
  console.log(`backlinks: ${want.length} concepts that name ${target} in a link, sources, computation, executor or attester, the same ones graph has edges for; not itself, a nearer file of the same name or a URL`);
}
