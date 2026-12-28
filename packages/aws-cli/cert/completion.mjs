import { awsResponder } from './lib/fake-aws.mjs';
import { keyEnv, ok, setState } from './lib/aws.mjs';

const NAMES = ['nightly', 'nightly-orders', 'nightly orders'];

export default async function completion(ctx) {
  const { assert } = ctx;
  await ctx.serve(awsResponder);
  await setState(ctx, { crawlers: [...NAMES, 'weekly'] });
  const line = 'aws glue get-crawler --name ni';
  const { stdout } = await ok(ctx, `${keyEnv} COMP_LINE='${line}' COMP_POINT=${line.length} aws_completer`);
  const offered = stdout.split('\n').filter(Boolean);
  for (const name of ['nightly', 'nightly-orders']) assert.ok(offered.includes(name), `aws_completer offers ${name}: ${stdout}`);
  await ctx.write('/tmp/offered', stdout);
  const words = await ok(ctx, `while IFS= read -r line; do eval "set -- $line"; printf '%s|' "$#" "$@"; echo; done </tmp/offered`);
  const read = words.stdout.trim().split('\n').map((l) => l.split('|').slice(0, -1));
  assert.ok(read.every(([count, name]) => count === '1' && NAMES.includes(name)), `bash reads each name that aws_completer offers as one word, the name itself: ${JSON.stringify(read)}`);
  console.log(`completion: aws glue get-crawler --name ni offers ${JSON.stringify(offered)}, each one word in bash`);
}
