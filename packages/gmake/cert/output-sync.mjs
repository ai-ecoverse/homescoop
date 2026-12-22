import { workspace } from './restart.mjs';

const lines = (...l) => `${l.join('\n')}\n`;

const TARGETS = ['a', 'b', 'c'];
const PARTS = ['1 first', '1 last', '2 first', '2 last'];
const BIG = 12000;

const meet = (n) => `touch $@.${n}; n=0; until [ -e a.${n} ] && [ -e b.${n} ] && [ -e c.${n} ]; do n=$$((n+1)); if [ $$n -gt 400 ]; then echo "$@ ran alone" >&2; exit 1; fi; sleep 0.05; done`;
const step = (n) => `\t@echo "$@ out ${n} first"; echo "$@ err ${n} first" >&2; ${meet(n)}; echo "$@ out ${n} last"; echo "$@ err ${n} last" >&2`;

const MEETING = lines('.PHONY: all a b c', 'all: a b c', 'a b c:', step(1), step(2));

const FAILS = lines(
  '.PHONY: all good bad',
  'all: good bad',
  'good:',
  '\t@echo good out; echo good err >&2',
  '\t@echo good out 2',
  'bad:',
  '\t@echo bad out; echo bad err >&2; exit 3',
  '\t@echo never',
);

const TOP = lines('.PHONY: all x y', 'all: x y', 'x y:', '\t@$(MAKE) -C $@');

const LARGE = lines('.PHONY: all a b c', 'all: a b c', 'a b c:', `\t@seq -f "$@ %.0f" ${BIG}`, `\t@seq -f "$@ err %.0f" ${BIG} >&2`, '\t@echo "$@ end"');

const split = (text) => text.split('\n').slice(0, -1);
const expected = (stream) => TARGETS.flatMap((t) => PARTS.map((p) => `${t} ${stream} ${p}`));

function once({ assert }, what, got, want) {
  assert.deepEqual([...got].sort(), [...want].sort(), `${what}: every line once`);
}

function together({ assert }, what, got, group) {
  const at = got.indexOf(group[0]);
  assert.deepEqual(got.slice(at, at + group.length), group, `${what}: ${group[0]} and what follows it stay together: ${got.join(' | ')}`);
}

function groupsOf(mode, stream) {
  const of = (t, parts) => parts.map((p) => `${t} ${stream} ${p}`);
  if (mode === 'none') return [];
  if (mode === 'line') return TARGETS.flatMap((t) => [of(t, PARTS.slice(0, 2)), of(t, PARTS.slice(2))]);
  return TARGETS.map((t) => of(t, PARTS));
}

const MODES = ['none', 'line', 'target', 'recurse'];

async function grouped(w, mode) {
  const { assert, who, go, put } = w;
  const cwd = await put(`meeting-${mode}`, { Makefile: MEETING });
  const r = await go(['make', `-O${mode}`, '-j4'], { cwd });
  const what = `${who}: make -O${mode} -j4`;
  assert.equal(r.status, 0, `${what}: ${r.stdout}${r.stderr}`);
  for (const [stream, text] of [['out', r.stdout], ['err', r.stderr]]) {
    const got = split(text);
    once(w, `${what}, std${stream}`, got, expected(stream));
    for (const group of groupsOf(mode, stream)) together(w, `${what}, std${stream}`, got, group);
  }

  const both = await go(['bash', '-c', `set -o pipefail; rm -f ?.1 ?.2; make -O${mode} -j4 2>&1 | cat`], { cwd });
  assert.equal(both.status, 0, both.stdout);
  const got = split(both.stdout);
  once(w, `${what} 2>&1 | cat`, got, [...expected('out'), ...expected('err')]);
  if (mode === 'none') return;
  for (const t of TARGETS) {
    const mixed = (parts) => parts.flatMap((p) => [`${t} out ${p}`, `${t} err ${p}`]);
    for (const parts of mode === 'line' ? [PARTS.slice(0, 2), PARTS.slice(2)] : [PARTS]) together(w, `${what} 2>&1 | cat`, got, mixed(parts));
  }

  const file = await go(['bash', '-c', `rm -f ?.1 ?.2; make -O${mode} -j4 > log 2>&1 && cat log`], { cwd });
  once(w, `${what} > log 2>&1`, split(file.stdout), [...expected('out'), ...expected('err')]);
}

async function failing(w, mode) {
  const { assert, who, go, put } = w;
  const cwd = await put(`fails-${mode}`, { Makefile: FAILS });
  const r = await go(['make', '-k', `-O${mode}`, '-j4'], { cwd });
  const what = `${who}: make -k -O${mode} -j4 with a recipe that fails`;
  assert.equal(r.status, 2, `${what}: ${r.stdout}${r.stderr}`);
  once(w, `${what}, stdout`, split(r.stdout), ['good out', 'good out 2', 'bad out']);
  const err = split(r.stderr);
  const report = 'make: *** [Makefile:7: bad] Error 3';
  once(w, `${what}, stderr`, err, ['good err', 'bad err', report, "make: Target 'all' not remade because of errors."]);
  if (mode === 'target' || mode === 'recurse') together(w, `${what}, stderr`, err, ['bad err', report]);
}

async function recursive(w, mode) {
  const { assert, who, go, put } = w;
  const cwd = await put(`top-${mode}`, { Makefile: TOP });
  for (const dir of ['x', 'y']) await put(`top-${mode}/${dir}`, { Makefile: MEETING.replaceAll('$@ out', `${dir}: $@ out`).replaceAll('$@ err', `${dir}: $@ err`) });
  const r = await go(['make', `-O${mode}`, '-j6'], { cwd });
  const what = `${who}: make -O${mode} -j6 with two sub-makes`;
  assert.equal(r.status, 0, `${what}: ${r.stdout}${r.stderr}`);
  const out = split(r.stdout);
  const own = (text) => split(text).filter((l) => /^[xy]: /.test(l));
  for (const [stream, text] of [['out', r.stdout], ['err', r.stderr]]) {
    once(w, `${what}, std${stream}`, own(text), ['x', 'y'].flatMap((d) => expected(stream).map((l) => `${d}: ${l}`)));
    for (const d of ['x', 'y']) for (const group of groupsOf(mode, stream)) together(w, `${what}, std${stream}`, own(text), group.map((l) => `${d}: ${l}`));
  }
  const entering = (d) => `make[1]: Entering directory '${cwd}/${d}'`;
  const leaving = (d) => `make[1]: Leaving directory '${cwd}/${d}'`;
  const announced = mode === 'target' ? 3 : mode === 'line' ? 6 : 1;
  for (const d of ['x', 'y']) {
    assert.equal(out.filter((l) => l === entering(d)).length, announced, `${what}: ${d} is announced once per group: ${r.stdout}`);
    assert.equal(out.filter((l) => l === leaving(d)).length, announced, `${what}: ${d} is left once per group: ${r.stdout}`);
    if (mode !== 'recurse') continue;
    const all = out.slice(out.indexOf(entering(d)), out.indexOf(leaving(d)) + 1);
    assert.equal(all.length, 2 + expected('out').length, `${what}: all of ${d} stays together: ${r.stdout}`);
    assert.ok(all.slice(1, -1).every((l) => l.startsWith(`${d}: `)), `${what}: only ${d} is in its group: ${r.stdout}`);
  }
}

async function large(w, mode) {
  const { assert, who, go, put } = w;
  const cwd = await put(`large-${mode}`, { Makefile: LARGE });
  const r = await go(['make', `-O${mode}`, '-j4'], { cwd });
  const what = `${who}: make -O${mode} -j4 with ${BIG} lines per target`;
  assert.equal(r.status, 0, `${what}: ${r.stderr.slice(0, 500)}`);
  const count = (t, s = '') => Array.from({ length: BIG }, (_, i) => `${t}${s} ${i + 1}`);
  for (const [name, text, blocks] of [
    ['stdout', r.stdout, TARGETS.map((t) => [...count(t), `${t} end`])],
    ['stderr', r.stderr, TARGETS.map((t) => count(t, ' err'))],
  ]) {
    const got = split(text);
    assert.equal(got.length, blocks.flat().length, `${what}, ${name}: every line once`);
    if (mode === 'none') continue;
    for (const t of TARGETS) assert.equal(got.filter((l) => l.startsWith(`${t} `)).join('\n'), blocks[TARGETS.indexOf(t)].join('\n'), `${what}, ${name}: ${t}'s lines are complete and in order`);
    if (mode === 'line') continue;
    const order = got.map((l) => l[0]).filter((t, i, all) => t !== all[i - 1]);
    assert.equal(order.length, TARGETS.length, `${what}, ${name}: the lines of one target stay together: ${order.join(' ')}`);
  }
}

export default async function outputSync(ctx) {
  const { assert } = ctx;
  await ctx.addUser({ name: 'maker' });
  for (const { user, home } of [{ home: '/root/output-sync' }, { user: 'maker', home: '/home/maker/output-sync' }]) {
    const who = user ?? 'root';
    const dir = await ctx.run(['bash', '-c', 'mkdir -p "$0" && id -un', home], { cwd: '/', user });
    assert.equal(dir.stdout, `${who}\n`, `${who}: ${home}: ${dir.stderr}`);
    const w = workspace(ctx, { home, user, who });
    for (const mode of MODES) {
      await grouped(w, mode);
      await failing(w, mode);
      await recursive(w, mode);
      await large(w, mode);
    }
  }
}
