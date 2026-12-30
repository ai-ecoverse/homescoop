import { awsResponder } from './lib/fake-aws.mjs';
import { keyEnv, ok, setState } from './lib/aws.mjs';

export default async function completion(ctx) {
  const { assert } = ctx;
  await ctx.serve(awsResponder);
  await setState(ctx, { crawlers: ['nightly', 'nightly-orders', 'nightly orders', 'weekly'] });
  const line = 'aws glue get-crawler --name ni';
  const { stdout } = await ok(ctx, `${keyEnv} COMP_LINE='${line}' COMP_POINT=${line.length} aws_completer`);
  const offered = stdout.split('\n').filter(Boolean).sort();
  assert.deepEqual(offered, ['nightly', 'nightly-orders'], `aws_completer only offers names that need no quoting: ${JSON.stringify(offered)}`);
  console.log(`completion: aws glue get-crawler --name ni offers ${offered.join(' and ')}, and not the name with a space`);
}
