const BAR = '│\u00a0\u00a0 ';
const TEE = '├── ';
const END = '└── ';
const DIR = '/tmp/tl';
const NAME = 'z\u00fcrich.txt';

const lines = (...l) => `${l.join('\n')}\n`;

const PLAIN = lines(
  '.',
  `${TEE}a`,
  `${BAR}${TEE}one.txt`,
  `${BAR}${END}two.md`,
  `${TEE}b`,
  `${BAR}${END}notes.md`,
  `${TEE}dead -> missing`,
  `${TEE}far -> ../ext`,
  `${TEE}lnk -> a`,
  `${END}${NAME}`,
  '',
  '5 directories, 5 files',
);

const FOLLOW = lines(
  '.',
  `${TEE}a`,
  `${BAR}${TEE}one.txt`,
  `${BAR}${END}two.md`,
  `${TEE}b`,
  `${BAR}${END}notes.md`,
  `${TEE}dead -> missing`,
  `${TEE}far -> ../ext`,
  `${BAR}${TEE}again -> ../top  [recursive, not followed]`,
  `${BAR}${END}deep.txt`,
  `${TEE}lnk -> a  [recursive, not followed]`,
  `${END}${NAME}`,
  '',
  '6 directories, 6 files',
);

const PRUNE = lines('.', `${TEE}a`, `${BAR}${END}one.txt`, `${END}${NAME}`);

const XML = lines(
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<tree>',
  '    <directory name=".">',
  '        <directory name="a">',
  '            <file name="one.txt"></file>',
  '            <file name="two.md"></file>',
  '        </directory>',
  '        <directory name="b">',
  '            <file name="notes.md"></file>',
  '        </directory>',
  '        <link name="dead" target="missing"></link>',
  '        <link name="far" target="../ext"></link>',
  '        <link name="lnk" target="a"></link>',
  `        <file name="${NAME}"></file>`,
  '    </directory>',
  '    <report>',
  '        <directories>5</directories>',
  '        <files>5</files>',
  '    </report>',
  '</tree>',
);

const ASCII = lines(
  '.',
  '|-- a',
  '|   |-- one.txt',
  '|   `-- two.md',
  '|-- b',
  '|   `-- notes.md',
  '|-- dead -> missing',
  '|-- far -> ../ext',
  '|-- lnk -> a',
  '`-- z\\303\\274rich.txt',
  '',
  '5 directories, 5 files',
);

export default async function (ctx) {
  const { run, assert } = ctx;
  const setup = await run(['bash', '-c', [
    `rm -rf ${DIR} && mkdir -p ${DIR}/top/a ${DIR}/top/b ${DIR}/ext ${DIR}/bulk && cd ${DIR}/top`,
    `echo 1 > a/one.txt && echo 2 > a/two.md && echo n > b/notes.md && echo z > ${NAME}`,
    'echo d > ../ext/deep.txt && ln -s ../top ../ext/again',
    'ln -s a lnk && ln -s missing dead && ln -s ../ext far',
    `cd ${DIR}/bulk && p=$(printf 'pipe%.0s' {1..48}) && for i in {0001..1000}; do : > "$i-$p.txt"; done`,
  ].join(' && ')], { cwd: '/tmp' });
  assert.equal(setup.status, 0, `setup: rc=${setup.status} stderr=${setup.stderr}`);
  const tree = (args, env) => run(['tree', ...args], { cwd: `${DIR}/top`, ...(env && { env }) });
  const same = (r, want, what) => {
    assert.equal(r.status, 0, `${what}: rc=${r.status} stderr=${r.stderr}`);
    assert.equal(r.stderr, '', `${what}: stderr`);
    assert.equal(r.stdout, want, `${what}: stdout=${JSON.stringify(r.stdout)}`);
  };

  same(await tree([]), PLAIN, 'tree: dir link, broken link and UTF-8 name as native 2.3.2 prints them');
  same(await tree(['-l']), FOLLOW, 'tree -l: follows far, the loop guard stops again -> ../top and lnk -> a');
  same(await tree(['-P', '*.txt', '--prune', '--noreport']), PRUNE, 'tree -P "*.txt" --prune --noreport');
  same(await tree(['-o', `${DIR}/listing.txt`]), '', 'tree -o FILE: nothing on stdout');
  same(await run(['cat', `${DIR}/listing.txt`]), PLAIN, 'tree -o FILE: the file holds the plain listing');
  same(await tree(['-X']), XML, 'tree -X');
  same(await tree([], { LANG: 'C' }), ASCII, 'tree under LANG=C: ASCII lines, the UTF-8 name as octal escapes');

  const full = await run(['tree', '/'], { cwd: '/tmp' });
  assert.equal(full.status, 0, `tree /: rc=${full.status} stderr=${full.stderr}`);
  assert.ok(Buffer.byteLength(full.stdout) > 128 * 1024, `tree /: ${Buffer.byteLength(full.stdout)} bytes, too few to overfill a 64 KiB pipe`);
  const head = await run(['bash', '-c', 'tree / | head; echo "${PIPESTATUS[*]}"'], { cwd: '/tmp' });
  assert.equal(head.status, 0, `tree / | head: rc=${head.status} stderr=${head.stderr}`);
  assert.equal(head.stderr, '', 'tree / | head: no trap or error on stderr');
  assert.equal(head.stdout, `${full.stdout.split('\n').slice(0, 10).join('\n')}\n141 0\n`, `tree / | head: ten lines, then SIGPIPE ends tree (141, as native): ${JSON.stringify(head.stdout)}`);
  console.log('links: dir and broken links, -l loop guard, -P --prune, -o, -X, UTF-8 name and tree / | head match native tree 2.3.2');
}
