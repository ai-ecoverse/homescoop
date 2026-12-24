const ESC = '\x1b';
const ST = `${ESC}\\`;
const BEL = '\x07';
const URL = 'https://example.com/a';
const START = `${ESC}[?1h${ESC}=\r`;
const END = `\r${ESC}[K${ESC}[?1l${ESC}>`;
const link = (text, { params = '', url = URL, end = ST } = {}) => `${ESC}]8;${params};${url}${end}${text}${ESC}]8;;${end}`;
const visible = (s) => JSON.stringify(s).replace(/[\x7f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const reset = (raw) => `${ESC}[m${raw.includes(`${ESC}]8;`) ? `${ESC}]8;;${ST}` : ''}`;
const screen = (rows) => `${START}${rows.map(({ raw, shown }) => `${shown}${reset(raw)}\r\n`).join('')}${END}`;
const controls = [...Array.from({ length: 32 }, (_, i) => i), ...Array.from({ length: 33 }, (_, i) => 0x7f + i)].filter((c) => c !== 10);

export default async function (ctx) {
  const { run, pty, assert, addUser } = ctx;
  await addUser({ name: 'cone' });
  const cwd = '/home/links';
  const mk = await run(['mkdir', '-p', `${cwd}/tree/sub dir`], { cwd: '/home' });
  assert.equal(mk.status, 0, `mkdir stderr=${mk.stderr}`);
  const save = async (name, stdin) => {
    const w = await run(['bash', '-c', `cat > '${name}'`], { cwd, stdin });
    assert.equal(w.status, 0, `write ${name} stderr=${w.stderr}`);
  };
  await save('tree/caf\u00e9; 1.txt', 'x\n');

  for (const user of ['root', 'cone']) {
    const as = user === 'root' ? {} : { user };
    const show = async (what, name, raws, env = {}) => {
      const r = await pty(['less', '-f', '-R', '-F', '-X', name], { cwd, cols: 100, rows: raws + 5, env, ...as });
      assert.equal(r.status, 0, `${user}: ${what}: less exits by itself, status=${r.status}`);
      return r.out;
    };
    const unchanged = async (what, name, lines) => {
      const out = await show(what, name, lines.length);
      assert.equal(visible(out), visible(screen(lines.map((raw) => ({ raw, shown: raw })))), `${user}: ${what}: every byte reaches the terminal`);
    };
    const asText = async (what, rows, env) => {
      await save('text.txt', rows.map(({ raw }) => `${raw}\n`).join(''));
      const out = await show(what, 'text.txt', rows.length, env);
      const got = out.split('\r\n');
      rows.forEach(({ raw, shown }, i) => {
        assert.ok(got[i] === `${i === 0 ? START : ''}${shown}${reset(raw)}`, `${user}: ${what} is shown as text: row ${i + 1} of ${rows.length}`);
      });
      assert.ok(out === screen(rows), `${user}: ${what} is shown as text: the whole screen`);
    };

    const valid = [
      `${ESC}[1mbold${ESC}[0m ${ESC}[31mred${ESC}[m ${ESC}[38;5;208morange${ESC}[0m ${ESC}[38;2;10;20;30mrgb${ESC}[0m`,
      `see ${link('link')} end`,
      `see ${link('link', { end: BEL })} end`,
      `see ${link('link', { params: 'id=1' })} end`,
      `see ${link('link', { params: 'id=x-2:k=v', end: BEL })} end`,
      `see ${link('link', { url: `${URL}?q=1;b=2#L10-L20` })} end`,
      `see ${link('link', { url: `${URL}/${'0123456789'.repeat(300)}` })} end`,
      `see ${link('link', { url: `${URL}/${'0123456789'.repeat(300)}`, end: BEL })} end`,
      `see ${link('caf\u00e9', { url: `${URL}/caf\u00e9/\u015b/\u4e2d` })} end`,
      `${ESC}[33m${link(`commit ${ESC}[1mabc123${ESC}[0m`)} ${ESC}[32m+added${ESC}[m`,
      `${ESC}[35m${link('file.txt')}${ESC}[m:${ESC}[32m12${ESC}[m`,
      `${link('one')} ${link('two', { end: BEL })} ${link('three', { params: 'id=3' })}`,
    ];
    await save('valid.txt', valid.map((l) => `${l}\n`).join(''));
    await unchanged('colours, bold and valid links', 'valid.txt', valid);

    const ls = await run(['ls', '-1', '--color=always', '--hyperlink=always', 'tree'], { cwd, ...as });
    assert.equal(ls.status, 0, `${user}: ls stderr=${ls.stderr}`);
    assert.match(ls.stdout, /\]8;;file:\/\/[^\x07]*\/tree\/caf%c3%a9%3b%201\.txt/i, `${user}: ls writes links: ${visible(ls.stdout)}`);
    await save('ls.txt', ls.stdout);
    await unchanged('ls --hyperlink --color', 'ls.txt', ls.stdout.trimEnd().split('\n'));

    await save('man.txt', 'N\bNA\bAM\bME\bE\n_\bo_\bp\n');
    const man = await show('overstruck bold and underline', 'man.txt', 2);
    assert.equal(visible(man), visible(screen([{ raw: '', shown: `${ESC}[1mNAME${ESC}[0m` }, { raw: '', shown: `${ESC}[4mop${ESC}[24m` }])), `${user}: overstruck bold and underline`);

    const after = `link${ESC}]8;;${ST} end`;
    const at = (c) => String.fromCodePoint(c);
    await asText('a control byte in the parameters', controls.map((c) => ({ raw: `see ${ESC}]8;id=1${at(c)}part;${URL}${ST}${after}`, shown: `see part;${URL}${after}` })));
    await asText('a control byte in the URL', controls.filter((c) => c !== 7 && c !== 27).map((c) => ({ raw: `see ${ESC}]8;id=1;${URL}${at(c)}part${ST}${after}`, shown: `see part${after}` })));
    await asText('an OSC sequence that is no link', [
      ...['0;a title', '2;caf\u00e9 \u4e2d', '7;file://host/tmp/a%20b', '133;A', '133;D;0', '1337;File=name=eA==:QUJD', '8', '88;;https://example.com/a', 'no number', ''].flatMap((osc) => [ST, BEL].map((end) => ({ raw: `see ${ESC}]${osc}${end}part`, shown: 'see part' }))),
      { raw: `${ESC}[1mbold${ESC}[0m${ESC}]0;title${BEL} ${ESC}[31mred${ESC}[m`, shown: `${ESC}[1mbold${ESC}[0m ${ESC}[31mred${ESC}[m` },
      { raw: `${ESC}]0;title${ST}${link('link')}${ESC}]7;file:///${ST} end`, shown: `${link('link')} end` },
      ...controls.filter((c) => c !== 7 && c !== 27).map((c) => ({ raw: `see ${ESC}]0;title${at(c)}part`, shown: 'see part' })),
      { raw: `see ${ESC}]0;title${ESC}-part`, shown: 'see part' },
      { raw: `see ${ESC}]0;title`, shown: 'see ' },
      { raw: 'the next line', shown: 'the next line' },
    ]);
    await asText('an unfinished link', [
      { raw: `see ${ESC}]8;id=1;${URL}${ESC}-part ${after}`, shown: `see part ${after}` },
      { raw: `see ${ESC}]8;id=1;${URL}`, shown: 'see ' },
      { raw: 'the next line', shown: 'the next line' },
      { raw: `see ${ESC}]8;id=1`, shown: 'see ' },
      { raw: 'the next line', shown: 'the next line' },
      { raw: `see ${ESC}]8`, shown: 'see ' },
      { raw: 'the next line', shown: 'the next line' },
      { raw: `see ${ESC}]8m part`, shown: 'see ' },
      { raw: 'the next line', shown: 'the next line' },
    ]);
    await asText('a raw UTF-8 URL without a UTF-8 locale', [{ raw: `see ${ESC}]8;;${URL}\u00e9part${ST}${after}`, shown: `see ${ESC}[7m<A9>${ESC}[27mpart${after}` }], { LESSCHARSET: 'ascii' });
    await save('prompt.txt', `${ESC}]133;A${ST}prompt$ ${ESC}]133;B${ST}ls\n`);
    const prompt = await show('shell prompt marks', 'prompt.txt', 1);
    assert.equal(visible(prompt), visible(screen([{ raw: '', shown: 'prompt$ ls' }])), `${user}: shell prompt marks leave no text`);

    const wide = `see ${link('needle', { url: `${URL}/\u015b/\u4e2d` })} ${ESC}[31mred needle red${ESC}[0m end`;
    await save('wide.txt', `${wide}\n`);
    const found = await pty(['less', '-R', '-X', '+/needle', 'wide.txt'], { cwd, cols: 100, rows: 10, steps: [{ expect: 'wide\\.txt \\(END\\)' }, { write: 'q' }], ...as });
    assert.equal(found.status, 0, `${user}: search status=${found.status} failed=${JSON.stringify(found.failedStep)}`);
    const hit = `${ESC}[7mneedle${ESC}[27m`;
    assert.ok(
      found.out.includes(`see ${ESC}]8;;${URL}/\u015b/\u4e2d${ST}${hit}${ESC}]8;;${ST} ${ESC}[31mred ${hit}${ESC}[31m red${ESC}[0m end`),
      `${user}: a search match leaves the link as it is and restores the colour after it`,
    );
    const scrolled = await pty(['less', '-R', '-X', '-S', '-#8', 'wide.txt'], {
      cwd,
      cols: 100,
      rows: 10,
      steps: [{ expect: 'wide\\.txt \\(END\\)' }, { write: `${ESC})` }, { expect: 'dle' }, { sleepMs: 200 }, { write: 'q' }],
      ...as,
    });
    assert.equal(scrolled.status, 0, `${user}: scroll status=${scrolled.status} failed=${JSON.stringify(scrolled.failedStep)}`);
    assert.ok(scrolled.out.includes(`${ESC}]8;;${URL}/\u015b/\u4e2d${ST}le${ESC}]8;;${ST} ${ESC}[31mred needle red`), `${user}: a link scrolled sideways keeps its whole URL`);
  }
  console.log('links: with -R, less passes colours, bold and valid hyperlinks unchanged and shows invalid ones as text, and removes other OSC sequences, as root and as cone');
}
