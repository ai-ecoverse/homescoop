const CODE = String.raw`
require "stringio"
require "openssl"
require "bundler"
require "bundler/checksum"
wasm = File.binread("/node_modules/@ai-ecoverse/wasix-ruby/bin/ruby")
bundler = File.read(File.join(File.dirname(Bundler.method(:setup).source_location[0]), "bundler/checksum.rb"))
puts "stringio=#{wasm.include?("stringio 3.1.2 with the fixes GH-233 and GH-235")}"
puts "openssl=#{wasm.include?("openssl 3.3.3 with the fix GH-1140")}"
puts "bundler=#{bundler.include?("sources == other.sources")}"

text = "Zeile eins\r\nzwei: \u00e4\u00f6\u00fc \u{1f600}\r\n\r\nende"
lines = [Encoding::UTF_8, Encoding::UTF_16LE, Encoding::UTF_32BE].all? do |enc|
  io = StringIO.new(text.encode(enc))
  parts = []
  while (part = io.gets(7)); parts << part; end
  parts.join == text.encode(enc) && parts.all?(&:valid_encoding?)
end
a = StringIO.new(+"first")
b = a.dup
b.string = "second " * 100
b.read(7)
b.write("third")
shared = a.string.equal?(b.string) && a.string.start_with?("second third") && a.pos == 12
puts "stringio works=#{lines && shared}"

cipher = ->(mode) { c = OpenSSL::Cipher.new("aes-256-cbc").send(mode); c.key = "k" * 32; c.iv = "i" * 16; c }
round = [1, 15, 16, 1000, 100_000].all? do |n|
  data = OpenSSL::Random.random_bytes(n)
  c = cipher.(:encrypt)
  secret = c.update(data) + c.final
  c = cipher.(:encrypt)
  buffer = data.dup
  c.update(buffer, buffer)
  d = cipher.(:decrypt)
  out = "".b
  plain = d.update(secret, out).dup << d.final
  buffer + c.final == secret && plain == data
end
puts "openssl works=#{round}"
`;

const LOCKED = [
  'rm -rf locked && mkdir locked && cd locked',
  `printf 'source "https://rubygems.org"\\ngem "racc"\\n' > Gemfile`,
  'bundle config set --local lockfile_checksums true',
  'bundle install --local >install.log 2>&1 || { cat install.log; exit 3; }',
  'bundle lock --local --add-checksums >lock.log 2>&1 || cat lock.log',
  'bundle install --local >again.log 2>&1 || { cat again.log; exit 4; }',
  `bundle exec ruby -rracc/parser -e 'puts "locked=" + Racc::Parser::Racc_Runtime_Type + " " + File.read("Gemfile.lock").include?("CHECKSUMS").to_s'`,
].join(' && ');

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  const cone = await addUser({ name: 'cone' });
  await write('/tmp/library-fixes.rb', CODE);
  for (const [user, cwd] of [['root', '/root'], ['cone', cone.home ?? '/home/cone']]) {
    const as = { cwd, ...(user === 'cone' && { user }) };
    const r = await run(['ruby', '/tmp/library-fixes.rb'], as);
    assert.equal(r.status, 0, `${user}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, 'stringio=true\nopenssl=true\nbundler=true\nstringio works=true\nopenssl works=true\n', `the fixes are in the build and the libraries work, as ${user}: ${r.stdout}`);
    const b = await run(['bash', '-lc', LOCKED], as);
    assert.equal(b.status, 0, `${user}: bundle install with checksums: ${b.stdout}${b.stderr}`);
    assert.match(b.stdout, /^locked=c true$/m, `${user}: bundle install with a CHECKSUMS section: ${b.stdout}${b.stderr}`);
  }
  console.log('stringio, openssl and Bundler have their fixes; StringIO, Cipher#update and bundle install with checksums work, as root and cone');
}
