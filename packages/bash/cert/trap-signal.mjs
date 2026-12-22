import { spin, trapRows } from './lib/trap-probe.mjs';

export default async function (ctx) {
  await trapRows(ctx, [
    ['ignore, then a system call', `trap "" TERM; echo before; ${spin}; echo after`, { at: 'before\n', out: 'before\nafter\n', status: 0, signal: null, hung: false }],
    ['catch, then a system call', `trap "echo caught" TERM; echo before; ${spin}; echo after`, { at: 'before\n', out: 'before\ncaught\nafter\n', status: 0, signal: null, hung: false }],
    ['reset, then a system call', `trap "" TERM; trap - TERM; echo before; ${spin}; echo after`, { at: 'before\n', out: 'before\n', status: 143, signal: 15, hung: false }],
  ]);
  console.log('trap-signal: SIGTERM while bash spins, after a trap and a system call (echo before): trap "" TERM prints after, a TERM trap prints caught and after, trap - TERM ends bash by SIGTERM (143), on every kernel bash starts on; root and cone');
}
