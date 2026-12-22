const CODE = String.raw`
$VERBOSE = nil
$failed = []
def check(name, want = true)
  got = begin
    yield
  rescue RegexpError, SyntaxError => e
    e.class
  end
  $failed << "#{name}: #{got.inspect}, not #{want.inspect}" unless got == want
end

sharp = "\xDF".b
single = %w[ISO-8859-1 ISO-8859-2 ISO-8859-3 ISO-8859-4 ISO-8859-9 ISO-8859-10 ISO-8859-13 ISO-8859-14 ISO-8859-15 ISO-8859-16
  Windows-1250 Windows-1252 Windows-1254 Windows-1257]
single.each do |name|
  (1..64).each do |n|
    s = (sharp * n).force_encoding(name)
    check("#{name} #{n} upcase", "SS" * n) { s.upcase }
    check("#{name} #{n} downcase(:fold)", "ss" * n) { s.downcase(:fold) }
    check("#{name} #{n} swapcase", "SS" * n) { s.swapcase }
    check("#{name} #{n} capitalize", ("Ss".b + sharp * (n - 1)).force_encoding(name)) { s.capitalize }
    check("#{name} #{n} a upcase", "ASS" + "SS" * (n - 1)) { ("a".b + sharp * n).force_encoding(name).upcase }
    check("#{name} #{n} casecmp?") { s.casecmp?(("ss" * n).force_encoding(name)) }
  end
end
puts "case-mapping: #{single.size} encodings, #{$failed.size} failed"

check("utf-8 upcase", "STRASSE FFI \u01c4 I") { "stra\u00dfe \ufb03 \u01c6 \u0131".upcase }
check("utf-8 title", "\u01c5") { "\u01c6".capitalize }
check("utf-8 fold", "strasse") { "Stra\u00dfe".downcase(:fold) }
check("utf-8 long upcase", "SS" * 5000) { ("\u00df" * 5000).upcase }
check("turkic", "\u0130I") { "i\u0131".upcase(:turkic) }
check("ascii only", "STRA\u00dfE") { "stra\u00dfe".upcase(:ascii) }
check("invalid bytes", ArgumentError) { "a\xFF".upcase rescue $!.class }

check("s and sharp s", false) { "\u00df".match?(/s/i) }
check("is and i sharp s", false) { "i\u00df".match?(/is/i) }
check("f and ffi", false) { "\ufb03".match?(/f/i) }
check("ss and sharp s") { "\u00df".match?(/ss/i) }
check("backref to a longer end", false) { "k\0\u212a".match?(/(k\0)\1/i) }
check("backref to the Kelvin sign") { "k\u212a".match?(/(k)\1/i) }
check("backref to the Kelvin sign and NUL") { "k\0\u212a\0".match?(/(k\0)\1/i) }

%w[UTF-16LE UTF-16BE UTF-32LE UTF-32BE].each do |enc|
  tail = "\u0103\u3042\u3044"
  other = ("x" * 16 + "\u1e98" + "y" * 8).encode(enc)
  ["x" * 16 + "(?i:w)" + tail, "(?i:" + "x" * 16 + "w)" + tail].each do |src|
    re = Regexp.new(src.encode(enc))
    check("#{enc} fold match") { re.match?(("x" * 16 + "W" + tail).encode(enc)) }
    check("#{enc} fold no match", false) { re.match?(other) }
  end
  check("#{enc} surrogate", RegexpError) { Regexp.new("\\x{D801}".encode(enc)) }
  check("#{enc} past U+10FFFF", RegexpError) { Regexp.new("a\\x{110000}".encode(enc)) }
  check("#{enc} surrogate in a class", RegexpError) { Regexp.new("[\\x{D801}]".encode(enc)) }
  face = "\u{1F600}".encode(enc)
  check("#{enc} code point") { Regexp.new("\\x{1F600}".encode(enc)).match?(face) }
  check("#{enc} code point in a class") { Regexp.new("[\\x{1F600}]".encode(enc)).match?(face) }
end
{"UTF-16LE" => ['\x00\xD8', '\x00\xD8\x00\xDC'], "UTF-16BE" => ['\xD8\x00', '\xD8\x00\xDC\x00']}.each do |enc, (half, pair)|
  check("#{enc} half a pair", RegexpError) { Regexp.new(half.encode(enc)) }
  check("#{enc} half a pair in a class", RegexpError) { Regexp.new("[#{half}a]".encode(enc)) }
  check("#{enc} pair") { Regexp.new(pair.encode(enc)).match?("\u{10000}".encode(enc)) }
end
%w[Emacs-Mule stateless-ISO-2022-JP].each do |name|
  re = Regexp.new("(?i)\x81\xa1".b.force_encoding(name))
  check("#{name} ignore case", 1) { re =~ "\x9c\xf0\xa1\xa1\x81\xa1".b.force_encoding(name) }
end

check("to_s", '(?-mix:[](?#\x{7FFFFFFF})])') { Regexp.new('(?:[](?#\x{7FFFFFFF})])').to_s }
check("to_s options", "(?i-mx:a)") { /(?i-mx:a)/.to_s }
check("to_s round trip") { Regexp.new(/(?:a|b)c(d)/x.to_s).match?("acd") }
check("comment between tokens") { Regexp.new('(a)(b)(c)\3(?#)43').match?("abcc43") }
check("comment after a number", RegexpError) { Regexp.new('\3(?#)43') }
check("undefined group in a condition", RegexpError) { Regexp.new("(x)|(?(1)x|x|)") }
check("too many repeats", SyntaxError) { eval("/|{1000000}/") }
check("too many repeats at run time", RegexpError) { Regexp.new("a|{1000000}") }
check("unclosed group", RegexpError) { Regexp.new("a|b(c") }
check("nested repeats", nil) { Regexp.new("(?:.{90000,}){90000}").match("x" * 10) }
check("many repeats", RegexpError) { Regexp.new("(?:foobar){0,100}" * 100000) }
check("many empty loops", RegexpError) { Regexp.new("(?:(?:foo)?|(?:bar)?)*" * 100000) }
chars = (0...9999).map { |i| (0x4e00 + 2 * i).chr("UTF-8") }.join
check("many ranges", RegexpError) { Regexp.new("[[:^ascii:][^#{chars}]&&[^\u9fff]&&x]", Regexp::IGNORECASE) }

puts $failed
puts "regexp and case: #{$failed.size} failed"
`;

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  await write('/tmp/regexp-case.rb', CODE);
  for (const user of ['root', 'cone']) {
    const r = await run(['ruby', '/tmp/regexp-case.rb'], { cwd: '/tmp', ...(user === 'cone' && { user }) });
    assert.equal(r.status, 0, `${user}: rc=${r.status} ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, 'case-mapping: 14 encodings, 0 failed\nregexp and case: 0 failed\n', `${user}: every case mapping and pattern has its result or a RegexpError: ${r.stdout}${r.stderr}`);
  }
  console.log('regexp-case: 14 single-byte encodings, UTF-8, UTF-16 and UTF-32, as root and cone');
}
