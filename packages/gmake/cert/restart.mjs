const lines = (...l) => `${l.join('\n')}\n`;

const PARSE = '$(info parse $(or $(MAKE_RESTARTS),0): pid $(shell echo $$PPID), $(CURDIR), $(MAKEFLAGS), $(firstword $(MAKEFILE_LIST)))';

const REPRO = lines('all:', '\t@echo all in $(V)', 'Makefile: src', '\t@echo remake; cp src Makefile');

const INCLUDED = lines(
  PARSE,
  'all:',
  '\t@echo "deps $(DEPS), X $(X), FOO $$FOO, MAKE_RESTARTS $${MAKE_RESTARTS-unset}, level $$MAKELEVEL"',
  '\t@cat; exit $(RC)',
  '-include deps.mk',
  'deps.mk: list',
  '\t@echo gen; echo "DEPS := $$(cat list)" > $@',
);

const MEET = "\t@touch $@.started; n=0; until [ -e $(OTHER).started ]; do n=$$((n+1)); if [ $$n -gt 200 ]; then echo \"$@ ran alone\" >&2; exit 1; fi; sleep 0.05; done; echo '$@ := met' > $@";

const PARALLEL = lines(
  PARSE,
  '.PHONY: all',
  'all: c d',
  '\t@echo "a $(a), b $(b)"; cat c d',
  '-include deps.mk',
  'deps.mk: a b',
  '\t@cat a b > $@; echo gen',
  'a: OTHER = b',
  'b: OTHER = a',
  'c: OTHER = d',
  'd: OTHER = c',
  'a b c d:',
  MEET,
);

const RECURSE = lines('all:', '\t@$(MAKE) -C sub');

const FAILS = lines(PARSE, 'all:', '\t@echo all', 'Makefile: src', '\t@echo remake; exit 3');

const FAILS_INCLUDE = lines(PARSE, 'all:', '\t@echo all', 'include deps.mk', 'deps.mk:', '\t@echo gen; exit 3');

const SAME = lines(PARSE, '$(if $(filter 5,$(MAKE_RESTARTS)),$(error make never stops restarting))', 'all:', '\t@echo all', 'Makefile: FORCE', '\t@echo check', 'FORCE:');

const INTERRUPT = lines(
  PARSE,
  'all:',
  '\t@echo "running $(DEPS)"; sleep 30; echo survived',
  '-include deps.mk',
  'deps.mk:',
  '\t@echo "DEPS := one" > $@',
);

function parses(stdout) {
  return [...stdout.matchAll(/^parse (\d+): pid (\d+), (.*?), (.*), (\S+)$/gm)].map(([, restarts, pid, cwd, flags, file]) => ({ restarts, pid, cwd, flags, file }));
}

const rest = (stdout) => stdout.replace(/^parse .*\n/gm, '');

export function workspace({ run, assert }, { home, user, who }) {
  const go = (argv, o = {}) => run(argv, { cwd: home, user, ...o });
  return {
    assert,
    who,
    home,
    user,
    go,
    async put(dir, files) {
      for (const [name, text] of Object.entries(files)) {
        const r = await go(['bash', '-c', 'mkdir -p "$1" && cat > "$1/$2"', 'put', `${home}/${dir}`, name], { stdin: text });
        assert.equal(r.status, 0, `${who}: ${dir}/${name}: ${r.stderr}`);
      }
      return `${home}/${dir}`;
    },
  };
}

function restarted({ assert, who }, stdout, what, { samePid = true } = {}) {
  const [first, second, ...more] = parses(stdout);
  assert.ok(first && second && more.length === 0, `${who}: ${what}: make reads its makefiles twice: ${stdout}`);
  assert.deepEqual([first.restarts, second.restarts], ['0', '1'], `${who}: ${what}: MAKE_RESTARTS is unset, then 1`);
  if (samePid) assert.equal(second.pid, first.pid, `${who}: ${what}: make keeps its pid`);
  assert.equal(second.cwd, first.cwd, `${who}: ${what}: make is in the same directory`);
  assert.equal(second.flags, first.flags, `${who}: ${what}: MAKEFLAGS is the same`);
  assert.equal(second.file, first.file, `${who}: ${what}: make reads the same makefile`);
  return second;
}

export async function repro({ assert, who, go, put }) {
  const cwd = await put('repro', { src: REPRO });
  const old = await go(['bash', '-c', 'cp src Makefile; echo V=1 >> src; sleep 0.1; touch src'], { cwd });
  assert.equal(old.status, 0, old.stderr);
  const r = await go(['make'], { cwd });
  assert.equal(r.status, 0, `${who}: make remakes its Makefile and starts again: rc ${r.status}, stdout: ${r.stdout}, stderr: ${r.stderr}`);
  assert.equal(r.stdout, 'remake\nall in 1\n', `${who}: the new Makefile's rules run`);
  assert.equal(r.stderr, '');
  const again = await go(['make'], { cwd });
  assert.deepEqual([again.status, again.stdout, again.stderr], [0, 'all in 1\n', ''], `${who}: a second make remakes nothing`);
}

export async function included(w, { samePid = true } = {}) {
  const { assert, who, go, put } = w;
  const cwd = await put('included/sub', { Makefile: INCLUDED, list: 'one\n' });
  const r = await go(['bash', '-c', 'FOO=bar exec make -k -C included/sub X=1 RC=0'], { stdin: 'from stdin\n' });
  assert.equal(r.status, 0, `${who}: -include deps.mk with a rule for it: rc ${r.status}: ${r.stdout}${r.stderr}`);
  const now = restarted(w, r.stdout, 'an included file', { samePid });
  assert.equal(now.cwd, cwd, `${who}: -C applies once`);
  assert.equal(now.flags, 'k -- RC=0 X=1', `${who}: the options and variables of the command line`);
  assert.equal(
    rest(r.stdout),
    lines(`make: Entering directory '${cwd}'`, 'gen', 'deps one, X 1, FOO bar, MAKE_RESTARTS unset, level 1', 'from stdin', `make: Leaving directory '${cwd}'`),
    `${who}: the environment and stdin reach the recipe, and the directory is announced once`,
  );
  assert.equal(r.stderr, '');

  const same = await go(['make', 'RC=0'], { cwd });
  assert.equal(same.status, 0, same.stderr);
  assert.equal(parses(same.stdout).length, 1, `${who}: an up-to-date deps.mk needs no restart: ${same.stdout}`);

  const stale = await go(['bash', '-c', 'sleep 0.1; echo two > list; exec make RC=3'], { cwd });
  restarted(w, stale.stdout, 'a stale included file', { samePid });
  assert.equal(stale.status, 2, `${who}: a recipe that fails after the restart is rc 2: ${stale.stdout}${stale.stderr}`);
  assert.match(stale.stdout, /^deps two, X , /m, `${who}: the new deps.mk is read`);
  assert.equal(stale.stderr, 'make: *** [Makefile:4: all] Error 3\n');

  const piped = await go(['make', '-f', '-', 'RC=0'], { cwd: await put('stdin', { list: 'one\n' }), stdin: INCLUDED });
  assert.equal(piped.status, 0, `${who}: make -f -: ${piped.stdout}${piped.stderr}`);
  const { file } = restarted(w, piped.stdout, 'a makefile from stdin', { samePid });
  assert.match(file, /^\/tmp\/Gm\w+$/, `${who}: make keeps stdin's makefile in a temporary file`);
  assert.match(piped.stdout, /^deps one, /m);
  assert.equal(piped.stderr, '');
  const left = await go(['test', '-e', file]);
  assert.equal(left.status, 1, `${who}: ${file} is removed after the restart`);
}

export async function parallel(w, { styles = ['fifo', 'pipe'], samePid = true } = {}) {
  const { assert, who, go, put } = w;
  for (const style of styles) {
    const how = style === 'fifo' ? [] : [`--jobserver-style=${style}`];
    const cwd = await put(`parallel-${style}`, { Makefile: PARALLEL });
    const r = await go(['make', '-j4', ...how], { cwd });
    assert.equal(r.status, 0, `${who}: a remake under -j4 (${style}): rc ${r.status}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, '', `${who}: ${style}: no jobserver warning, no missing token`);
    restarted(w, r.stdout, `-j4 (${style})`, { samePid });
    assert.equal(rest(r.stdout), 'gen\na met, b met\nc := met\nd := met\n', `${who}: ${style}: a and b ran at once before the restart, c and d after it`);

    const top = await put(`jobserver-${style}`, { Makefile: RECURSE });
    await put(`jobserver-${style}/sub`, { Makefile: PARALLEL });
    const s = await go(['make', '-j2', ...how], { cwd: top });
    assert.equal(s.status, 0, `${who}: a sub-make remakes its makefile (${style}): rc ${s.status}: ${s.stdout}${s.stderr}`);
    assert.equal(s.stderr, '', `${who}: ${style}: the restarted sub-make has its parent's jobserver`);
    const { flags } = restarted(w, s.stdout, `a sub-make with a ${style} jobserver`, { samePid });
    const auth = (style === 'fifo' ? /--jobserver-auth=fifo:(\/tmp\/GMfifo\d+)/ : /--jobserver-auth=(\d+,\d+)/).exec(flags);
    assert.ok(auth, `${who}: a ${style} jobserver: ${flags}`);
    assert.match(s.stdout, /^a met, b met\nc := met\nd := met$/m, `${who}: ${style}: the sub-make ran two jobs at a time before and after the restart: ${s.stdout}`);
    if (style === 'fifo') {
      const fifo = await go(['test', '-e', auth[1]]);
      assert.equal(fifo.status, 1, `${who}: the top make removes ${auth[1]}`);
    }
  }
}

export async function failing({ assert, who, go, put }) {
  const cwd = await put('fails', { Makefile: FAILS });
  await go(['bash', '-c', 'sleep 0.1; touch src'], { cwd });
  const r = await go(['make'], { cwd });
  assert.equal(r.status, 2, `${who}: a rule for Makefile that fails: ${r.stdout}${r.stderr}`);
  assert.equal(r.stderr, 'make: *** [Makefile:5: Makefile] Error 3\n');
  assert.equal(rest(r.stdout), 'remake\n', `${who}: make stops before all`);
  assert.equal(parses(r.stdout).length, 1, `${who}: no restart after a failed remake`);

  const inc = await go(['make'], { cwd: await put('fails-include', { Makefile: FAILS_INCLUDE }) });
  assert.equal(inc.status, 2, `${who}: a rule for an included file that fails: ${inc.stdout}${inc.stderr}`);
  assert.equal(inc.stderr, 'Makefile:4: deps.mk: No such file or directory\nmake: *** [Makefile:6: deps.mk] Error 3\n');
  assert.equal(rest(inc.stdout), 'gen\n');
}

export async function unchanged({ assert, who, go, put }) {
  const cwd = await put('unchanged', { Makefile: SAME });
  for (const argv of [['make'], ['make', '-B']]) {
    const r = await go(argv, { cwd });
    assert.equal(r.status, 0, `${who}: ${argv.join(' ')}, Makefile's rule always runs and changes nothing: ${r.stdout}${r.stderr}`);
    assert.equal(rest(r.stdout), 'check\nall\n', `${who}: the rule runs once`);
    assert.equal(parses(r.stdout).length, 1, `${who}: make doesn't restart`);
    assert.equal(r.stderr, '');
  }
}

export async function interrupt({ assert, who, put, home, user }, pty, { report = 'Interrupt' } = {}) {
  await put('interrupt', { Makefile: INTERRUPT });
  for (const args of [[], ['-j4']]) {
    const argv = ['bash', '-c', 'rm -f deps.mk; exec make "$@"', 'make', ...args];
    const r = await pty(argv, { cwd: `${home}/interrupt`, user, steps: [{ expect: 'running one', sleepMs: 300, write: '\x03' }], timeoutMs: 20000 });
    const what = `${who}: ^C in a restarted ${['make', ...args].join(' ')}`;
    assert.equal(r.status, 130, `${what}: rc ${r.status}: ${r.out}`);
    assert.match(r.out, /^parse 1: /m, `${what}: it had restarted`);
    assert.ok(r.out.includes(`make: *** [Makefile:3: all] ${report}\r\n`), `${what}: ${r.out}`);
    assert.doesNotMatch(r.out, /^survived/m, what);
  }
}

export default async function restart(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'maker' });
  for (const { user, home } of [{ home: '/root/restart' }, { user: 'maker', home: '/home/maker/restart' }]) {
    const who = user ?? 'root';
    const dir = await ctx.run(['bash', '-c', 'mkdir -p "$0" && id -un', home], { cwd: '/', user });
    assert.equal(dir.stdout, `${who}\n`, `${who}: ${home}: ${dir.stderr}`);
    const w = workspace(ctx, { home, user, who });
    await repro(w);
    await included(w);
    await parallel(w);
    await failing(w);
    await unchanged(w);
    await interrupt(w, ctx.pty);
  }
}
