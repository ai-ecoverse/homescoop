const CODE = String.raw`
puts "index=" + [
  "xxx\n\0".index(/^.*\0/m, 1),
  "aaaa \0".index(/\b.*\0/m, 1),
  "aaaa bx".index(/\b.*x/, 1),
  "aa\nb\0".index(/(?=b).*\0/m),
  "ab\n\0".index(/$.*\0/m),
  "aa\0".index(/(?!a).*\0/m),
  "xxx \0".index(/(?:^|\b).*\0/m, 1),
  "x\nyx".index(/^.*x/, 1)
].inspect
line = "0\n" + " " * 5
puts "rindex=" + [
  line.rindex(/.*\S\R/m),
  line.rindex(/.*\S\R/m, 4),
  "ab0\n   ".rindex(/.*0\n/m),
  "abc".rindex(/.*/m, 0),
  "abc".rindex(/.*/m)
].inspect
mule = ->(s) { s.b.force_encoding("Emacs-Mule") }
char = mule.("\x8E\xDA")
groups = Regexp.new(mule.("()()#\x8E\xDA()()"), Regexp::EXTENDED)
puts "groups=" + [groups.match("ab").size, groups.match(char).size].inspect
comment = Regexp.new(mule.("a#\x8E\xDAb\nc"), Regexp::EXTENDED)
puts "comment=" + [comment.match?("ac"), comment.match?(char + "ac"), comment.match?(char + "ab")].inspect
points = %w[UTF-16LE UTF-16BE UTF-32LE UTF-32BE].map do |enc|
  ["\\x{1F600}", "[\\x{1F600}]", "\\x{D801}", "[\\x{D801}]", "a\\x{110000}"].map do |src|
    Regexp.new(src.encode(enc)).match?("\u{1F600}".encode(enc))
  rescue RegexpError => e
    e.class
  end
end
puts "code-points=" + points.uniq.inspect
`;

const WANT = `index=[4, 4, 4, 3, 2, 2, 3, 2]
rindex=[0, 0, 2, 0, 3]
groups=[3, 3]
comment=[true, true, false]
code-points=[[true, true, RegexpError, RegexpError, RegexpError]]
`;

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  await write('/tmp/regexp-search.rb', CODE);
  for (const user of ['root', 'cone']) {
    const r = await run(['ruby', '/tmp/regexp-search.rb'], { cwd: '/tmp', ...(user === 'cone' && { user }) });
    assert.equal(r.status, 0, `${user}: rc=${r.status} ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, WANT, `${user}: String#index and #rindex find a match that starts with .* after an assertion or a newline, and a # comment in an extended pattern hides the same groups for every encoding; UTF-16 and UTF-32 patterns take a code point by number and refuse one that Unicode doesn't have: got ${r.stdout}`);
  }
  console.log(`regexp-search: ${WANT.trim().replace(/\n/g, ' | ')} as root and cone`);
}
