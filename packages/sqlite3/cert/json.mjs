export default async function json(ctx) {
  const { assert } = ctx;
  const ok = async (sql) => {
    const r = await ctx.run(['sqlite3', ':memory:', sql], { cwd: '/home' });
    assert.equal(r.status, 0, `${sql}: rc ${r.status}\n${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, '', `${sql}: stderr ${r.stderr}`);
    return r.stdout;
  };

  assert.equal(
    await ok("select json('{Infinity:1,NaN:2,true:3,false:4,null:5}');"),
    '{"Infinity":1,"NaN":2,"true":3,"false":4,"null":5}\n',
    'JSON5: an unquoted object label may be a keyword such as Infinity',
  );
  assert.equal(
    await ok("select json_extract('{Infinity:1}', '$.Infinity'), json_valid('{Infinity:1}', 2), json_valid('{Infinity:1}', 1), json_valid('{\"Infinity\":1}', 1);"),
    '1|1|0|1\n',
    'JSON5: the Infinity label is valid JSON5 but not RFC 8259 JSON, and json_extract finds it',
  );
  assert.equal(await ok("select json('{a:Infinity}');"), '{"a":9e999}\n', 'JSON5: Infinity as a value');

  assert.equal(
    await ok("select json('[0x10000000000000000]'), json_extract('[0x10000000000000000]', '$[0]'), json_extract('[-0x10000000000000000]', '$[0]');"),
    '[1.8446744073709552e+19]|1.8446744073709552e+19|-1.8446744073709552e+19\n',
    'a JSON5 hex integer too large for 64 bits is the nearest double',
  );
  assert.equal(
    await ok("select json_extract(jsonb('[0x10000000000000000]'), '$[0]'), typeof(json_extract(jsonb('[0x10000000000000000]'), '$[0]'));"),
    '1.8446744073709552e+19|real\n',
    'the same through JSONB',
  );
  assert.equal(
    await ok("select json_extract('[18446744073709551616]', '$[0]'), typeof(json_extract('[18446744073709551616]', '$[0]')), json_extract('[9223372036854775807]', '$[0]'), json_extract('[-9223372036854775808]', '$[0]'), json_extract('[0x7fffffffffffffff]', '$[0]');"),
    '1.8446744073709552e+19|real|9223372036854775807|-9223372036854775808|9223372036854775807\n',
    'a decimal integer too large for 64 bits is a real; the 64-bit limits stay integers',
  );
}
