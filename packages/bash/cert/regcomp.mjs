const long = {
  id: 'long pattern',
  what: "a followed by 2^18 question marks is a valid pattern in musl's current regcomp",
  script: 'q=?; for i in {1..18}; do q+=$q; done; re=a$q; [[ a =~ $re ]]; echo "rc=$? ${#BASH_REMATCH[0]}"; while read -r k v _; do [[ $k == VmSize: ]] && echo "kB=$v"; done </proc/$$/status; :',
};

const m = 'm() { [[ $1 =~ $2 ]]; echo "rc=$? n=${#BASH_REMATCH[@]}${BASH_REMATCH[*]+ <$(IFS="|"; echo "${BASH_REMATCH[*]}")>}"; }; ';

const rows = [
  ['groups', "m 2025-12-22 '([0-9]+)-([0-9]+)-([0-9]+)'; m abab '(a(b))+'; m b '(a)?b'; m abcd '((a)(b(c)))(d)'", 'rc=0 n=4 <2025-12-22|2025|12|22>\nrc=0 n=3 <abab|ab|b>\nrc=0 n=2 <b|>\nrc=0 n=6 <abcd|abc|a|bc|c|d>\n'],
  ['a literal, quoted and unquoted', 're="a.c"; [[ abc =~ $re ]]; echo $?; [[ abc =~ "$re" ]]; echo $?; [[ a.c =~ "$re" ]]; echo "$? ${BASH_REMATCH[0]}"', '0\n1\n0 a.c\n'],
  ['no match empties BASH_REMATCH', "m abc '(b)'; m abc '(x)'", 'rc=0 n=2 <b|b>\nrc=1 n=0\n'],
  ['alternation', "m foobar '(foo|foobar)'; m cab 'a|b|c'; m b '(a|b)(c|)'; m xyz '(x|y|z){3}'", 'rc=0 n=2 <foobar|foobar>\nrc=0 n=1 <c>\nrc=0 n=3 <b|b|>\nrc=0 n=2 <xyz|z>\n'],
  ['classes', "m 'aZ9_ \t' '[[:lower:]][[:upper:]][[:digit:]]_[[:space:]][[:blank:]]'; m a-b '[^[:alnum:]]'; m ']' '[]]'; m x-y '[a-]'; m g '[^a-f]'; m '\\' '[\\]'", 'rc=0 n=1 <aZ9_ \t>\nrc=0 n=1 <->\nrc=0 n=1 <]>\nrc=0 n=1 <->\nrc=0 n=1 <g>\nrc=0 n=1 <\\>\n'],
  ['repetition', `m aaaa '^a{2,3}'; m aaaa '^a{2}$'; m aaaa '^a{2,}$'; m '' '^a{0,1}$'; m ababab '^(ab){3}$'; m aab 'a*b+c?'; printf -v s 'a%.0s' {1..255}; [[ $s =~ ^a{255}$ ]]; echo $?; [[ a$s =~ ^a{255}$ ]]; echo $?`, 'rc=0 n=1 <aaa>\nrc=1 n=0\nrc=0 n=1 <aaaa>\nrc=0 n=1 <>\nrc=0 n=2 <ababab|ab>\nrc=0 n=1 <aab>\n0\n1\n'],
  ['anchors', `m foobar '^foo'; m foobar 'bar$'; m foobar '^bar'; m $'a\\nb' '^b'; m $'a\\nb' 'a.b'; m '' '^$'; m 'a^b' 'a\\^b'`, 'rc=0 n=1 <foo>\nrc=0 n=1 <bar>\nrc=1 n=0\nrc=1 n=0\nrc=0 n=1 <a\nb>\nrc=0 n=1 <>\nrc=0 n=1 <a^b>\n'],
  ['nocasematch', `shopt -s nocasematch; m HeLLo '^(hel+)O$'; m Q '[a-z]'; m É é; shopt -u nocasematch; m HELLO hello`, 'rc=0 n=2 <HeLLo|HeLL>\nrc=0 n=1 <Q>\nrc=0 n=1 <É>\nrc=1 n=0\n'],
  ['invalid patterns', String.raw`for re in '(a' '[a' '[[:nope:]]' 'a{2,1}' 'a{,2}' 'a{256}' 'a{x}' '[b-a]' '*a' 'a\'; do [[ a =~ $re ]]; echo "$re $?"; done 2>&1; for re in 'a)' 'a**' '()' 'a||b'; do [[ a =~ $re ]]; echo "$re $?"; done`, 'bash: line 1: [[: invalid regular expression `(a\': Missing \')\'\n(a 2\nbash: line 1: [[: invalid regular expression `[a\': Missing \']\'\n[a 2\nbash: line 1: [[: invalid regular expression `[[:nope:]]\': Unknown character class name\n[[:nope:]] 2\nbash: line 1: [[: invalid regular expression `a{2,1}\': Invalid contents of {}\na{2,1} 2\nbash: line 1: [[: invalid regular expression `a{,2}\': Invalid contents of {}\na{,2} 2\nbash: line 1: [[: invalid regular expression `a{256}\': Invalid contents of {}\na{256} 2\nbash: line 1: [[: invalid regular expression `a{x}\': Invalid contents of {}\na{x} 2\nbash: line 1: [[: invalid regular expression `[b-a]\': Invalid character range\n[b-a] 2\nbash: line 1: [[: invalid regular expression `*a\': Repetition not preceded by valid expression\n*a 2\nbash: line 1: [[: invalid regular expression `a\\\': Trailing backslash\na\\ 2\na) 1\na** 0\n() 0\na||b 0\n'],
  ['UTF-8', `m 'naïve €5' '(.)ve (€)([0-9])'; m éà '^..$'; m Ü '[Ä-Ü]'; m 日本語 '日(.)語'; m é '[[:alpha:]]'; m 😀 '^.$'; LC_ALL=C; m é '^.$'`, 'rc=0 n=4 <ïve €5|ï|€|5>\nrc=0 n=1 <éà>\nrc=0 n=1 <Ü>\nrc=0 n=2 <日本語|本>\nrc=0 n=1 <é>\nrc=0 n=1 <😀>\nrc=1 n=0\n'],
  ['a loop of matches', "s='k1=v1,k2=v2,k3=v3'; while [[ $s =~ ^([^=]+)=([^,]*),?(.*)$ ]]; do echo \"${BASH_REMATCH[1]} ${BASH_REMATCH[2]}\"; s=${BASH_REMATCH[3]}; done; for ((i=0,n=0; i<2000; i++)); do [[ x$i =~ ^x([0-9]*[05])$ ]] && ((n++)); done; echo $n", 'k1 v1\nk2 v2\nk3 v3\n400\n'],
];

export default async function (ctx) {
  const { run, assert, kernel } = ctx;
  const bad = [];
  const check = (id, want, got, r) => {
    if (r.status !== 0 || got !== want || r.stderr !== '') bad.push(`${id}: rc ${r.status} ${JSON.stringify(got.slice(0, 600))}${r.stderr ? ` stderr ${JSON.stringify(r.stderr.slice(0, 120))}` : ''}; want rc 0 ${JSON.stringify(want)}`);
  };
  for (const [id, script, want] of rows) {
    const r = await run(['bash', '-c', m + script], { cwd: '/tmp' });
    check(id, want, r.stdout, r);
  }
  const from = Date.now();
  const r = await run(['bash', '-c', long.script], { cwd: '/tmp' });
  const ms = Date.now() - from;
  const kB = /^kB=(\d+)$/m.exec(r.stdout)?.[1];
  check(`${long.id}: ${long.what}`, 'rc=0 1\n', r.stdout.replace(/^kB=.*\n/m, ''), r);
  assert.equal(bad.length, 0, `${bad.length} of ${rows.length + 1} rows differ:\n${bad.join('\n')}`);
  console.log(`regcomp: ${rows.length + 1} rows of [[ =~ ]] pass on slicc-kernel ${kernel.version}; the long pattern took ${ms} ms and left bash at ${kB} kB`);
}
