export const show = (r) => {
  const out = r.stdout.split('\n').filter(Boolean);
  const err = r.stderr.split('\n').filter(Boolean).map((l) => `stderr: ${l.replace(/^(bash: line \d+:) +\d+ /, '$1 PID ').replace(/ {2,}/g, ' ')}`);
  return [...out, ...err].join(' | ');
};

export function rows(ctx) {
  const { run, assert } = ctx;
  return async (who, user, script, want) => {
    const r = await run(['bash', '-c', script], { cwd: '/tmp', ...(user && { user }) });
    const got = show(r);
    assert.equal(got, want, `${who}: ${script} -> ${got}; want ${want}`);
    return r;
  };
}
