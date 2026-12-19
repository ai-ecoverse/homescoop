export default async function (ctx) {
  const { run, pty, assert } = ctx;
  const lines = 'false | true; echo "a=[${PIPESTATUS[*]}]"; (exit 3) | (exit 4) | true; echo "b=[${PIPESTATUS[*]}]"; true; echo "c=[${PIPESTATUS[*]}]"; false | true; (echo "d=[${PIPESTATUS[*]}]")';
  const want = 'a=[1 0]\nb=[3 4 0]\nc=[0]\nd=[1 0]\n';
  for (const first of ['', 'x=${ :; }; ']) {
    const r = await run(['bash', '-c', `${first}${lines}`], { cwd: '/tmp' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, want, `bash -c '${first}…': PIPESTATUS after each pipeline; when a \${ :; } function substitution is the shell's first command, GNU bash 5.3 leaves PIPESTATUS empty for good (a=[] b=[] c=[] d=[]): ${JSON.stringify(r.stdout)}`);
  }

  for (const env of [{}, { PROMPT_COMMAND: ':' }]) {
    const steps = [{ expect: '[$#] ' }];
    for (const [k, cmd] of [
      ['a', 'false | true'],
      ['b', '(exit 3) | (exit 4) | true'],
      ['c', 'true'],
    ]) {
      steps.push({ write: `${cmd}; echo "${k}=[\${PIPESTATUS[*]}]"\r` }, { expect: `\\]"\r\n` }, { expect: `${k}=\\[.*\\]\r\n`, timeoutMs: 5000 }, { expect: '[$#] ', timeoutMs: 5000 });
    }
    steps.push({ write: 'false | true; (echo "d=[${PIPESTATUS[*]}]")\r' }, { expect: '\\)\r\n' }, { expect: 'd=\\[.*\\]\r\n', timeoutMs: 5000 }, { expect: '[$#] ', timeoutMs: 5000 }, { write: 'exit 0\r' });
    const t = await pty(['bash', '--norc', '-i'], { env, steps, timeoutMs: 10000 });
    const label = env.PROMPT_COMMAND ? 'PROMPT_COMMAND=: bash --norc -i' : 'bash --norc -i';
    assert.ok(!t.failedStep, `${label}: step ${JSON.stringify(t.failedStep)}\n${JSON.stringify(t.out.slice(-400))}`);
    const got = (t.out.match(/^[abcd]=\[[^\]]*\]\r$/gm) ?? []).map((l) => l.trimEnd()).join('\n') + '\n';
    assert.equal(got, want, `${label}: PIPESTATUS after each pipeline; under PROMPT_COMMAND GNU bash 5.3 leaves it empty for good (a=[] b=[] c=[] d=[]): ${JSON.stringify(t.out.slice(-600))}`);
    assert.equal(t.status, 0, `${label}: exit ${t.status}`);
  }
  console.log('pipestatus: PIPESTATUS is 1 0, 3 4 0, 0 and, in a subshell, 1 0 in bash -c, after a first ${ :; }, in bash -i and in bash -i under PROMPT_COMMAND=:');
}
