const rows = [
  ['$BASH_VERSION', 'the patch level is 20', 'echo "$BASH_VERSION"', '5.3.20(1)-release\n'],
  [
    'bash53-001',
    'in posix mode wait -n waits for the pid it is given, not for a process that ended before',
    'set -o posix; mapfile -t J < <(jobs -rp); (sleep 0.6; exit 5) & wait -n $!; echo "rc=$?"',
    'rc=5\n',
  ],
  [
    'bash53-002',
    '${ cmd; } keeps its output in a temporary file and leaves none behind',
    'mkdir t; export TMPDIR=$PWD/t; x=${ echo one; echo two; }; echo "[$x]"; TMPDIR=$PWD/none; y=${ echo three; }; echo "[$y]"; ls -A t /dev/shm',
    '[one\ntwo]\n[three]\n/dev/shm:\n\nt:\n',
  ],
  [
    'bash53-003',
    'a subscript inside a subscript works in arithmetic that also has a $ expansion',
    'a=(0 1 2); b=(0 1 2); i=2; x=0; ((i=$x,a[b[i]])); echo "rc=$? i=$i"; echo $(( $x + a[b[2]] ))',
    'rc=1 i=0\n2\n',
  ],
  [
    'bash53-005',
    'trap - INT in a background subshell gives SIGINT its default action back',
    '(trap - INT; kill -INT $BASHPID; echo no) & wait $!; echo "rc=$?"; (trap - INT; while :; do :; done) & sleep 0.3; kill -INT $!; wait $!; echo "rc=$?"',
    'rc=130\nrc=130\n',
  ],
  [
    'bash53-007',
    'a ${ cmd; } in a redirection leaves the redirections before it to their command',
    'echo hi >o1 2>${ echo o2; }; echo "o1=[$(<o1)]"; { echo hi; echo err >&2; } >o3 2>${ echo o4; }; echo "o3=[$(<o3)] o4=[$(<o4)]"',
    'o1=[hi]\no3=[hi] o4=[err]\n',
  ],
  [
    'bash53-008',
    "%q and $'...' quote multibyte, incomplete and control characters as before",
    "printf '%q\\n' $'a\\tb' $'\\xc3' $'\\xe2\\x82' 'é ü' $'é\\n' $'\\x7f'; s=$(printf 'é%.0s' {1..20000}); printf -v q %q \"$s\"; eval \"y=\\$'$s\\\\n'\"; echo \"${#q} ${#y}\"",
    "$'a\\tb'\n$'\\303'\n$'\\342\\202'\né\\ ü\n$'é\\n'\n$'\\177'\n20000 20001\n",
  ],
  [
    'bash53-010',
    'wait in an EXIT trap ends, in the shell that started the jobs and in a subshell that inherited them',
    'jobs=(); cleanup() { kill -- "${jobs[@]}" 2>/dev/null; wait; echo cleaned; }; sleep 0.4 & jobs+=($!); (trap cleanup EXIT; true); echo "sub=$?"; trap cleanup EXIT; for i in 1 2 3 4 5; do true & jobs+=($!); done',
    'cleaned\nsub=0\ncleaned\n',
  ],
  [
    'bash53-011, bash53-014',
    'a mapfile callback may unset the array mapfile fills; without a callback nothing changes',
    'cb() { unset a; }; mapfile -t -c 1 -C cb a < <(printf \'%s\\n\' 1 2 3); declare -p a; mapfile -t c < <(seq 5); echo "${#c[@]} ${c[*]}"',
    'declare -a a=([2]="3")\n5 1 2 3 4 5\n',
  ],
  [
    'bash53-011, bash53-014 reuse',
    'the same callback when it also makes a new array',
    'cb() { unset a; b=(xxxxxxxx yyyyyyyy zzzzzzz); }; mapfile -t -c 2 -C cb a < <(seq 6); declare -p a b',
    'declare -a a=([5]="6")\ndeclare -a b=([0]="xxxxxxxx" [1]="yyyyyyyy" [2]="zzzzzzz")\n',
  ],
  [
    'bash53-012',
    "a subshell killed right after it starts doesn't run its parent's EXIT trap",
    "trap 'echo exit' EXIT; for i in {1..10}; do (while :; do :; done) & kill -TERM $!; wait $!; printf '%s ' $?; done 2>/dev/null; trap - EXIT",
    '143 '.repeat(10),
  ],
  [
    'bash53-013',
    'read takes a line longer than its buffer',
    "s=$(printf 'x%.0s' {1..5000}); read -r y <<<\"$s\"; echo ${#y}; read -r -n 4000 y <<<\"$s\"; echo ${#y}",
    '5000\n4000\n',
  ],
];

export default async function (ctx) {
  const { run, assert, addUser } = ctx;
  const bad = [];
  for (const user of [undefined, 'cone']) {
    const who = user ?? 'root';
    const as = user ? { user } : {};
    if (user) await addUser({ name: user });
    for (const [i, [id, what, script, want]] of rows.entries()) {
      const cwd = `/tmp/official-${who}-${i}`;
      const made = await run(['mkdir', cwd], { cwd: '/tmp', ...as });
      assert.equal(made.status, 0, made.stderr);
      const r = await run(['bash', '-c', script], { cwd, ...as });
      if (r.status !== 0 || r.stdout !== want || r.stderr !== '') {
        bad.push(`${id} (${who}): ${what}: rc ${r.status} ${JSON.stringify(r.stdout)}${r.stderr ? ` stderr ${JSON.stringify(r.stderr.slice(0, 200))}` : ''}; GNU bash 5.3.20 gives rc 0 ${JSON.stringify(want)}`);
      }
    }
  }
  assert.equal(bad.length, 0, `${bad.length} of ${rows.length * 2} rows differ from GNU bash 5.3.20:\n${bad.join('\n')}`);
  console.log(`official-patches: ${rows.length} rows for bash53-001 to bash53-015 give what GNU bash 5.3.20 gives, as root and as cone`);
}
