const evaluate = (code) => `use strict; use warnings; use utf8; my @w; local $SIG{__WARN__} = sub { push @w, $_[0] }; my $r = eval q\u0001${code}\u0001; print defined $r ? $r : "died: $@"; print " warned: @w" if @w;`;

const ROWS = {
  goto: { code: 'my $i = 0; goto IN; while ($i < 1) { IN: $i++ } "jumped"', want: /^died: Use of "goto" to jump into a construct is no longer permitted/, what: 'goto into a loop is an error' },
  names: { code: '"x" =~ /(?<a\\x{24d3}>x)/ ? "matched" : "no"', want: /^died: /, what: 'a circled letter in a group name is an error' },
  words: { code: 'my @a = qw(a\\ b); scalar @a', want: /^2 warned: Possible attempt to escape whitespace in qw\(\) list/, what: 'a backslash before a space in qw() warns' },
  classes: { code: '"a" =~ / [ a # b ] /xx ? "matched" : "no"', want: /^matched warned: .*deprecated/, what: 'an unescaped # in a character class under /xx is deprecated' },
  order: { code: 'my ($first, $second); my $s = $first + $second; "sum"', want: /^sum warned: Use of uninitialized value \$first in addition[^]*\$second in addition/, what: 'warnings about two undefined operands come from left to right' },
  named: { code: 'use v5.44; no warnings "experimental"; sub f ($x, :$y = 5) { "$x$y" } f(1) . f(1, y => 2)', want: /^1512$/, what: 'signatures take named parameters' },
  unicode: { code: 'require Unicode::UCD; Unicode::UCD::UnicodeVersion()', want: /^17\.0\.0$/, what: 'Unicode is 17.0' },
};

export default async function (ctx) {
  const failed = [];
  for (const [name, { code, want, what }] of Object.entries(ROWS)) {
    const r = await ctx.run(['perl', '-CO', '-e', evaluate(code.replaceAll('\\x{24d3}', '\u24d3'))], { cwd: '/tmp' });
    const got = `${r.stdout.trim()}${r.status ? ` rc=${r.status} ${r.stderr}` : ''}`;
    if (!want.test(got)) failed.push({ name, line: `${name}: ${what}: ${got}` });
  }
  ctx.assert.equal(failed.length, 0, `failed rows: ${failed.map((f) => f.name).join(' ')}\n${failed.map((f) => f.line).join('\n')}`);
  console.log(`changes: what perl 5.44 changed: ${Object.keys(ROWS).join(' ')}`);
}
