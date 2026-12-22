const CODE = String.raw`
require "yaml"
puts "libyaml=" + Psych::LIBYAML_VERSION
puts "empty-key=" + (YAML.load("[ ? ]").inspect rescue $!.class.to_s)
nested = ->(n) { YAML.parse("[" * n + "]" * n).class rescue $!.class }
puts "nested=" + [nested.(100), nested.(1500)].inspect
`;

export default async function (ctx) {
  const { run, write, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  await write('/tmp/yaml-check.rb', CODE);
  for (const user of ['root', 'cone']) {
    const r = await run(['ruby', '/tmp/yaml-check.rb'], { cwd: '/tmp', ...(user === 'cone' && { user }) });
    assert.equal(r.status, 0, `${user}: rc=${r.status} ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, 'libyaml=0.2.7\nempty-key=[{nil => nil}]\nnested=[Psych::Nodes::Document, Psych::SyntaxError]\n', `${user}: psych reads through libyaml 0.2.7, which takes [ ? ] and stops at 1,000 nested levels with a Psych::SyntaxError: got ${r.stdout}`);
  }
  console.log('yaml: libyaml 0.2.7, as root and cone');
}
