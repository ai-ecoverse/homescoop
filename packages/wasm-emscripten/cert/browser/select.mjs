import { CALLS, GOOD, MORE, NO_PAUSE, NOW, PAUSED } from '../../test/select-programs.mjs';

const TRAP = /RuntimeError: memory access out of bounds/;

export default async function (ctx) {
  const { run, assert } = ctx;
  const lines = async (argv) => {
    const r = await run(argv);
    return [r.status, r.stdout.trim().split('\n'), r.stderr];
  };
  for (const name of [...CALLS.map((c) => `now-${c}`), 'mixed-select']) assert.deepEqual(await lines([name]), [0, GOOD, ''], `${name}: waits for a timeout and for a child, not when the pipe is ready`);
  assert.deepEqual(await lines(['now-select', 'more']), [0, MORE, ''], "select's other cases");
  assert.deepEqual(await lines(['before-select']), [0, NOW, ''], 'NEGATIVE: linked by the previous release, select returns at once');

  for (const [name, want, why] of [['now-pause', PAUSED, 'pause waits for the signal'], ['before-pause', NO_PAUSE, 'NEGATIVE: linked by a release before 6.0.9-36, pause returns at once']]) {
    const r = await run([name]);
    assert.deepEqual([r.status, r.stderr], [0, ''], why);
    assert.match(r.stdout, want, why);
  }

  for (const [name, fits, over] of [['now-deep', 40, 110], ['mixed-deep', 40, 110], ['now-deep-1m', 900, 1080]]) {
    assert.deepEqual(await lines([name, String(fits)]), [0, [`depth ${fits}: data intact`], ''], `${name}: ${fits} calls fit the stack`);
    const r = await run([name, String(over)]);
    assert.notEqual(r.status, 0, `${name}: ${over} calls overflow the stack: rc`);
    assert.match(r.stderr, TRAP, `${name}: ${over} calls overflow the stack: the program stops`);
    assert.equal(r.stdout, '', `${name}: ${over} calls overflow the stack: nothing runs after it`);
  }
  assert.deepEqual(await lines(['before-deep', '110']), [0, ['depth 110: data changed'], ''], 'NEGATIVE: linked by the previous release, an overflow changes the data and the program goes on');
  console.log(`select: ${CALLS.join(', ')} wait, and wake for a child; pause waits for a signal; select waits too in a program compiled by the previous release and linked by this one; an overflow stops the program, with the default stack and with -sSTACK_SIZE=1048576`);
}
