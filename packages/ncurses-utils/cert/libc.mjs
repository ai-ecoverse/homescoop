const ENTRY = 'GgEfAAIAAwCLAB8AaHNwcm9nfGFuIGVudHJ5IHdpdGggYSBwcm9ncmFtAAABAFAA//8YAP////8AAP//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////AgD//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////wgA/////////////////////////////////////w4ADQA8aXMyPgA8cnMyPgBlY2hvIHByb2dyYW0gcmFuAA==';
const NOTICES = 'node_modules/@ai-ecoverse/wasm-ncurses-utils/THIRD-PARTY-NOTICES.md';
const env = { TERMINFO: '/tmp/hsprog', TERM: 'hsprog' };

export default async function (ctx) {
  const { run, pty, read, write, assert } = ctx;
  const go = async (argv, e) => {
    const r = await run(argv, { cwd: '/tmp', env: e });
    return [r.stdout, r.stderr, r.status];
  };
  await write('tmp/hsprog/h/hsprog', Buffer.from(ENTRY, 'base64'));
  for (const [argv, text] of [[['tput', 'init'], '<is2>'], [['reset'], '<rs2>']]) {
    const r = await pty(argv, { cwd: '/tmp', env });
    assert.equal(r.status, 0, `${argv.join(' ')}: ${JSON.stringify(r.out)}`);
    assert.ok(/program ran\r?\n/.test(r.out), `${argv.join(' ')} runs the entry's program (iprog) through system(): ${JSON.stringify(r.out)}`);
    assert.ok(r.out.includes(text), `${argv.join(' ')} sends ${text}: ${JSON.stringify(r.out)}`);
  }
  const xterm = { TERM: 'xterm-256color' };
  assert.deepEqual(await go(['tput', 'cup', '23', '79'], xterm), ['\x1b[24;80H', '', 0], 'tput cup');
  assert.deepEqual(await go(['tput', 'setaf', '208'], xterm), ['\x1b[38;5;208m', '', 0], 'tput setaf 208, a parameter string with conditions');
  assert.deepEqual(await go(['tput', 'longname'], xterm), ['xterm with 256 colors', '', 0], 'tput longname');
  const heading = /^## (Emscripten \S+)/m.exec(await read(NOTICES))?.[1];
  assert.ok(heading === 'Emscripten 6.0.9', `THIRD-PARTY-NOTICES.md names ${heading}, not 6.0.9`);
  console.log(`tput init and reset run a program through system(); tput cup, setaf 208 and longname; ${heading}`);
}
