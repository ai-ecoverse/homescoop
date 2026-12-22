const HOME = '/home/which-stdin';
const BIN = `${HOME}/bin`;
const ENV = { HOME, PATH: `./here:${BIN}:/usr/bin:/bin` };
const range = (n) => Array.from({ length: n }, (_, i) => i + 1);

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  const setup = await run(['bash', '-c', [
    `mkdir -p ${BIN} ${HOME}/here`,
    `for f in ${BIN}/tool ${BIN}/pager ${HOME}/here/tool; do printf '#!/bin/sh\\n' > "$f"; chmod 755 "$f"; done`,
  ].join(' && ')], { cwd: '/home' });
  assert.equal(setup.status, 0, `setup: ${setup.stderr}`);

  const which = async (args, stdin, status, stdout, stderr = '') => {
    const r = await run(['which', ...args], { cwd: HOME, env: ENV, user: 'cone', ...(stdin !== undefined && { stdin }) });
    const what = `which ${args.join(' ')}`;
    assert.equal(r.stdout, stdout, `${what}: stdout`);
    assert.equal(r.stderr, stderr, `${what}: stderr`);
    assert.equal(r.status, status, `${what}: rc`);
  };

  const version = await run(['which', '--version'], { cwd: HOME, env: ENV, user: 'cone' });
  assert.equal(version.status, 0, `which --version: ${version.stderr}`);
  assert.match(version.stdout, /^GNU which v2\.26, Copyright /, 'which --version');

  await which(['-a', 'tool'], undefined, 0, `${HOME}/here/tool\n${BIN}/tool\n`);
  await which(['tool', '-a'], undefined, 0, `${HOME}/here/tool\n${BIN}/tool\n`);
  await which(['--show-d', 'tool'], undefined, 0, './here/tool\n');
  await which(['--skip-dot', '--show-tilde', 'tool'], undefined, 0, '~/bin/tool\n');
  await which(['--', '-a'], undefined, 1, '', `which: no -a in (${ENV.PATH})\n`);

  const alias = (n) => `alias al${n}='pager -${n} | nope'\n`;
  const fn = (n) => `fn${n} ()\n{ \n    pager ${n}\n}\n`;
  const long = `long ()\n{ \n${range(100).map((n) => `    echo ${n}\n`).join('')}    echo ${'x'.repeat(3000)}\n}\n`;
  const odd = ['\n', ')\n', ' )\n', '()\n', '{\n', '\0\n', '\0 ()\n', '   \n'];
  const aliases = range(100).map(alias).join('');
  const functions = range(60).map(fn).join('') + long;
  const both = odd.join('') + aliases + odd.join('') + functions;
  const found = (n) => `${alias(n)}\t${BIN}/pager\n`;
  const picks = [1, 2, 31, 32, 33, 64, 65, 96, 97, 100];
  const fnPicks = [1, 15, 16, 17, 32, 33, 48, 49, 60];

  await which(['--read-alias', ...picks.map((n) => `al${n}`)], odd.join('') + aliases, 0, picks.map(found).join(''));
  await which(['--read-functions', ...fnPicks.map((n) => `fn${n}`), 'long'], odd.join('') + functions, 0, fnPicks.map(fn).join('') + long);
  await which(['-i', '--read-functions', 'fn60', 'al100', 'pager', 'long', 'al101'], both, 1,
    `${found(100)}${fn(60)}${BIN}/pager\n${long}`, `which: no al101 in (${ENV.PATH})\n`);
  await which(['--read-functions', 'call', 'pager'], `alias call='fn1 | pager'\n${fn(1)}`, 1, `${BIN}/pager\n`, `which: no call in (${ENV.PATH})\n`);
  await which(['-i', '--read-functions', 'call'], `alias call='fn1 | pager'\n${fn(1)}`, 0,
    `alias call='fn1 | pager'\n${fn(1).replace(/^/gm, '\t').replace(/\t$/, '')}\t${BIN}/pager\n`);
  await which(['-i', '--read-functions', '--skip-alias', '--skip-functions', 'pager', 'al1'], both, 1, `${BIN}/pager\n`, `which: no al1 in (${ENV.PATH})\n`);
  await which(['-i', '--read-functions', 'pager'], '', 0, `${BIN}/pager\n`);
  await which(['-i', '--read-functions', 'cut'], 'cut ()\n{ \n    echo no end', 0, 'cut ()\n{ \n    echo no end');

  const shell = await run(['bash', '-c', [
    'shopt -s expand_aliases',
    `for n in {1..100}; do alias "al$n=pager -$n"; eval "fn$n () { pager $n; }"; done`,
    'w () { (alias; declare -f) | command which --tty-only --read-alias --read-functions --show-dot --show-tilde "$@"; }',
    'w al1 al100 fn1 fn100 tool pager',
  ].join('\n')], { cwd: HOME, env: ENV, user: 'cone' });
  assert.equal(shell.stderr, '', "bash's own alias and declare -f: stderr");
  assert.equal(shell.stdout, [
    "alias al1='pager -1'", `\t${BIN}/pager`,
    "alias al100='pager -100'", `\t${BIN}/pager`,
    'fn1 ()', '{ ', '    pager 1', '}',
    'fn100 ()', '{ ', '    pager 100', '}',
    `${HOME}/here/tool`, `${BIN}/pager`, '',
  ].join('\n'), "bash's own alias and declare -f");
  assert.equal(shell.status, 0, "bash's own alias and declare -f: rc");
  console.log('stdin: which reads 100 aliases, 60 functions, a 100-line function and odd short lines on stdin, and takes its options abbreviated, after the name and up to --');
}
