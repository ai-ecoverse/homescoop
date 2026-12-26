import { flat, withGoogle } from './lib/google.mjs';

const bq = (...args) => ['bq', '--project_id=demo', ...args];
const COMMANDS = [
  ['projects list', ['gcloud', 'projects', 'list', '--format=value(projectId)']],
  ['storage ls', ['gcloud', 'storage', 'ls', 'gs://demo-bucket']],
  ['storage cat', ['gcloud', 'storage', 'cat', 'gs://demo-bucket/greeting.txt']],
  ['storage cp, up', ['gcloud', 'storage', 'cp', 'fresh.txt', 'gs://demo-bucket/fresh.txt']],
  ['storage cp, down', ['gcloud', 'storage', 'cp', 'gs://demo-bucket/greeting.txt', 'down.txt']],
  ['storage ls, no such bucket', ['gcloud', 'storage', 'ls', 'gs://missing-bucket']],
  ['bq ls', bq('ls')],
  ['bq head', bq('head', '--format=csv', 'shop.orders')],
  ['bq query', bq('query', '--use_legacy_sql=false', '--format=csv', 'SELECT name, n FROM shop.orders')],
  ['bq load', bq('load', '--source_format=CSV', 'shop.orders', 'new.csv')],
  ['bq ls, no such dataset', bq('ls', 'none')],
  ['bq ls --format=csv', bq('ls', '--format=csv')],
];

export default async function (ctx) {
  const { assert } = ctx;
  const { rows, objects, uploads } = await withGoogle(ctx, { server: 'good', trusted: 'ca', commands: COMMANDS });
  const row = (name, status, stdout, stderr) => {
    const r = rows[name];
    const said = `${name}: rc=${r.rc}\nstdout=${r.stdout}\nstderr=${r.stderr}\n${r.log.join('\n')}`;
    assert.equal(r.rc, status, said);
    if (stdout instanceof RegExp) assert.match(flat(r.stdout), stdout, said);
    else assert.equal(r.stdout, stdout, said);
    if (stderr instanceof RegExp) assert.match(flat(r.stderr), stderr, said);
    else assert.equal(r.stderr, stderr, said);
    const requests = r.log.filter((l) => /^(?:GET|POST|PUT|DELETE) /.test(l));
    assert.ok(requests.length && requests.every((l) => l.endsWith(' Bearer cert-token')), said);
  };
  row('projects list', 0, 'demo\n', '');
  row('storage ls', 0, 'gs://demo-bucket/greeting.txt\n', '');
  row('storage cat', 0, 'hello from the bucket\n', '');
  row('storage cp, up', 0, '', /^Copying file:\/\/fresh\.txt to gs:\/\/demo-bucket\/fresh\.txt/);
  assert.equal(objects['fresh.txt'], 'fresh\n');
  row('storage cp, down', 0, '', /^Copying gs:\/\/demo-bucket\/greeting\.txt to file:\/\/down\.txt/);
  assert.equal(await ctx.read('/tmp/google/down.txt'), 'hello from the bucket\n');
  row('storage ls, no such bucket', 1, '', /ERROR: \(gcloud\.storage\.ls\) gs:\/\/missing-bucket not found: 404\./);
  row('bq ls', 0, /^datasetId -+ shop$/, '');
  row('bq head', 0, 'name,n\none,1\ntwo,2\n', '');
  row('bq query', 0, 'name,n\none,1\ntwo,2\n', '');
  row('bq load', 0, '', /Upload complete\./);
  assert.equal(uploads.job, 'three,3\n');
  row('bq ls, no such dataset', 2, /BigQuery error in ls operation: Not found: Dataset demo:none/, '');
  row('bq ls --format=csv', 0, /^id,datasetReference demo:shop,/, '');
  console.log(`gcloud and bq against a local server: ${Object.keys(rows).join('; ')}`);
}
