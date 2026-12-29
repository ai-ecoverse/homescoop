import { phpOk } from './lib/php.mjs';

const OWN = String.raw`<?php
function kill($name, $pid, $sig) {
  $ok = posix_kill($pid, $sig);
  echo "$name: ", var_export($ok, true), $ok ? "" : " " . posix_strerror(posix_get_last_error()), "\n";
}
function wait($name, $got) {
  echo "$name: $got", $got === -1 ? " " . pcntl_strerror(pcntl_get_last_error()) : "", "\n";
}
$caught = 0;
pcntl_async_signals(true);
pcntl_signal(SIGUSR1, function () use (&$caught) { $caught++; });
kill("absent, 0", 900000, 0);
kill("absent, TERM", 900000, SIGTERM);
kill("absent group, 0", -900000, 0);
kill("self, 0", getmypid(), 0);
kill("self, 99", getmypid(), 99);
kill("self, USR1 + 256", getmypid(), SIGUSR1 + 256);
usleep(100000);
echo "caught $caught\n";
kill("self, USR1", getmypid(), SIGUSR1);
usleep(100000);
echo "caught $caught\n";
wait("waitpid any, no child", pcntl_waitpid(-1, $st, WNOHANG));
wait("wait, no child", pcntl_wait($st, WNOHANG));
wait("wait with usage, no child", pcntl_wait($st, WNOHANG, $usage));
$slow = pcntl_fork();
if ($slow === 0) { sleep(300); exit(0); }
kill("child, 0", $slow, 0);
wait("waitpid any, child running", pcntl_waitpid(-1, $st, WNOHANG));
wait("wait, child running", pcntl_wait($st, WNOHANG));
wait("wait with usage, child running", pcntl_wait($st, WNOHANG, $usage));
$quick = [];
foreach ([1, 2, 3] as $code) {
  $pid = pcntl_fork();
  if ($pid === 0) exit($code);
  $quick[$pid] = $code;
}
$right = 0;
$end = microtime(true) + 30;
while ($quick && microtime(true) < $end) {
  $pid = pcntl_waitpid(-1, $st, WNOHANG);
  if ($pid === -1) break;
  if ($pid === 0) { usleep(20000); continue; }
  $right += pcntl_wexitstatus($st) === $quick[$pid];
  unset($quick[$pid]);
}
echo "collected in a loop: $right\n";
foreach ($quick as $pid => $code) pcntl_waitpid($pid, $st);
$pid = pcntl_fork();
if ($pid === 0) exit(7);
$usage = [];
$got = pcntl_waitpid($pid, $st, 0, $usage);
echo "usage: ", $got === $pid ? "the child" : $got, " ", pcntl_wexitstatus($st), " ", count($usage) > 0 && !array_filter($usage) ? "zero" : "random", "\n";
kill("child, KILL", $slow, SIGKILL);
echo "waitpid any: ", pcntl_waitpid(-1, $st) === $slow ? "the child" : "?", " ", pcntl_wtermsig($st), "\n";
kill("child, waited for", $slow, 0);
`;

const GONE = 'false No such process';
const INVALID = 'false Invalid argument';
const NONE = '-1 No child process';

const WANT = [
  `absent, 0: ${GONE}`,
  `absent, TERM: ${GONE}`,
  `absent group, 0: ${GONE}`,
  'self, 0: true',
  `self, 99: ${INVALID}`,
  `self, USR1 + 256: ${INVALID}`,
  'caught 0',
  'self, USR1: true',
  'caught 1',
  `waitpid any, no child: ${NONE}`,
  `wait, no child: ${NONE}`,
  `wait with usage, no child: ${NONE}`,
  'child, 0: true',
  'waitpid any, child running: 0',
  'wait, child running: 0',
  'wait with usage, child running: 0',
  'collected in a loop: 3',
  'usage: the child 7 zero',
  'child, KILL: true',
  'waitpid any: the child 9',
  `child, waited for: ${GONE}`,
];

export default async function (ctx) {
  const { run, addUser, assert } = ctx;
  const own = (await phpOk(ctx, OWN)).trimEnd().split('\n');
  assert.deepEqual(own, WANT, `posix_kill and pcntl_waitpid: ${own.join('; ')}`);

  const groups = await phpOk(ctx, `<?php $g = posix_getpgrp(); $p = pcntl_fork(); if (!$p) { sleep(60); exit; }
echo $g > 0 ? "own" : "own $g", " ", var_export(posix_getpgid(0) === $g && posix_getpgid(posix_getpid()) === $g, true), " ", var_export(posix_getpgid($p) === $g, true), "\\n";
posix_kill($p, 9); pcntl_waitpid($p, $s); echo var_export(posix_getpgid($p), true), " ", posix_strerror(posix_get_last_error()), "\\n";`);
  assert.equal(groups, 'own true true\nfalse No such process\n', 'posix_getpgrp and posix_getpgid: PHP, its child, and the child after it ended');

  await addUser({ name: 'cone' });
  const started = await run(['bash', '-c', 'sleep 300 >/dev/null 2>&1 & echo $!'], { cwd: '/tmp' });
  const pid = Number(started.stdout.trim());
  assert.ok(pid > 1, `${started.stdout}${started.stderr}`);
  const code = `foreach ([0, 15, 9] as $s) { var_dump(posix_kill(${pid}, $s)); echo posix_strerror(posix_get_last_error()), "\\n"; }`;
  const other = await run(['php', '-r', code], { cwd: '/tmp', user: 'cone' });
  assert.equal(other.status, 0, `${other.stdout}${other.stderr}`);
  assert.equal(other.stdout, 'bool(false)\nOperation not permitted\n'.repeat(3), "posix_kill of another user's process");
  const end = await run(['bash', '-c', `kill -KILL ${pid}`], { cwd: '/tmp' });
  assert.equal(end.status, 0, `the refused signals left the process running: ${end.stderr}`);
  console.log('posix_kill returns false with the reason when no signal was sent, and pcntl_waitpid(-1) and pcntl_wait with WNOHANG return 0 while a child runs');
}
