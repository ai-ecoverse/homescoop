const PAIR = [
  '.PHONY: all left right',
  'all: left right',
  '\t@echo "MAKEFLAGS=$(MAKEFLAGS)"',
  '\t@p=\'$(patsubst --jobserver-auth=fifo:%,%,$(filter --jobserver-auth=fifo:%,$(MAKEFLAGS)))\'; if test -p "$$p"; then echo "FIFO $$p"; fi',
  'left: OTHER = right',
  'right: OTHER = left',
  'left right:',
  '\t@touch $@.started',
  '\t@n=0; until [ -e $(OTHER).started ]; do n=$$((n+1)); if [ $$n -gt 200 ]; then echo "$@ ran alone" >&2; exit 1; fi; sleep 0.05; done',
  '\t@echo $@ > $@.txt',
  '',
].join('\n');

const TOP = [
  '.PHONY: all',
  'all:',
  '\t@echo "top MAKEFLAGS=$(MAKEFLAGS)"',
  '\t$(MAKE) -C sub',
  '',
].join('\n');

const FIFO = [
  '.PHONY: all reader writer',
  'all: reader writer',
  'fifo:',
  '\tmkfifo $@',
  'reader: | fifo',
  '\tcat fifo > got.txt',
  'writer: | fifo',
  "\tprintf 'one line through the fifo\\n' > fifo",
  '',
].join('\n');

const AUTH = /^MAKEFLAGS=.*--jobserver-auth=fifo:(\/tmp\/GMfifo\d+)$/m;

export default async function jobserver(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'maker' });
  const home = '/home/maker';
  const run = (argv, cwd) => ctx.run(argv, { cwd, user: 'maker' });

  const pair = `${home}/pair`;
  await ctx.write(`${pair}/Makefile`, PAIR);
  const j = await run(['make', '-j2'], pair);
  assert.doesNotMatch(j.stderr, /jobserver/, `make -j2 sets up its jobserver without a warning; stderr: ${j.stderr}`);
  assert.equal(j.status, 0, `make -j2: ${j.stdout}${j.stderr}`);
  const auth = AUTH.exec(j.stdout);
  assert.ok(auth, `the jobserver is a named FIFO (--jobserver-auth=fifo:/tmp/GMfifo<pid>), not the pipe fallback (--jobserver-auth=3,4): ${j.stdout}`);
  assert.match(j.stdout, new RegExp(`^FIFO ${auth[1]}$`, 'm'), `${auth[1]} is a FIFO while make runs: ${j.stdout}`);
  const both = await run(['cat', 'left.txt', 'right.txt'], pair);
  assert.equal(both.stdout, 'left\nright\n', 'both targets built, each while the other ran');
  const left = await run(['test', '-e', auth[1]], pair);
  assert.notEqual(left.status, 0, `make removed its jobserver FIFO ${auth[1]} on exit`);

  const top = `${home}/top`;
  await ctx.write(`${top}/Makefile`, TOP);
  await ctx.write(`${top}/sub/Makefile`, PAIR);
  const r = await run(['make', '-j2'], top);
  assert.doesNotMatch(r.stderr, /jobserver/, `the sub-make opens the FIFO by its path; stderr: ${r.stderr}`);
  assert.equal(r.status, 0, `make -j2 with a sub-make: ${r.stdout}${r.stderr}`);
  const outer = /^top MAKEFLAGS=.*--jobserver-auth=fifo:(\/tmp\/GMfifo\d+)$/m.exec(r.stdout);
  const inner = AUTH.exec(r.stdout);
  assert.ok(outer && inner, `both makes name a FIFO jobserver: ${r.stdout}`);
  assert.equal(inner[1], outer[1], 'the sub-make joins the parent\'s jobserver');
  const sub = await run(['cat', 'left.txt', 'right.txt'], `${top}/sub`);
  assert.equal(sub.stdout, 'left\nright\n', 'the sub-make ran its two targets at once on a token it read from the FIFO');

  const pipe = `${home}/fifo`;
  await ctx.write(`${pipe}/Makefile`, FIFO);
  const f = await run(['make', '-j2'], pipe);
  assert.equal(f.status, 0, `mkfifo, then a reader and a writer as two jobs: ${f.stdout}${f.stderr}`);
  const got = await run(['cat', 'got.txt'], pipe);
  assert.equal(got.stdout, 'one line through the fifo\n', 'the line round-trips through the FIFO');
  const kind = await run(['stat', '-c', '%F %a %U', 'fifo'], pipe);
  assert.equal(kind.stdout, 'fifo 644 maker\n', `mkfifo made a FIFO that maker owns: ${kind.stderr}`);
}
