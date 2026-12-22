const on = '\x1b[?2004h';
const off = '\x1b[?2004l\r';
const accepted = (prompt, line) => `${on}${prompt}${line}\r\n${off}`;
const bye = 'exit\r\n';
const back = (n) => '\b'.repeat(n);
const euro = '€ \x1b[0m';
const green = '\x1b[32m0123456789012345678901234567890123456789012345\x1b[0m> ';
const ins = '\x1b[94;1m(ins)\x1b[0m$ ';
const cmd = '\x1b[35;1m(cmd)\x1b[0m$ ';

export const viPrompt = [
  'set editing-mode vi',
  'set show-mode-in-prompt on',
  'set vi-ins-mode-string "\\1\\e[94;1m\\2(ins)\\1\\e[0m\\2"',
  'set vi-cmd-mode-string "\\1\\e[35;1m\\2(cmd)\\1\\e[0m\\2"',
  '',
].join('\n');

export const ttyRows = [
  {
    id: 'bash53-009',
    what: 'a ^C during a reverse i-search drops the search, and the next line runs',
    steps: [
      { expect: '\\$ ' },
      { write: 'echo one\r' },
      { expect: 'one\r\n\x1b\\[\\?2004h\\$ ' },
      { write: '\x12' },
      { expect: "search\\)`': " },
      { write: 'ech' },
      { expect: "h': " },
      { sleepMs: 200, write: '\x03' },
      { expect: '\\^C[^$]*\\$ ' },
      { sleepMs: 200, write: 'echo two\r' },
      { expect: 'two\r\n[^$]*\\$ ' },
      { write: 'exit 0\r' },
    ],
    want: `${accepted('$ ', 'echo one')}one\r\n${on}$ \r(reverse-i-search)\`': \b\b\be': echo on\x1b[7me\x1b[27m${back(11)}c': \x1b[7mec\x1b[27mho one${back(11)}\x1b[1@h': \x1b[7mech\x1b[27m\b\b\b\r$ echo one\x1b[K\r\x1b[C\x1b[C^C${off}${on}${off}\r\n${accepted('$ ', 'echo two')}two\r\n${accepted('$ ', 'exit 0')}${bye}`,
  },
  {
    id: 'bash53-017',
    what: 'a prompt with a multibyte character and an escape sequence is drawn once, after output without a newline',
    steps: [
      { expect: '\\$ ' },
      { write: "PS1='€ \\[\\e[0m\\]'\r" },
      { expect: '€ \x1b\\[0m' },
      { sleepMs: 200, write: 'echo -n test\r' },
      { expect: '\rtest[^€]*€ \x1b\\[0m' },
      { sleepMs: 200, write: 'exit 0\r' },
    ],
    want: `${accepted('$ ', "PS1='€ \\[\\e[0m\\]'")}${accepted(euro, 'echo -n test')}test${accepted(euro, 'exit 0')}${bye}`,
  },
  {
    id: 'bash53-018 vi',
    what: 'the vi mode string is drawn whole when Escape changes it after a paste that ends in a newline',
    inputrc: viPrompt,
    steps: [
      { expect: '\\$ ' },
      { write: '\x1b[200~testing\ntesting\n\x1b[201~' },
      { expect: 'testing[^t]*testing' },
      { sleepMs: 300, write: '\x1b' },
      { expect: '\\(?cmd\\)' },
      { sleepMs: 300, write: '\x03' },
      { expect: '\\^C' },
      { sleepMs: 300, write: 'exit 0\r' },
    ],
    want: `${on}${ins}\x1b[7mtesting\x1b[27m\r\n\r\x1b[7mtesting\x1b[27m\r\n\r\x1b[A\x1b[A${cmd}testing\r\n\rtesting^C\r\n\r${off}${on}${off}\r\n${accepted(ins, 'exit 0')}${bye}`,
  },
  {
    id: 'bash53-020',
    what: 'a wider terminal leaves the cursor at the end of a prompt that used to wrap',
    cols: 40,
    steps: [
      { expect: '\\$ ' },
      { write: "PS1='\\[\\e[32m\\]0123456789012345678901234567890123456789012345\\[\\e[0m\\]> '\r" },
      { expect: '\\?2004h[^>]*> ' },
      { sleepMs: 300, resize: [100, 24] },
      { expect: '45\x1b\\[0m> ' },
      { sleepMs: 300, write: 'echo two\r' },
      { expect: 'two\r\n[^>]*> ' },
      { sleepMs: 200, write: 'exit 0\r' },
    ],
    want: `${accepted('$ ', "PS1='\\[\\e[32m\\]0123456789012345678901234567890123456789012345\\[\\e[0m\\]> '")}${on}${green}\r\x1b[K\r\x1b[A\x1b[K\r${green}echo two\r\n${off}two\r\n${accepted(green, 'exit 0')}${bye}`,
  },
  {
    id: 'history and completion',
    what: 'Tab, the arrow keys, ^A, ^E, ^U and ! history expansion',
    steps: [
      { expect: '\\$ ' },
      { write: 'echo al\t' },
      { expect: 'pha' },
      { sleepMs: 200, write: '\t\t' },
      { expect: 'alpha1 +alpha2[^$]*\\$ echo alpha' },
      { sleepMs: 200, write: '1\r' },
      { expect: '\ralpha1\r\n[^$]*\\$ ' },
      { sleepMs: 200, write: 'echo b\r' },
      { expect: '\rb\r\n[^$]*\\$ ' },
      { sleepMs: 200, write: '\x1b[A' },
      { expect: 'echo b' },
      { sleepMs: 200, write: '\x1b[A' },
      { expect: 'lpha1' },
      { sleepMs: 200, write: '\x1b[B' },
      { sleepMs: 300, write: '\x01x\x05 c\x15' },
      { sleepMs: 300, write: '!ech:0 z\r' },
      { expect: 'echo z\r\nz\r\n[^$]*\\$ ' },
      { sleepMs: 200, write: 'exit 0\r' },
    ],
    want: `${on}$ echo al\x07pha\x07\r\nalpha1  alpha2  \r\n$ echo alpha1\r\n${off}alpha1\r\n${accepted('$ ', 'echo b')}b\r\n${on}$ echo b\balpha1${back(6)}b\x1b[K\r\x1b[C\x1b[C\x1b[1@x${'\x1b[C'.repeat(6)} c\r\x1b[C\x1b[C\x1b[K!ech:0 z\r\n${off}echo z\r\nz\r\n${accepted('$ ', 'exit 0')}${bye}`,
  },
];
