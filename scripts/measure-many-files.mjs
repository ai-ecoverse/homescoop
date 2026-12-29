import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const split = process.argv.indexOf('--');
const tarballs = process.argv.slice(2, split);
const kernels = process.argv.slice(split + 1);
const cert = 'packages/wasix-openssh/cert';
const started = Date.now();

const spec = readFileSync(`${cert}/grow.mjs`, 'utf8');
if (spec.split('const ROUNDS = 3;').length !== 2) throw new Error('grow.mjs has no single ROUNDS = 3');
writeFileSync(`${cert}/grow-once.mjs`, spec.replace('const ROUNDS = 3;', 'const ROUNDS = 1;'));

const name = (tarball) => /openssh-(.*)\.tgz$/.exec(tarball)[1];
const runs = tarballs.flatMap((tarball) => kernels.map((kernel) => ({ tarball, kernel, ls: [], scp: [] })));
const order = [];
let failed = false;
for (const run of [...runs, ...runs.toReversed()]) {
  const r = spawnSync('bash', [`${cert}/ci.sh`, '--tarball', run.tarball, '--kernel', `@ai-ecoverse/slicc-kernel@${run.kernel}`, '--only', 'grow-once.mjs'], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 30 * 60 * 1000 });
  const seconds = r.status === 0 && /seconds (\{.*?\})/.exec(r.stdout)?.[1];
  if (!seconds) {
    failed = true;
    console.log(`failed: ${r.status} ${r.signal} ${r.stdout.slice(-1500)} ${r.stderr.slice(-1500)}`);
  }
  const { ls = ['failed'], scp = ['failed'] } = seconds ? JSON.parse(seconds) : {};
  run.ls.push(ls[0]);
  run.scp.push(scp[0]);
  order.push(`${name(run.tarball)} on ${run.kernel}: ls ${ls[0]}, scp ${scp[0]}`);
  console.log(`measured ${order.at(-1)} (${Math.round((Date.now() - started) / 1000)} s into the job)`);
}
const table = [
  '| wasix-openssh | slicc-kernel | sftp ls -1, s | scp -r, s |',
  '| --- | --- | --- | --- |',
  ...runs.map((r) => `| ${name(r.tarball)} | ${r.kernel} | ${r.ls.join(', ')} | ${r.scp.join(', ')} |`),
].join('\n');
console.log(`\nTABLE\n${table}\n\nin the order measured: ${order.join('; ')}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
if (failed) process.exitCode = 1;
