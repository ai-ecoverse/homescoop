const DIR = '/tmp/jqf';
const FILES = {
  'a.json': '{"n":1,"s":"one"}\n',
  'b.json': '{"n":2,"s":"two"}\n{"n":3,"s":"three"}\n',
  's.json': '1 [2] {"a":3}\n',
  'u.json': '"\u00dcn\u00efc\u00f6d\u00e9 \u0391\u0392\u0393 abc \u03bb\u03bc"\n',
};
const json = (s) => `${JSON.stringify(s)}\n`;

const ROWS = [
  { why: 'manual: test', args: ['test("foo")'], stdin: '"foo"', out: 'true\n' },
  { why: 'manual: test with the i and x flags', args: ['.[] | test("a b c # spaces are ignored"; "ix")'], stdin: '["xabcd", "ABC"]', out: 'true\ntrue\n' },
  {
    why: 'manual: match with a named optional group, ig',
    args: ['-c', 'match("foo (?<bar123>bar)? foo"; "ig")'],
    stdin: '"foo bar foo foo  foo"',
    out: '{"offset":0,"length":11,"string":"foo bar foo","captures":[{"offset":4,"length":3,"string":"bar","name":"bar123"}]}\n{"offset":12,"length":8,"string":"foo  foo","captures":[{"offset":-1,"string":null,"length":0,"name":"bar123"}]}\n',
  },
  { why: 'manual: capture with named groups', args: ['-c', 'capture("(?<a>[a-z]+)-(?<n>[0-9]+)")'], stdin: '"xyzzy-14"', out: '{"a":"xyzzy","n":"14"}\n' },
  { why: 'onig.test: capture of a group that did not match', args: ['-nc', '"a","b","c" | capture("(?<x>a)?b?")'], out: '{"x":"a"}\n{"x":null}\n{"x":null}\n' },
  { why: 'manual: sub with g and a named capture', args: ['sub("[^a-z]*(?<x>[a-z]+)"; "Z\\(.x)"; "g")'], stdin: '"123abc456def"', out: '"ZabcZdef"\n' },
  { why: 'manual: sub with a stream of replacements', args: ['-c', '[sub("(?<a>.)"; "\\(.a|ascii_upcase)", "\\(.a|ascii_downcase)")]'], stdin: '"aB"', out: '["AB","aB"]\n' },
  { why: 'manual: gsub with a named capture', args: ['gsub("(?<x>.)[^a]*"; "+\\(.x)-")'], stdin: '"Abcabc"', out: '"+A-+a-"\n' },
  { why: 'manual: gsub with a stream of replacements', args: ['-c', '[gsub("p"; "a", "b")]'], stdin: '"p"', out: '["a","b"]\n' },
  { why: 'onig.test: gsub of \\d with a named capture', args: ['gsub("(?<d>\\\\d)"; ":\\(.d);")'], stdin: '"a1b2"', out: '"a:1;b:2;"\n' },
  { why: 'onig.test: gsub of the empty match', args: ['gsub(""; "a"; "g")'], stdin: '"a"', out: '"aaa"\n' },
  { why: 'manual: splits', args: ['splits(", *")'], stdin: '"ab,cd,   ef, gh"', out: '"ab"\n"cd"\n"ef"\n"gh"\n' },
  { why: 'manual: splits with the n flag', args: ['splits(",? *"; "n")'], stdin: '"ab,cd ef,  gh"', out: '"ab"\n"cd"\n"ef"\n"gh"\n' },
  { why: 'manual: split on a regex', args: ['-c', 'split(", *"; null)'], stdin: '"ab,cd, ef"', out: '["ab","cd","ef"]\n' },
  { why: 'manual: scan with groups', args: ['-c', 'scan("(a+)(b+)")'], stdin: '"abaabbaaabbb"', out: '["a","b"]\n["aa","bb"]\n["aaa","bbb"]\n' },
  { why: 'onig.test: a combining codepoint counts in offset and length', args: ['-c', '[match("ba\\u0304r")]'], stdin: '"a ba\\u0304r"', out: '[{"offset":2,"length":4,"string":"ba\u0304r","captures":[]}]\n' },
  { why: 'onig.test: i does not fold accented letters to a', args: ['-c', '[match("a"; "gi")]'], stdin: '"\\u0101\\u00e1\\u00e0\\u00e4"', out: '[]\n' },
  { why: 'Unicode class \\p{Lu} on a file: offsets in codepoints', args: ['-c', '[match("\\\\p{Lu}"; "g") | [.offset, .string]]', 'u.json'], out: '[[0,"\u00dc"],[8,"\u0391"],[9,"\u0392"],[10,"\u0393"]]\n' },
  { why: 'Unicode class \\p{Ll}+ on a file', args: ['-c', '[match("\\\\p{Ll}+"; "g") | .length]', 'u.json'], out: '[6,3,2]\n' },
  { why: 'Unicode script \\p{Greek} on a file', args: ['-c', '[scan("\\\\p{Greek}+")]', 'u.json'], out: '["\u0391\u0392\u0393","\u03bb\u03bc"]\n' },
  { why: 'Unicode class [^\\p{L}] in gsub on a file', args: ['gsub("[^\\\\p{L}]"; "_")', 'u.json'], out: json('\u00dcn\u00efc\u00f6d\u00e9_\u0391\u0392\u0393_abc_\u03bb\u03bc') },
  { why: 'file arguments are read in order', args: ['-c', '.n', 'a.json', 'b.json'], out: '1\n2\n3\n' },
  { why: 'input_filename names each file', args: ['-r', 'input_filename', 'a.json', 'b.json'], out: 'a.json\nb.json\nb.json\n' },
  { why: '-n with inputs over files', args: ['-n', '[inputs.n] | add', 'a.json', 'b.json'], out: '6\n' },
  { why: '-s slurps every file into one array', args: ['-sc', 'map(.s)', 'a.json', 'b.json'], out: '["one","two","three"]\n' },
  { why: 'a missing file argument: the others still run, rc 2', args: ['.n', 'a.json', 'nope.json'], out: '1\n', err: 'jq: error: Could not open file nope.json: No such file or directory\n', status: 2 },
  { why: 'manual: --arg binds a string', args: ['-n', '--arg', 'foo', '123', '$foo'], out: '"123"\n' },
  { why: 'manual: --arg names are in $ARGS.named', args: ['-nc', '--arg', 'foo', 'bar', '--arg', 'a b', 'c', '$ARGS.named'], out: '{"foo":"bar","a b":"c"}\n' },
  { why: 'manual: --argjson binds JSON', args: ['-n', '--argjson', 'foo', '123', '$foo'], out: '123\n' },
  { why: 'manual: --slurpfile binds an array of the file\'s texts', args: ['-nc', '--slurpfile', 'v', 's.json', '$v'], out: '[1,[2],{"a":3}]\n' },
  { why: 'a missing --slurpfile, rc 2', args: ['-n', '--slurpfile', 'v', 'nope.json', '$v'], err: 'jq: Bad JSON in --slurpfile v nope.json: Could not open nope.json: No such file or directory\n', status: 2 },
  { why: 'jq.test: @csv quotes strings and doubles quotes', args: ['[1,.]|@csv'], stdin: json('!()<>&\'"\t'), out: json('1,"!()<>&\'""\t"') },
  { why: '@csv of numbers, strings, null and booleans, -r', args: ['-r', '.[] | @csv'], stdin: '[[1,"a b",null,true,false],["x\\"y",2.5]]', out: '1,"a b",,true,false\n"x""y",2.5\n' },
  { why: 'manual: @base64', args: ['@base64'], stdin: '"This is a message"', out: '"VGhpcyBpcyBhIG1lc3NhZ2U="\n' },
  { why: 'manual: @base64d', args: ['@base64d'], stdin: '"VGhpcyBpcyBhIG1lc3NhZ2U="', out: '"This is a message"\n' },
  { why: 'base64.test: @base64 of UTF-8', args: ['@base64'], stdin: '"fo\u00f3bar\\n"', out: '"Zm/Ds2Jhcgo="\n' },
  { why: 'base64.test: @base64d without padding', args: ['@base64d'], stdin: '"cWl4YmF6Cg"', out: '"qixbaz\\n"\n' },
  { why: 'manual: -e, the last output null, rc 1', args: ['-e', '.x'], stdin: '{"x":null}', out: 'null\n', status: 1 },
  { why: 'manual: -e, the last output false, rc 1', args: ['-e', '.x'], stdin: '{"x":false}', out: 'false\n', status: 1 },
  { why: 'manual: -e, the last output 0, rc 0', args: ['-e', '.x'], stdin: '{"x":0}', out: '0\n' },
  { why: 'manual: -e, only the last output counts', args: ['-e', '.[]'], stdin: '[1,null]', out: '1\nnull\n', status: 1 },
  { why: 'manual: -e, no output, rc 4', args: ['-e', '.[]'], stdin: '[]', status: 4 },
  { why: 'manual: without -e a null output is rc 0', args: ['.x'], stdin: '{"x":null}', out: 'null\n' },
  { why: 'manual: halt_error(3)', args: ['-n', '"bye\\n" | halt_error(3)'], err: 'bye\n', status: 3 },
  { why: 'a runtime error, rc 5', args: ['.a'], stdin: '1', err: 'jq: error (at <stdin>:1): Cannot index number with string ("a")\n', status: 5 },
  { why: 'manual: a compile error, rc 3', args: ['.['], stdin: '1', err: 'jq: error: syntax error, unexpected end of file at <top-level>, line 1, column 2:\n    .[\n     ^\njq: 1 compile error\n', status: 3 },
];

export default async function (ctx) {
  const { run, write, assert } = ctx;
  for (const [name, text] of Object.entries(FILES)) await write(`${DIR.slice(1)}/${name}`, text);
  for (const row of ROWS) {
    const r = await run(['jq', ...row.args], { cwd: DIR, ...(row.stdin !== undefined && { stdin: `${row.stdin}\n` }) });
    const what = `${row.why}: jq ${row.args.map((a) => JSON.stringify(a)).join(' ')}`;
    assert.equal(r.stdout, row.out ?? '', `${what}: stdout (stderr ${JSON.stringify(r.stderr)})`);
    assert.equal(r.stderr, row.err ?? '', `${what}: stderr`);
    assert.equal(r.status, row.status ?? 0, `${what}: rc`);
  }
  console.log(`filters: ${ROWS.length} rows match upstream jq 1.8.2: Oniguruma test, match, capture, sub, gsub, splits, split, scan and Unicode classes (\\p{Lu}, \\p{Ll}, \\p{Greek}) on a file; file arguments, --arg, --argjson, --slurpfile, @csv, @base64 / @base64d, and -e, halt_error, runtime and compile error exit codes`);
}
