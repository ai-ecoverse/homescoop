export const LEVELS = 1800;
const FILE = '/tmp/jqdeep/in.json';
const nest = (open, inner, close, n) => open.repeat(n) + inner + close.repeat(n);
const TEXTS = [
  { what: `${LEVELS} nested arrays`, text: nest('[', '', ']', LEVELS), kind: 'array' },
  { what: `${LEVELS / 2} nested objects`, text: nest('{"a":', '1', '}', LEVELS / 2), kind: 'object' },
];
const OVER = [
  { what: `${LEVELS + 1} nested arrays`, text: nest('[', '', ']', LEVELS + 1), column: LEVELS + 1 },
  { what: `${LEVELS / 2 + 1} nested objects`, text: nest('{"a":', '1', '}', LEVELS / 2 + 1), column: (LEVELS / 2) * 5 + 1 },
  { what: '20000 nested arrays', text: nest('[', '', ']', 20000), column: LEVELS + 1 },
];

export default async function (ctx) {
  const { run, write, assert } = ctx;
  const jq = async (what, args) => {
    const r = await run(['jq', '-c', ...args]);
    assert.equal(r.stderr.split('\n')[0], '', `${what}: jq -c ${args.join(' ')}: stderr`);
    assert.equal(r.status, 0, `${what}: jq -c ${args.join(' ')}: rc`);
    return r.stdout;
  };
  for (const { what, text, kind } of TEXTS) {
    await write(FILE.slice(1), `${text}\n`);
    assert.equal(await jq(what, ['type', FILE]), `"${kind}"\n`, `${what}: read`);
    assert.ok((await jq(what, ['.', FILE])) === `${text}\n`, `${what}: printed as they were read`);
    assert.ok((await jq(what, ['tojson', FILE])) === `${JSON.stringify(text)}\n`, `${what}: tojson`);
    assert.equal(await jq(what, ['(tojson|fromjson) == .', FILE]), 'true\n', `${what}: tojson, fromjson and ==`);
    assert.equal(await jq(what, ['[., .] | sort | length', FILE]), '2\n', `${what}: sort`);
    assert.equal(await jq(what, ['. as $x | tojson | fromjson | contains($x)', FILE]), 'true\n', `${what}: contains`);
    assert.equal(await jq(what, ['last(paths) as $p | getpath($p) == (delpaths([$p]) | getpath($p))', FILE]), 'false\n', `${what}: getpath and delpaths of the deepest value`);
  }
  assert.equal(await jq('objects merged', ['(. * (tojson | fromjson)) == .', FILE]), 'true\n');
  for (const { what, text, column } of OVER) {
    await write(FILE.slice(1), `${text}\n`);
    const r = await run(['jq', '.', FILE]);
    assert.equal(r.stderr, `jq: parse error: Exceeds depth limit for parsing at line 1, column ${column}\n`, `${what}: jq's own error`);
    assert.equal(r.status, 5, `${what}: rc`);
  }
  console.log(`deep: ${TEXTS.map((t) => t.what).join(' and ')} are read, printed, converted with tojson and fromjson, compared, sorted, searched and merged; deeper files are jq's own parse error`);
}
