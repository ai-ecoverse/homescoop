import { spin, trapRows } from './lib/trap-probe.mjs';

export default async function (ctx) {
  await trapRows(ctx, [
    ['ignore', `echo before; trap "" TERM; ${spin}; echo after`, { at: 'before\n', out: 'before\nafter\n', status: 0, signal: null, hung: false }],
    ['catch', `echo before; trap "echo caught" TERM; ${spin}; echo after`, { at: 'before\n', out: 'before\ncaught\nafter\n', status: 0, signal: null, hung: false }],
    ['reset', `trap "" TERM; echo before; trap - TERM; ${spin}; echo after`, { at: 'before\n', out: 'before\n', status: 143, signal: 15, hung: false }],
  ]);
  console.log('trap-window: SIGTERM 100 ms after before, while bash spins 1 s with no system calls: after trap "" TERM bash prints after and exits 0, after a TERM trap it runs the trap and goes on, after trap - TERM it ends by SIGTERM (143); root and cone');
}
