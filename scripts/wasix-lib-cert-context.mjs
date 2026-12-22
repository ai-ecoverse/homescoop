import assert from 'node:assert/strict';

export function probeContext(kernel) {
  return {
    assert,
    run: (argv, o = {}) =>
      kernel.run(argv, { cwd: o.cwd || '/home', env: o.env || {}, stdin: o.stdin, ...(o.user !== undefined && { user: o.user }) }),
    addUser: (user) => kernel.users.add(user),
  };
}
