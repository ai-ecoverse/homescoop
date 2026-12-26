const CODE = String.raw`
require "json"
require "stringio"
wasm = File.binread("/node_modules/@ai-ecoverse/wasix-ruby/bin/ruby")
puts "fix=#{wasm.include?("json 2.9.1 with the fix for CVE-2026-54696")}"
if ARGV[0] == "write"
  text = "Plain words, \"quoted\" ones, a\\path, a tab\t, a line\nand Gr\u00fc\u00dfe \u{1f600}. "
  records = (1..300).map { |i| { "id" => i, "name" => "name #{i}", "tags" => ["a", "b"], "ok" => i.even?, "none" => nil, "part" => i / 4.0 } }
  data = [records, { "nested" => { "list" => [[], {}, [1, [2, [3]]]] } }]
  [10, 1_000, 10_000, 50_000, 200_000, 1_000_000].each { |n| data << { "text" => (text * (n / text.size + 1))[0, n] } }
  data << data.dup
  wrong = data.count do |value|
    want = JSON.generate(value)
    io = StringIO.new
    JSON.dump(value, io)
    File.open("json-io.txt", "w") { |f| JSON.dump(value, f) }
    [JSON.dump(value), io.string, File.read("json-io.txt")].any? { |got| got != want } || JSON.parse(want) != value
  end
  puts "values=#{data.size} wrong=#{wrong}"
end
`;

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  await write('/tmp/json-io.rb', CODE);
  const marker = await run(['ruby', '/tmp/json-io.rb'], { cwd: '/tmp' });
  assert.equal(marker.status, 0, `${marker.stdout}${marker.stderr}`);
  assert.equal(marker.stdout, 'fix=true\n', `the fix for the bundled json is in the build: ${marker.stdout}`);
  for (const [user, cwd] of [['root', '/root'], ['cone', cone.home ?? '/home/cone']]) {
    const r = await run(['ruby', '/tmp/json-io.rb', 'write'], { cwd, ...(user === 'cone' && { user }) });
    assert.equal(r.status, 0, `JSON.dump as ${user}: rc=${r.status} ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, 'fix=true\nvalues=9 wrong=0\n', `JSON.dump as ${user}`);
  }
  console.log('json: the fix is in the build, and JSON.dump writes records, nested data and long texts correctly to a string, a StringIO and a file, as root and cone');
}
